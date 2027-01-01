#!/usr/bin/python3
"""Install and reconnect Generation Studio using the current Linux account."""
import argparse
import datetime
import json
import os
from pathlib import Path
import platform
import secrets
import shutil
import stat
import subprocess
import sys
import tempfile

TITLE = "Generation Studio"
APP_ID = "local.generationstudio.app"
SLUG = "local_generation_studio"
HERE = Path(__file__).resolve().parent
HOME = Path.home()
SHARE = Path(os.environ.get("XDG_DATA_HOME") or HOME / ".local/share")
APP = SHARE / "generation-studio"
CONFIG = Path(os.environ.get("XDG_CONFIG_HOME") or HOME / ".config") / "generation-studio/config.json"
PYTHON = "/usr/bin/python3"
DOWNLOAD = "https://www.comfy.org/download"
GUIDE = "https://docs.comfy.org/installation/system_requirements"
HOST_FILES = ("studio.py", "install.sh", "setup_studio.py", "README.md")
EXT_FILES = ("__init__.py", "device_info.py", "creations.py", "workers.py", "assistant_runtime.py", "apple_engines.py", "lmstudio_local.py", "timeline.py", "remote.py", "README.md")
PACKAGES = (
    "Ubuntu / Debian    python3 python3-gi gir1.2-gtk-3.0 gir1.2-webkit2-4.1\n"
    "Fedora    python3 python3-gobject gtk3 webkit2gtk4.1\n"
    "Arch    python python-gobject gtk3 webkit2gtk-4.1"
)


def local_path(value):
    if not value or any(c in str(value) for c in "\r\n\0"):
        raise ValueError("Choose a valid local path.")
    return Path(value).expanduser().absolute()


def valid_root(path):
    return all((path / sub).is_dir() for sub in ("custom_nodes", "models"))


def find_root(value):
    folder = local_path(value)
    for path in (folder, folder / "ComfyUI", folder / "comfyui"):
        if valid_root(path):
            return path.resolve()
    raise ValueError("Select the ComfyUI folder that contains models and custom_nodes.")


def guess_root():
    for folder in (HOME, HOME / "Documents", HOME / "Downloads", HOME / ".local/share"):
        for name in ("ComfyUI", "comfyui", "ComfyUI_portable"):
            try:
                return str(find_root(folder / name))
            except (OSError, ValueError):
                pass
    return ""


def validate(values):
    root = find_root(values["root"])
    launcher = values.get("launcher", "")
    if launcher:
        file = local_path(launcher)
        if not file.is_file() or not os.access(file, os.R_OK if file.suffix.lower() == ".desktop" else os.X_OK):
            raise ValueError("Choose an existing executable, AppImage or .desktop launcher without command arguments.")
        info = file.stat()
        if info.st_uid not in (0, os.getuid()) or info.st_mode & stat.S_IWOTH:
            raise ValueError("Choose a launcher owned by your account or root that other users cannot modify.")
        if file.name in (APP_ID + ".desktop", "Generation Studio.desktop") or file.resolve() in (
                (APP / "linux/studio.py").resolve(), (APP / "linux/install.sh").resolve(),
                (APP / "linux/setup_studio.py").resolve(), (HERE / "studio.py").resolve(),
                (HERE / "install.sh").resolve(), (HERE / "setup_studio.py").resolve()):
            raise ValueError("Choose an executable that starts ComfyUI.")
        launcher = str(file)
    port = str(values.get("port", "")).strip()
    if port and (not port.isascii() or not port.isdigit() or not 1 <= int(port) <= 65535):
        raise ValueError("Enter a port between 1 and 65535, or leave it blank to check 8000 and 8188.")
    return dict(values, root=str(root), launcher=launcher, port=port)


def read_settings():
    if CONFIG.is_symlink():
        raise ValueError("Select a regular config file instead of a symbolic link at "+str(CONFIG))
    if not CONFIG.exists():
        return {}
    try:
        settings = json.loads(CONFIG.read_text(encoding="utf-8-sig"))
        if not isinstance(settings, dict):
            raise ValueError()
    except (UnicodeError, ValueError) as exc:
        raise ValueError("Your current config needs repair. Move the file aside or correct it first.\n"+str(CONFIG)) from exc
    return settings


def desktop_directory():
    # The desktop may be localized, intentionally disabled, or redirected to the home folder.
    configured = CONFIG.parent.parent / "user-dirs.dirs"
    folder = HOME / "Desktop"
    if configured.is_file() and shutil.which("xdg-user-dir"):
        try:
            path = subprocess.check_output(["xdg-user-dir", "DESKTOP"], timeout=3, text=True).strip()
            if path.startswith("/"):
                folder = local_path(path)
        except (OSError, subprocess.SubprocessError, ValueError):
            pass
    return folder if folder.is_dir() and not folder.is_symlink() and folder.resolve() != HOME.resolve() else None


def entry_text():
    # The desktop entry specification parses string escapes before parsing Exec quotes.
    def field(value):
        return str(value).replace("\\", "\\\\")
    def arg(value):
        string = str(value).replace("%", "%%")
        for c in ("\\", '"', '$', chr(96)):
            string = string.replace(c, "\\"+c)
        return '"'+field(string)+'"'
    icon = field(APP / SLUG / "web/logo.svg")
    return "\n".join((
        "[Desktop Entry]", "Version=1.0", "Type=Application", "Name=Generation Studio",
        "Comment=Create images and video with your local ComfyUI",
        "Exec="+PYTHON+" -B "+arg(APP / "linux/studio.py"), "Icon="+icon,
        "Terminal=false", "Categories=Graphics;", "StartupWMClass=GenerationStudio",
        "X-GenerationStudio-Managed=true", "Actions=Setup;", "", "[Desktop Action Setup]",
        "Name=Setup and repair", "Exec="+PYTHON+" -B "+arg(APP / "linux/setup_studio.py")+" --setup", ""
    )).encode()


def regular(path):
    if path.is_symlink() or not path.is_file():
        raise ValueError("Expected a regular file. Extract the complete package first.\n"+str(path))
    return path


def safe_target(top, path):
    if path == top or top not in path.parents or ".." in path.parts:
        raise ValueError("Invalid setup destination.")
    current = path
    while True:
        if current.is_symlink():
            raise ValueError("A symbolic link redirects a Studio file. No redirect was followed.\n"+str(current))
        if current == top:
            break
        current = current.parent
    if path.exists() and not path.is_file():
        raise ValueError("Expected a regular destination file.\n"+str(path))


def write_atomic(path, data, mode):
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=str(path.parent), prefix=".studio-", delete=False) as f:
        tmp = Path(f.name)
        try:
            f.write(data)
            f.flush()
            os.fchmod(f.fileno(), mode)
            os.replace(str(tmp), str(path))
        finally:
            if tmp.exists():
                tmp.unlink()


class Transaction:
    def __init__(self):
        stamp = datetime.datetime.now().strftime("%Y%m%d-%H%M%S") + "-" + secrets.token_hex(4)
        self.backup = APP / "backups" / stamp
        self.undo = []

    def put(self, top, dest, data, category, mode=0o644):
        safe_target(top, dest)
        before = None
        oldmode = mode
        if dest.exists():
            before = dest.read_bytes()
            oldmode = stat.S_IMODE(dest.stat().st_mode) & 0o777
            if before == data:
                return
            back = self.backup / category / dest.relative_to(top)
            safe_target(APP, back)
            write_atomic(back, before, 0o600)
        write_atomic(dest, data, mode)
        self.undo.append((dest, before, oldmode))

    def restore(self):
        failures = []
        for path, before, mode in reversed(self.undo):
            try:
                if before is None:
                    path.unlink()
                else:
                    write_atomic(path, before, mode)
            except OSError:
                failures.append(str(path))
        if failures:
            raise OSError("Some files could not be restored. See "+str(self.backup)+"\n"+"\n".join(failures))


def extension_files():
    src = HERE.parent / SLUG
    if src.is_symlink() or (src / "web").is_symlink():
        raise ValueError("Extract the complete Studio extension into a regular directory.")
    for name in ("web/index.html", "web/logo.svg", "web/extension.js", "web/studio.mjs",
                 "web/workspace.css", "web/history.mjs", "web/queue.mjs", "web/capacity.mjs"):
        regular(src / name)
    result = {Path(name): regular(src / name).read_bytes() for name in EXT_FILES}
    for path in sorted((src / "web").rglob("*")):
        if path.is_symlink():
            raise ValueError("Remove the symbolic link in the Studio package.\n"+str(path))
        if path.suffix in (".mjs", ".js", ".html", ".json", ".css", ".svg", ".png", ".webp", ".jpg", ".woff2", ".ico"):
            result[path.relative_to(src)] = regular(path).read_bytes()
    return result


def install(values):
    settings = validate(values)
    root = Path(settings["root"])
    source = HERE.parent / SLUG
    host = {name: regular(HERE / name).read_bytes() for name in HOST_FILES}
    contents = extension_files()
    custom = root / "custom_nodes"
    active = custom / SLUG
    repair = APP / SLUG
    for path in (custom, active, repair, APP, APP / "linux", CONFIG.parent):
        if path.is_symlink():
            raise ValueError("Choose a folder without a symbolic link at "+str(path))
    for folder in (repair, active):
        if folder.exists() and any(folder.iterdir()):
            marker = folder / "web/extension.js"
            safe_target(folder, marker)
            if not marker.is_file() or b"Local.GenerationStudio" not in marker.read_bytes():
                raise ValueError("Another extension already occupies "+str(folder)+". Move it aside before installing.")
    existing = APP / "linux/studio.py"
    if existing.is_file() and existing.resolve() != (HERE / "studio.py").resolve():
        if b"Generation Studio" not in regular(existing).read_bytes():
            raise ValueError("Another program already occupies "+str(existing))
    tx = Transaction()
    notes = []
    try:
        for name, data in host.items():
            dest = APP / "linux" / name
            if dest.resolve() != (HERE / name).resolve():
                tx.put(APP, dest, data, "host", 0o755 if name.endswith((".py", ".sh")) else 0o644)
        for folder, category in ((repair, "stored"), (active, "comfy")):
            if source.resolve() == folder.resolve():
                continue
            for name, data in contents.items():
                tx.put(folder, folder / name, data, category)
        tx.put(CONFIG.parent, CONFIG, (json.dumps(settings, indent=2, ensure_ascii=False)+"\n").encode(), "config", 0o600)
        shortcuts = [(SHARE / "applications", APP_ID+".desktop", 0o644)]
        desktop = desktop_directory()
        if desktop:
            shortcuts.append((desktop, "Generation Studio.desktop", 0o755))
        for folder, name, mode in shortcuts:
            path = folder / name
            if path.is_symlink() or (path.is_file() and b"X-GenerationStudio-Managed=true" not in path.read_bytes()):
                notes.append("Kept your existing shortcut at "+str(path))
                continue
            tx.put(folder, path, entry_text(), "shortcuts", mode)
    except Exception:
        tx.restore()
        raise
    if tx.backup.exists():
        notes.append("Changed files backed up in "+str(tx.backup))
    return notes


def hardware():
    devices = []
    for vendor in sorted(Path("/sys/class/drm").glob("card[0-9]*/device/vendor")):
        try:
            name = {"0x10de": "NVIDIA", "0x1002": "AMD", "0x8086": "Intel"}.get(vendor.read_text().strip())
            if name and name not in devices:
                devices.append(name)
        except OSError:
            pass
    return "  ·  ".join(["Linux", platform.machine()]+devices)


def modules():
    try:
        import gi
        gi.require_version("Gtk", "3.0")
        from gi.repository import Gtk
    except (ImportError, ValueError, OSError):
        return None, "Install the system Python 3 bindings for GTK 3 and WebKitGTK 4.1."
    try:
        gi.require_version("WebKit2", "4.1")
        from gi.repository import WebKit2
        if not WebKit2.WebView:
            raise ValueError()
    except (ImportError, ValueError, OSError):
        return Gtk, "Install the WebKitGTK 4.1 runtime and GObject introspection bindings."
    return Gtk, ""


def alert(text):
    print(text, file=sys.stderr)
    if not (os.getenv("DISPLAY") or os.getenv("WAYLAND_DISPLAY")):
        return
    for name, args in (("zenity", ["--warning", "--width=590", "--no-markup", "--title=Generation Studio Setup", "--text="+text]),
                       ("kdialog", ["--title", "Generation Studio Setup", "--sorry", text]),
                       ("xmessage", ["-center", text])):
        if shutil.which(name):
            try:
                if subprocess.run([name]+args).returncode == 0:
                    break
            except OSError:
                continue


def launch():
    subprocess.Popen([PYTHON, "-B", str(APP / "linux/studio.py")], cwd=str(APP / "linux"), start_new_session=True)


def wizard(Gtk, values, args, missing):
    from gi.repository import GLib
    window = Gtk.Dialog(title="Generation Studio Setup")
    window.set_default_size(650, -1)
    window.set_border_width(14)
    window.set_resizable(True)
    area = window.get_content_area()
    area.set_spacing(10)
    def label(text):
        widget = Gtk.Label(label=text, xalign=0)
        widget.set_line_wrap(True)
        widget.set_max_width_chars(76)
        area.pack_start(widget, False, False, 0)
        return widget
    def row():
        box = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=8)
        area.pack_start(box, False, False, 0)
        return box
    def dialog(text, problem=False):
        notice = Gtk.MessageDialog(transient_for=window, modal=True,
            message_type=Gtk.MessageType.WARNING if problem else Gtk.MessageType.INFO,
            buttons=Gtk.ButtonsType.OK, text="Check setup" if problem else "Studio is ready")
        notice.format_secondary_text(text)
        notice.run()
        notice.destroy()
    heading = label("")
    heading.set_markup("<span size='xx-large' weight='bold'>Generation Studio</span>")
    label(hardware()+"  ·  Current user only")
    if missing:
        label(missing+"\n\n"+PACKAGES+"\n\nInstall the required packages with your software manager. Then click Recheck.")
        window.add_button("Close", Gtk.ResponseType.CANCEL)
        window.add_button("Recheck", Gtk.ResponseType.OK)
        window.show_all()
        while window.run()==Gtk.ResponseType.OK:
            # A new interpreter sees libraries added by the system package manager.
            os.execv(PYTHON, [PYTHON, "-B", str(HERE / "setup_studio.py")]+sys.argv[1:])
        window.destroy()
        return 1
    label("Choose the folder containing models and custom_nodes. For a new install, run ComfyUI once to create them.")
    links = row()
    for title, uri in (("Get Comfy Desktop",DOWNLOAD),("Installation and hardware guide",GUIDE)):
        links.pack_start(Gtk.LinkButton.new_with_label(uri,title),False,False,0)
    def field(title, key, directory=False):
        label(title).set_markup("<b>"+GLib.markup_escape_text(title)+"</b>")
        line = row()
        entry = Gtk.Entry()
        entry.set_text(str(values.get(key,"")))
        line.pack_start(entry,True,True,0)
        if key=="port":
            entry.set_placeholder_text("Automatic · 8000 or 8188")
        else:
            def pick(_):
                chooser = Gtk.FileChooserDialog(title=title, transient_for=window,
                    action=Gtk.FileChooserAction.SELECT_FOLDER if directory else Gtk.FileChooserAction.OPEN)
                chooser.add_buttons("Cancel", Gtk.ResponseType.CANCEL, "Choose", Gtk.ResponseType.OK)
                chooser.set_local_only(True)
                current = entry.get_text()
                if current and Path(current).exists():
                    chooser.set_filename(current)
                if chooser.run()==Gtk.ResponseType.OK and chooser.get_filename():
                    entry.set_text(chooser.get_filename())
                chooser.destroy()
            button = Gtk.Button(label="Browse…")
            button.connect("clicked",pick)
            line.pack_start(button,False,False,0)
        return entry
    root = field("ComfyUI folder","root",True)
    launcher = field("Custom launcher · optional","launcher")
    label("Choose a trusted executable, AppImage or .desktop file. Leave blank to use Comfy Desktop or start ComfyUI yourself.")
    port = field("Local port · optional","port")
    label("Setup adds a menu entry and a shortcut if a Desktop folder exists. Changed files are backed up before updates.")
    window.add_button("Cancel",Gtk.ResponseType.CANCEL)
    window.add_button("Find ComfyUI",Gtk.ResponseType.APPLY)
    button=window.add_button("Save & repair" if args.setup else "Install Studio",Gtk.ResponseType.OK)
    button.get_style_context().add_class("suggested-action")
    window.show_all()
    while True:
        response = window.run()
        if response==Gtk.ResponseType.APPLY:
            found=guess_root()
            if found:
                root.set_text(found)
            else:
                dialog("Select your ComfyUI folder directly, or install and open ComfyUI first.",True)
            continue
        if response!=Gtk.ResponseType.OK:
            window.destroy()
            return 0
        try:
            settings=dict(values,root=root.get_text(),launcher=launcher.get_text(),port=port.get_text())
            notes=install(settings)
        except (OSError, ValueError, RuntimeError) as exc:
            dialog(str(exc), True)
            continue
        message=("Save your work and let jobs finish before restarting any open ComfyUI and Studio sessions. "
                 "Open Generation Studio from the applications menu. Some desktops require Allow Launching on the new shortcut.")
        dialog("\n\n".join([message]+notes))
        window.destroy()
        if not args.setup and not args.no_launch:
            launch()
        return 0


def main():
    parser = argparse.ArgumentParser(description="Install or reconnect Generation Studio for this Linux account.")
    parser.add_argument("--root", help="ComfyUI user folder containing models and custom_nodes")
    parser.add_argument("--launcher", help="Trusted executable, AppImage or .desktop path, without arguments")
    parser.add_argument("--port", help="Optional local ComfyUI port")
    parser.add_argument("--setup", action="store_true", help="Repair settings and shortcuts without launching another Studio window")
    parser.add_argument("--no-launch", action="store_true", help="Do not open Studio. With --root, install without graphical prompts")
    args=parser.parse_args()
    if not sys.platform.startswith("linux"):
        parser.error("Run this installer on Linux.")
    if os.geteuid()==0:
        parser.error("Run setup as your normal desktop user.")
    values=read_settings()
    for key in ("root","launcher","port"):
        value=getattr(args,key)
        if value is not None:
            values[key]=value
    if not values.get("root"):
        values["root"]=guess_root()
    if args.root is not None and args.no_launch:
        notes=install(values)
        print("Installed in "+str(APP))
        for note in notes:
            print(note)
        _,missing=modules()
        if missing:
            print("Studio cannot start until these packages are available.\n"+missing+"\n"+PACKAGES,file=sys.stderr)
        return 0
    Gtk,missing=modules()
    if Gtk is None:
        alert(missing+"\n\n"+PACKAGES+"\n\nInstall the packages and run the installer again.")
        return 1
    initialized = Gtk.init_check()
    if not (initialized[0] if isinstance(initialized, tuple) else initialized):
        print("Run setup in a Linux desktop session or supply --root and --no-launch.",file=sys.stderr)
        return 1
    return wizard(Gtk, values, args, missing)


if __name__=="__main__":
    try:
        sys.exit(main())
    except (OSError, ValueError, RuntimeError) as exc:
        if "--no-launch" in sys.argv:
            print("Setup could not finish.\n"+str(exc),file=sys.stderr)
        else:
            alert("Setup could not finish.\n"+str(exc))
        sys.exit(1)
