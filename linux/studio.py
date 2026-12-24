#!/usr/bin/python3
"""Generation Studio desktop host. Uses the distribution's GTK 3 and WebKitGTK 4.1."""
from __future__ import annotations

import argparse
import base64
from http.client import HTTPException
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import stat
import subprocess
import sys
import threading
import time
from urllib.parse import urlsplit
from urllib.error import HTTPError
from urllib.request import build_opener, HTTPRedirectHandler, ProxyHandler

APP_ID = "local.generationstudio.app"
NAME = "Generation Studio"
HERE = Path(__file__).resolve().parent
HOME = Path.home()
CONFIG = Path(os.environ.get("XDG_CONFIG_HOME") or HOME / ".config") / "generation-studio/config.json"
ICON = HERE.parent / "local_generation_studio/web/logo.svg"
STUDIO = "/extensions/local_generation_studio/index.html"
COMFY_DOWNLOAD = "https://www.comfy.org/download"
GUIDE = "https://docs.comfy.org/installation/system_requirements"
BUILDS = "https://docs.comfy.org/installation/desktop/usage/instance-management"
DEPS = (
    "Generation Studio needs the distribution's Python 3, PyGObject, GTK 3 and WebKitGTK 4.1.\n\n"
    "On Debian or Ubuntu, install these packages in Terminal, then reopen Studio.\n\n"
    "sudo apt install python3-gi gir1.2-gtk-3.0 gir1.2-webkit2-4.1\n\n"
    "Use the system Python at /usr/bin/python3. On other distributions see the Linux setup guide."
)
DESKTOP_NAMES = {"comfy desktop", "comfyui", "comfyui desktop"}
DESKTOP_COMMANDS = ("comfyui-desktop-2", "comfy-desktop", "comfyui-desktop", "comfydesktop")
STATUS_NOTICES = {
    "failed": ("Generation failed", "Open queue"),
    "chatfailed": ("Chat failed", "Open Chat"),
    "chat": ("Chat reply ready", "Open Chat"),
}


def read_config():
    try:
        data = json.loads(CONFIG.read_text(encoding="utf-8-sig"))
    except (OSError, ValueError):
        return {}
    if not isinstance(data, dict):
        return {}
    return {k: v.strip() for k, v in data.items()
            if k in {"launcher", "root", "port"} and isinstance(v, str) and "\0" not in v}


def ports(config):
    custom = config.get("port", "")
    if custom.isascii() and custom.isdigit() and len(custom) <= 5 and 1 <= int(custom) <= 65535:
        return (int(custom),)
    return (8000, 8188)


def local_url(uri, port, paths=(STUDIO,)):
    if not uri or not port:
        return False
    try:
        url = urlsplit(uri)
        return (url.scheme == "http" and url.netloc == f"127.0.0.1:{port}" and
                url.path in paths and not url.fragment)
    except (TypeError, ValueError):
        return False


def ready_message(command):
    """Accept only opaque click IDs and small inline JPEG previews."""
    if len(command) > 180068:
        return None
    parts = command.split(":", 4)
    if len(parts) != 5 or parts[:2] != ["studio", "ready"]:
        return None
    token, kind, encoded = parts[2:]
    if not re.fullmatch(r"[A-Za-z0-9-]{1,48}", token) or len(encoded) > 180000:
        return None
    if kind in STATUS_NOTICES:
        return None if encoded else (token, kind, None)
    if kind not in ("image", "video", "audio"):
        return None
    if not encoded:
        return token, kind, None
    try:
        data = base64.b64decode(encoded, validate=True)
    except ValueError:
        return None
    if not data.startswith(b"\xff\xd8\xff") or not data.endswith(b"\xff\xd9"):
        return None
    return token, kind, data


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def fetch(port, path, *, page=False):
    """Small, read-only localhost probes, independent of desktop HTTP proxy settings."""
    opener = build_opener(ProxyHandler({}), NoRedirect())
    try:
        with opener.open(f"http://127.0.0.1:{port}{path}", timeout=3) as stream:
            data = stream.read(8_000_001)
            if stream.status != 200 or len(data) > 8_000_000:
                return None
            return data.decode("utf-8") if page else json.loads(data)
    except HTTPError as error:
        error.close()
        return None
    except (OSError, ValueError, EOFError, HTTPException):
        return None


def library_path(port, root, get=fetch):
    """Use the live output directory, with a fallback for older extensions."""
    info = get(port, "/api/generation-studio/library-folder")
    if info is not None:
        value = info.get("directory") if isinstance(info, dict) else None
    else:
        summary = get(port, "/api/system_stats")
        system = summary.get("system") if isinstance(summary, dict) else None
        argv = system.get("argv") if isinstance(system, dict) else None
        options = {}
        if isinstance(argv, list) and all(isinstance(arg, str) for arg in argv):
            for i, arg in enumerate(argv):
                key, sep, value = arg.partition("=")
                if key in ("--output-directory", "--base-directory"):
                    options[key] = value if sep else argv[i + 1] if i + 1 < len(argv) else ""
        base = options.get("--base-directory", root)
        output = options.get("--output-directory", os.path.join(base, "output") if base else "")
        value = os.path.join(output, "H3_Studio") if output else None
    if not isinstance(value, str) or "\0" in value or value.startswith(("//", "\\\\")):
        return None
    folder = Path(value)
    if not folder.is_absolute() or folder.name != "H3_Studio" or ".." in folder.parts:
        return None
    return folder


def discover(config, get=fetch):
    status = ("waiting", None)
    for port in ports(config):
        summary = get(port, "/api/system_stats")
        if not isinstance(summary, dict) or not isinstance(summary.get("system"), dict):
            continue
        if "comfyui_version" not in summary["system"] or not isinstance(summary.get("devices"), list):
            continue
        if status[0] == "waiting":
            status = ("core", port)
        core = get(port, "/api/object_info/UNETLoader")
        if not isinstance(core, dict) or "UNETLoader" not in core:
            continue
        if not isinstance(get(port, "/api/models/diffusion_models"), list):
            continue
        status = ("extension", port)
        html = get(port, STUDIO, page=True)
        if (isinstance(html, str) and 'id="generate"' in html and "studio.mjs" in html and
                get(port, "/extensions/local_generation_studio/studio.mjs", page=True)):
            return "ready", port
    return status


def valid_launcher(path):
    """Configured launchers are individual files, never shell expressions."""
    if not path.is_absolute():
        return False
    try:
        info = path.stat()
        if (not stat.S_ISREG(info.st_mode) or info.st_uid not in (0, os.getuid()) or
                info.st_mode & stat.S_IWOTH):
            return False
        if path.resolve() in (Path(__file__).resolve(), (HERE / "setup_studio.py").resolve(),
                              (HERE / "install.sh").resolve()):
            return False
        if path.suffix.lower() == ".desktop":
            return path.name not in (APP_ID + ".desktop", "Generation Studio.desktop") and os.access(path, os.R_OK)
        return os.access(path, os.X_OK)
    except (OSError, RuntimeError, ValueError):
        return False


def find_launcher(config):
    chosen = config.get("launcher")
    if chosen:
        path = Path(chosen).expanduser()
        if not valid_launcher(path):
            raise ValueError("Your saved launcher is unavailable. Use Setup to pick a trusted app, executable or .desktop file.")
        return path
    for info in Gio.AppInfo.get_all():
        if (info.get_name() or "").lower() not in DESKTOP_NAMES:
            continue
        name = info.get_filename() if isinstance(info, DesktopAppInfo) else None
        if name and valid_launcher(Path(name)):
            return Path(name)
    for folder in ("/usr/bin", "/usr/local/bin", "/opt/Comfy Desktop", "/opt/ComfyUI"):
        for name in DESKTOP_COMMANDS + ("Comfy Desktop", "ComfyUI"):
            path = Path(folder) / name
            if valid_launcher(path):
                return path
    return None


def launch_comfy(path):
    if not valid_launcher(path):
        raise ValueError("The selected ComfyUI launcher is unavailable. Open Setup to choose another.")
    if path.suffix.lower() == ".desktop":
        app = DesktopAppInfo.new_from_filename(str(path))
        if not app or app.get_id() == APP_ID + ".desktop" or not app.launch([], None):
            raise ValueError("Could not start this desktop entry. Choose the Comfy Desktop executable in Setup.")
        return None
    return subprocess.Popen([str(path)], cwd=str(path.parent), stdin=subprocess.DEVNULL, start_new_session=True)


def already_running(path):
    """Avoid re-running a custom launcher while its process is starting."""
    if path is None or path.suffix.lower() == ".desktop" or not Path("/proc").is_dir():
        return False
    try:
        path = path.resolve()
        for p in Path("/proc").iterdir():
            if not p.name.isdigit():
                continue
            try:
                if p.stat().st_uid != os.getuid():
                    continue
                if (p / "exe").resolve(strict=True) == path:
                    return True
            except OSError:
                continue
    except (OSError, RuntimeError):
        pass
    return False


def load_runtime():
    global GLib, Gio, Gtk, Gdk, WebKit2, DesktopAppInfo
    import gi
    gi.require_version("Gtk", "3.0")
    gi.require_version("Gdk", "3.0")
    gi.require_version("WebKit2", "4.1")
    from gi.repository import GLib, Gio, Gtk, Gdk, WebKit2
    try:
        from gi.repository import GioUnix
        DesktopAppInfo = GioUnix.DesktopAppInfo
    except ImportError:
        DesktopAppInfo = Gio.DesktopAppInfo


def missing_runtime(reason):
    print(DEPS, "\n", reason, file=sys.stderr)
    if not (os.environ.get("DISPLAY") or os.environ.get("WAYLAND_DISPLAY")):
        return
    try:
        import gi
        gi.require_version("Gtk", "3.0")
        from gi.repository import Gtk as DialogGtk
        message = DialogGtk.MessageDialog(message_type=DialogGtk.MessageType.WARNING,
                                          buttons=DialogGtk.ButtonsType.CLOSE, text=NAME)
        message.format_secondary_text(DEPS)
        message.run()
        message.destroy()
        return
    except (ImportError, ValueError, RuntimeError):
        pass
    for tool, args in (("zenity", ["--warning", "--title", NAME, "--text", DEPS]),
                       ("kdialog", ["--sorry", DEPS, "--title", NAME]),
                       ("xmessage", ["-center", DEPS]), ("notify-send", [NAME, DEPS])):
        exe = shutil.which(tool)
        if exe:
            try:
                subprocess.run([exe, *args], check=False)
                break
            except OSError:
                pass


class Studio:
    def __init__(self, app):
        self.app = app
        self.config = read_config()
        self.port = None
        self.sequence = 0
        self.pending = False
        self.library_pending = False
        self.launch_attempted = False
        self.launch_error = ""
        self.launched = None
        self.setup_proc = None
        self.online = False
        self.web = None
        self.closed = False
        self.ready_window = None
        self.pending_notice = None
        self.ready_timer = None
        self.watch_timer = None
        self.last_status = None
        self.window = Gtk.ApplicationWindow(application=app, title=NAME)
        self.window.set_wmclass("GenerationStudio", "GenerationStudio")
        self.window.set_default_size(1250, 810)
        self.window.set_size_request(780, 510)
        self.window.set_position(Gtk.WindowPosition.CENTER)
        self.titlebar = Gtk.HeaderBar(title=NAME, show_close_button=True)
        self.titlebar.set_name("studio-trim")
        self.window.set_titlebar(self.titlebar)
        self.window.connect("window-state-event", self.window_state_changed)
        # Some GTK backends (notably Wayland) never report obscuration.
        # Lack of focus alone doesn't mean Studio is off screen.
        self.fully_obscured = False
        visibility = getattr(Gdk.EventMask, "VISIBILITY_NOTIFY_MASK", None)
        if visibility and hasattr(Gdk, "VisibilityState"):
            self.window.add_events(visibility)
            self.window.connect("visibility-notify-event", self.visibility_changed)
        if ICON.is_file():
            try:
                self.window.set_icon_from_file(str(ICON))
            except GLib.Error:
                pass
        self.window.connect("destroy", self.destroy)
        self.window.connect("key-press-event", self.key_pressed)
        self.stack = Gtk.Stack()
        self.window.add(self.stack)
        self.build_cover()
        self.window.show_all()
        self.retry()

    def destroy(self, *_):
        self.closed = True
        self.watch_ready(False)
        self.clear_ready()
        self.sequence += 1
        self.app.quit()

    def key_pressed(self, _window, event):
        if event.state & Gdk.ModifierType.CONTROL_MASK and event.keyval == Gdk.KEY_comma:
            self.setup()
            return True
        if event.keyval == Gdk.KEY_F5 and not self.online:
            self.retry()
            return True
        return False

    def is_fullscreen(self):
        native = self.window.get_window()
        return bool(native and native.get_state() & Gdk.WindowState.FULLSCREEN)

    def report_fullscreen(self):
        if not self.closed and self.web is not None:
            state = json.dumps(self.is_fullscreen())
            self.send_event("window.dispatchEvent(new CustomEvent('studio-fullscreen',{detail:" + state + "}))")
        return False

    def window_state_changed(self, _window, event):
        if event.changed_mask & Gdk.WindowState.FULLSCREEN:
            self.titlebar.set_visible(not bool(event.new_window_state & Gdk.WindowState.FULLSCREEN))
            self.report_fullscreen()
        return False

    def visibility_changed(self, _window, event):
        self.fully_obscured = event.state == Gdk.VisibilityState.FULLY_OBSCURED
        return False

    def window_hidden(self):
        native = self.window.get_window()
        return (not self.window.get_visible() or not self.window.get_mapped() or
                bool(native and native.get_state() & Gdk.WindowState.ICONIFIED) or self.fully_obscured)

    def toggle_fullscreen(self):
        if self.is_fullscreen():
            self.window.unfullscreen()
        else:
            self.window.fullscreen()
        # The window manager owns the transition. Recheck if it declined or
        # coalesced a request and sent no window-state-event.
        GLib.timeout_add(600, self.report_fullscreen)

    def build_cover(self):
        css = Gtk.CssProvider()
        css.load_from_data(b"""
        #studio-trim { background: #141518; color: #e3e5e8; border: none;
            border-bottom: 1px solid #282a2e; box-shadow: none; padding: 2px 8px; }
        #studio-trim .title { font-size: 13px; font-weight: 600; text-shadow: none; }
        #studio-trim button { background: transparent; color: #d8dce1; border: none;
            box-shadow: none; text-shadow: none; border-radius: 7px; }
        #studio-trim button:hover { background: #33363c; color: white; }
        #studio-trim button.close:hover { background: #b33b4e; }
        #studio { background: #111214; color: #f3f4f6; }
        #title { font-size: 24px; font-weight: 600; }
        #message { color: #c4c7ce; font-size: 14px; }
        #studio button { color: #e3e5e8; background: #26282c; border: 1px solid #3a3c42;
            border-radius: 9px; padding: 8px 13px; box-shadow: none; text-shadow: none; }
        #studio button:hover { background: #34373e; }
        #studio button#primary { color: #161a0f; background: #d0fa65; font-weight: 600; }
        #ready { background: #1b1d20; color: white; border: 1px solid #414448; }
        #ready button { background: transparent; border: none; box-shadow: none; text-shadow: none;
            border-radius: 7px; padding: 6px 9px; color: #f1f3f6; font-size: 14px; font-weight: 600; }
        #ready button:hover { background: #303337; }
        #ready #check { color: #cff874; font-size: 21px; }
        #ready #failed { color: #ff7777; font-size: 21px; }
        #ready #notice-action { color: #bec2c8; font-size: 12px; font-weight: 400; }
        #ready #dismiss { color: #bec2c8; font-size: 20px; }
        """)
        Gtk.StyleContext.add_provider_for_screen(self.window.get_screen(), css, Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION)
        cover = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=18)
        cover.set_name("studio")
        box = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=17)
        box.set_halign(Gtk.Align.CENTER)
        box.set_valign(Gtk.Align.CENTER)
        cover.pack_start(box, True, True, 0)
        if ICON.is_file():
            from gi.repository import GdkPixbuf
            try:
                texture = GdkPixbuf.Pixbuf.new_from_file_at_scale(str(ICON), 72, 72, True)
                box.pack_start(Gtk.Image.new_from_pixbuf(texture), False, False, 0)
            except GLib.Error:
                pass
        self.title = Gtk.Label()
        self.title.set_name("title")
        self.detail = Gtk.Label()
        self.detail.set_name("message")
        self.detail.set_line_wrap(True)
        self.detail.set_max_width_chars(64)
        self.detail.set_justify(Gtk.Justification.CENTER)
        self.spinner = Gtk.Spinner()
        self.actions = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=9)
        self.actions.set_halign(Gtk.Align.CENTER)
        for widget in (self.title, self.detail, self.spinner, self.actions):
            box.pack_start(widget, False, False, 0)
        self.stack.add_named(cover, "setup")

    def show(self, title, message, *buttons, wait=True):
        if self.closed:
            return
        self.watch_ready(False)
        self.clear_ready()
        self.online = False
        self.stack.set_visible_child_name("setup")
        self.title.set_text(title)
        self.detail.set_text(message)
        if wait:
            self.spinner.start()
        else:
            self.spinner.stop()
        signature = tuple(label for label, _ in buttons)
        if self.last_status != signature:
            self.last_status = signature
            for child in self.actions.get_children():
                self.actions.remove(child)
            for label, callback in buttons:
                button = Gtk.Button(label=label)
                button.connect("clicked", lambda _, fn=callback: fn())
                self.actions.pack_start(button, False, False, 0)
            if buttons:
                button.set_name("primary")
            self.actions.show_all()

    def alert(self, title, message):
        if self.closed:
            return
        dialog = Gtk.MessageDialog(transient_for=self.window, modal=True, message_type=Gtk.MessageType.INFO,
                                   buttons=Gtk.ButtonsType.CLOSE, text=title)
        dialog.format_secondary_text(message)
        dialog.run()
        dialog.destroy()

    def open_uri(self, uri):
        try:
            Gio.AppInfo.launch_default_for_uri(uri, None)
        except GLib.Error as error:
            self.alert("Could not open the selected item", str(error))

    def setup(self):
        if self.setup_proc is not None and self.setup_proc.poll() is None:
            return
        utility = HERE / "setup_studio.py"
        if not utility.is_file():
            self.alert("Setup is missing", "Extract the full package and run linux/install.sh again.")
            return
        try:
            self.setup_proc = subprocess.Popen(["/usr/bin/python3", str(utility), "--setup"], cwd=str(HERE))
        except OSError as error:
            self.alert("Setup could not open", str(error))
            return
        GLib.timeout_add(500, self.setup_done)

    def setup_done(self):
        if self.closed:
            return False
        if self.setup_proc.poll() is None:
            return True
        if self.setup_proc.returncode == 0:
            new = read_config()
            if self.online and new != self.config:
                self.alert("Setup updated", "Reopen Studio to use the new connection. Save any drafts first.")
            if not self.online:
                self.retry()
        return False

    def show_models(self):
        selected = self.config.get("root")
        if selected:
            folder = Path(selected).expanduser() / "models"
            if folder.is_absolute() and folder.is_dir():
                self.open_uri(folder.as_uri())
                return
        self.alert("Choose your ComfyUI folder", "Open Setup and select the build folder containing models and custom_nodes. Shared model folders can also be managed in Comfy Desktop.")
        self.setup()

    def show_library(self):
        if self.library_pending:
            return
        self.library_pending = True
        token, port, root = self.sequence, self.port, self.config.get("root")

        def finish(folder, available):
            self.library_pending = False
            if (self.closed or not self.online or token != self.sequence or port != self.port or
                    not local_url(self.web.get_uri(), port)):
                return False
            if available:
                self.open_uri(folder.as_uri())
            else:
                self.alert("Library folder unavailable",
                           "Studio saves the first image or video in H3_Studio inside your ComfyUI output folder. "
                           "If you already have creations, check the active build’s output location." +
                           (f"\n\n{folder}" if folder else ""))
            return False

        def locate():
            folder, available = None, False
            try:
                folder = library_path(port, root)
                if folder is not None:
                    available = all(stat.S_ISDIR(path.lstat().st_mode) for path in (folder.parent, folder))
            except (OSError, RuntimeError, ValueError):
                pass
            GLib.idle_add(finish, folder, available)

        threading.Thread(target=locate, name="Studio library folder", daemon=True).start()

    def open_comfy(self, automatic=False):
        if self.launched is not None and self.launched.poll() is None:
            if not automatic:
                self.alert("ComfyUI is running", "Open its window from the desktop task switcher. If you started a manual build, use its terminal to check the logs.")
            return
        self.launch_attempted = True
        try:
            launcher = find_launcher(self.config)
            if launcher is None:
                if not automatic:
                    self.alert("Choose a ComfyUI launcher", "Choose a trusted Comfy Desktop app, AppImage or startup script in Setup. Alternatively, start ComfyUI yourself.")
                    self.setup()
                return
            if already_running(launcher):
                if not automatic:
                    self.alert("ComfyUI is running", "Select the Comfy Desktop window from your task switcher.")
                return
            self.launched = launch_comfy(launcher)
        except (GLib.Error, OSError, RuntimeError, ValueError) as error:
            self.launch_error = str(error)
            if not automatic:
                self.alert("Could not open ComfyUI", self.launch_error)

    def retry(self):
        self.sequence += 1
        self.config = read_config()
        self.started = time.monotonic()
        self.port = None
        self.pending = False
        self.launch_attempted = False
        self.launch_error = ""
        self.show("Starting Generation Studio", "Checking for a local ComfyUI build…")
        self.check(self.sequence)

    def check(self, token):
        if self.closed or token != self.sequence or self.pending or self.online:
            return False
        if self.setup_proc is not None and self.setup_proc.poll() is None:
            GLib.timeout_add(1500, self.check, token)
            return False
        self.pending = True
        def probe():
            try:
                status, port = discover(self.config)
            except Exception as exc:
                GLib.idle_add(self.report, token, "failed", None, str(exc))
            else:
                GLib.idle_add(self.report, token, status, port, "")
        threading.Thread(target=probe, name="ComfyUI readiness", daemon=True).start()
        return False

    def report(self, token, status, port, message):
        if self.closed or token != self.sequence:
            return False
        self.pending = False
        if status == "ready":
            self.load_studio(port)
            return False
        setup = ("Setup", self.setup)
        retry = ("Check again", self.retry)
        open_app = ("Open ComfyUI", self.open_comfy)
        guide = ("Setup guide", lambda: self.open_uri(BUILDS))
        if status == "core":
            self.show("Check your ComfyUI build",
                      "Open the active build’s logs. Update or repair its Python packages, then restart the build once its queue is clear. Studio will retry.",
                      open_app, guide, retry)
        elif status == "extension":
            self.show("Connect Studio to ComfyUI",
                      "Choose Setup and select the active ComfyUI folder. Save your work and wait for the queue to clear. Restart that build once so it loads Studio.",
                      open_app, guide, setup, retry)
        elif status == "failed":
            self.show("Could not check ComfyUI", message, guide, setup, retry)
        else:
            if not self.launch_attempted:
                self.open_comfy(automatic=True)
            try:
                launcher = find_launcher(self.config)
            except (OSError, RuntimeError, ValueError, GLib.Error):
                launcher = None
            if not launcher:
                self.show("Set up ComfyUI",
                          (self.launch_error + "\n\n" if self.launch_error else "") +
                          "1. Install Comfy Desktop or open your existing local build.\n"
                          "2. In Setup choose the build folder and launcher.\n"
                          "3. Start the build and enable Auto start in Comfy Desktop.\n"
                          "Studio will keep checking for a connection.",
                          ("Download Comfy", lambda: self.open_uri(COMFY_DOWNLOAD)), setup, retry)
            else:
                seconds = int(time.monotonic() - self.started)
                error = self.launch_error
                if self.launched and self.launched.poll() not in (None, 0):
                    error = "The launcher stopped. Check permissions and its startup logs."
                self.show("Waiting for ComfyUI",
                          "Start your local build in Comfy Desktop. Turn on Auto start for next time. If a dependency fails, check the build log and use its update or repair options.\n"
                          + (error + "\n" if error else "") + f"Checking {', '.join(map(str, ports(self.config)))} · {seconds} s",
                          open_app, guide, setup, retry)
        GLib.timeout_add(2500, self.check, token)
        return False

    def create_view(self):
        manager = WebKit2.UserContentManager()
        manager.connect("script-message-received::studio", self.bridge)
        if not manager.register_script_message_handler("studio"):
            raise RuntimeError("Could not initialize the Studio controls.")
        web = WebKit2.WebView.new_with_user_content_manager(manager)
        web.get_website_data_manager().set_network_proxy_settings(WebKit2.NetworkProxyMode.NO_PROXY, None)
        web.get_settings().set_allow_file_access_from_file_urls(False)
        web.get_settings().set_media_playback_requires_user_gesture(False)
        web.connect("decide-policy", self.decide_policy)
        web.connect("permission-request", self.deny_permission)
        web.connect("load-changed", self.load_changed)
        web.connect("load-failed", self.load_failed)
        web.connect("web-process-terminated", self.web_terminated)
        web.get_context().connect("download-started", self.download_started)
        # WebKitGTK's default run-file-chooser handler supplies the native GTK
        # picker and honors the page's allowed MIME types and multiple selection.
        self.stack.add_named(web, "studio")
        web.show()
        self.web = web

    def load_studio(self, port):
        self.port = port
        self.show("Opening Generation Studio", "Connecting to your local build…",
                  ("Setup", self.setup), ("Check again", self.retry))
        try:
            if self.web is None:
                self.create_view()
            self.web.load_uri(f"http://127.0.0.1:{port}{STUDIO}?desktop=1&linux=1&v={secrets.token_hex(8)}")
            GLib.timeout_add_seconds(35, self.load_timeout, self.sequence)
        except (AttributeError, RuntimeError, GLib.Error) as error:
            self.view_error(str(error))

    def load_timeout(self, token):
        if token == self.sequence and not self.online and not self.closed:
            self.view_error("The Studio interface took too long to open. Check ComfyUI and try again.")
        return False

    def view_error(self, message):
        self.sequence += 1
        self.port = None
        self.show("Studio could not open", message, ("Open ComfyUI", self.open_comfy),
                  ("Setup", self.setup), ("Try again", self.retry), wait=False)

    def web_terminated(self, _web, _reason):
        if not self.closed:
            self.view_error("The display process stopped. Jobs sent to ComfyUI may still be running.")

    def load_failed(self, _web, _event, uri, error):
        if (not self.closed and local_url(uri, self.port)
                and not error.matches(WebKit2.NetworkError.quark(), WebKit2.NetworkError.CANCELLED)
                and not error.matches(WebKit2.PolicyError.quark(),
                                      WebKit2.PolicyError.FRAME_LOAD_INTERRUPTED_BY_POLICY_CHANGE)):
            self.view_error(str(error))
        return True

    def load_changed(self, web, event):
        if event == WebKit2.LoadEvent.STARTED:
            self.watch_ready(False)
            self.clear_ready()
            self.online = False
        if (not self.closed and event == WebKit2.LoadEvent.FINISHED and
                local_url(web.get_uri(), self.port)):
            self.test_ready(self.sequence, time.monotonic() + 15)

    def test_ready(self, token, deadline):
        if self.closed or token != self.sequence:
            return False
        script = ("Boolean(document.querySelector('#generate') && "
                  "(document.documentElement.dataset.studioReady === 'true' || "
                  "document.querySelector('#back')?.onclick))")
        if hasattr(self.web, "evaluate_javascript"):
            self.web.evaluate_javascript(script, -1, None, None, None, self.ready_result, (token, deadline))
        else:
            self.web.run_javascript(script, None, self.ready_result, (token, deadline))
        return False

    def ready_result(self, web, result, args):
        token, deadline = args
        if self.closed or token != self.sequence or not local_url(web.get_uri(), self.port):
            return
        try:
            if hasattr(web, "evaluate_javascript_finish"):
                value = web.evaluate_javascript_finish(result)
            else:
                value = web.run_javascript_finish(result).get_js_value()
            ready = value.to_boolean()
        except GLib.Error:
            ready = False
        if ready:
            self.spinner.stop()
            self.stack.set_visible_child_name("studio")
            self.online = True
            web.grab_focus()
            # A restored job can finish before WebKit reports the page ready.
            if self.pending_notice is not None:
                notice, self.pending_notice = self.pending_notice, None
                self.show_ready(*notice)
        elif time.monotonic() < deadline:
            GLib.timeout_add(400, self.test_ready, token, deadline)
        else:
            self.view_error("The Studio scripts did not start. Update WebKitGTK and rerun Setup, then restart your ComfyUI build.")

    def send_event(self, script):
        if self.closed or not local_url(self.web.get_uri(), self.port):
            return
        if hasattr(self.web, "evaluate_javascript"):
            self.web.evaluate_javascript(script, -1, None, None, None, None, None)
        else:
            self.web.run_javascript(script, None, None, None)

    def in_background(self):
        native = self.window.get_window()
        return not self.window.is_active() or bool(native and native.get_state() & Gdk.WindowState.ICONIFIED)

    def watch_ready(self, active):
        # A minimized WebKit view may freeze its JavaScript polling timers.
        if active and self.watch_timer is None:
            self.watch_timer = GLib.timeout_add(3000, self.background_tick)
        elif not active and self.watch_timer is not None:
            GLib.source_remove(self.watch_timer)
            self.watch_timer = None

    def background_tick(self):
        if self.closed or self.watch_timer is None or not local_url(self.web.get_uri(), self.port):
            self.watch_timer = None
            return False
        if self.online and self.in_background():
            self.send_event("window.dispatchEvent(new Event('studio-background-tick'))")
        return True

    def clear_ready(self, *_):
        self.pending_notice = None
        if self.ready_timer is not None:
            GLib.source_remove(self.ready_timer)
            self.ready_timer = None
        if self.ready_window is not None:
            self.ready_window.destroy()
            self.ready_window = None

    def expire_ready(self):
        self.ready_timer = None
        self.clear_ready()
        return False

    def click_ready(self, _button, popup, token):
        if self.ready_window is not popup:
            return
        self.clear_ready()
        if self.closed or not self.online or not local_url(self.web.get_uri(), self.port):
            return
        self.window.deiconify()
        self.window.present()
        self.web.grab_focus()
        self.send_event("window.dispatchEvent(new CustomEvent('studio-ready-click',{detail:" +
                        json.dumps(token) + "}))")

    def show_ready(self, token, kind, jpeg):
        if kind == "chat" and not self.window_hidden():
            return
        self.clear_ready()
        popup = Gtk.Window(type=Gtk.WindowType.TOPLEVEL)
        popup.set_name("ready")
        popup.set_title(NAME)
        popup.set_decorated(False)
        popup.set_resizable(False)
        popup.set_type_hint(Gdk.WindowTypeHint.NOTIFICATION)
        popup.set_skip_taskbar_hint(True)
        popup.set_skip_pager_hint(True)
        popup.set_focus_on_map(False)
        popup.set_accept_focus(False)
        popup.set_keep_above(True)
        if self.in_background():
            popup.stick()
        row = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=6)
        row.set_border_width(7)
        popup.add(row)
        open_result = Gtk.Button()
        open_result.connect("clicked", self.click_ready, popup, token)
        content = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=12)
        content.set_size_request(176, 48)
        open_result.add(content)
        if jpeg:
            from gi.repository import GdkPixbuf
            try:
                memory = Gio.MemoryInputStream.new_from_bytes(GLib.Bytes.new(jpeg))
                image = GdkPixbuf.Pixbuf.new_from_stream_at_scale(memory, 48, 48, True, None)
                content.pack_start(Gtk.Image.new_from_pixbuf(image), False, False, 0)
            except GLib.Error:
                pass
        failed = kind in ("failed", "chatfailed")
        if kind == "chat":
            check = Gtk.Image.new_from_icon_name("mail-unread-symbolic", Gtk.IconSize.LARGE_TOOLBAR)
        else:
            check = Gtk.Label(label="✕" if failed else "✓")
        check.set_name("failed" if failed else "check")
        content.pack_start(check, False, False, 0)
        if kind in STATUS_NOTICES:
            title, action = STATUS_NOTICES[kind]
            labels = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=2)
            labels.set_valign(Gtk.Align.CENTER)
            labels.pack_start(Gtk.Label(label=title, xalign=0), False, False, 0)
            subtitle = Gtk.Label(label=action, xalign=0)
            subtitle.set_name("notice-action")
            labels.pack_start(subtitle, False, False, 0)
            content.pack_start(labels, False, False, 0)
            open_result.get_accessible().set_name(title + ". " + action)
        else:
            content.pack_start(Gtk.Label(label=kind.capitalize() + " ready"), False, False, 0)
        row.pack_start(open_result, True, True, 0)
        dismiss = Gtk.Button(label="×")
        dismiss.set_name("dismiss")
        dismiss.set_tooltip_text("Dismiss")
        dismiss.connect("clicked", self.clear_ready)
        row.pack_start(dismiss, False, False, 0)
        row.show_all()
        monitor = self.window.get_display().get_monitor_at_window(self.window.get_window())
        if monitor:
            area = monitor.get_workarea()
            # An unmapped top-level window can report zero size. The visible
            # content already has its natural size before the first frame.
            _, size = row.get_preferred_size()
            popup.move(area.x + area.width - size.width - 22, area.y + area.height - size.height - 22)
        self.ready_window = popup
        popup.show()
        if kind == "chat" and popup.get_mapped():
            self.send_event("window.dispatchEvent(new CustomEvent('studio-chat-alert',{detail:" +
                            json.dumps(token) + "}))")
        self.ready_timer = GLib.timeout_add(15000 if self.in_background() else 7000, self.expire_ready)

    def bridge(self, _manager, result):
        if self.closed or not local_url(self.web.get_uri(), self.port):
            return
        value = result.get_js_value()
        if not value.is_string():
            return
        command = value.to_string()
        if command == "studio:fullscreen-state":
            self.report_fullscreen()
        elif command == "studio:ready-support":
            self.send_event("window.dispatchEvent(new Event('studio-ready-extended'));"
                            "window.dispatchEvent(new Event('studio-ready-supported'))")
        elif command == "studio:library-support":
            self.send_event("window.dispatchEvent(new Event('studio-library-supported'))")
        elif command in ("studio:watch-ready", "studio:unwatch-ready"):
            self.watch_ready(command == "studio:watch-ready")
        elif command == "studio:clear-ready":
            self.clear_ready()
        elif command.startswith("studio:ready:"):
            notice = ready_message(command)
            if notice and self.online:
                self.show_ready(*notice)
            elif notice:
                self.pending_notice = notice
        elif not self.online:
            return
        elif command == "studio:fullscreen":
            self.toggle_fullscreen()
        elif command == "studio:models":
            self.show_models()
        elif command == "studio:open-library":
            self.show_library()
        elif command == "studio:setup":
            self.setup()
        elif command == "studio:guide":
            self.open_uri(GUIDE)
        elif command == "studio:tailscale-download":
            self.open_uri("https://tailscale.com/download")
        elif command == "studio:tailscale-android":
            self.open_uri("https://play.google.com/store/apps/details?id=com.tailscale.ipn")
        elif command == "studio:tailscale-ios":
            self.open_uri("https://apps.apple.com/app/tailscale/id1470499037")
        elif command == "studio:open-comfy":
            self.open_comfy()

    def deny_permission(self, _web, request):
        request.deny()
        return True

    def decide_policy(self, _web, decision, kind):
        if kind == WebKit2.PolicyDecisionType.NAVIGATION_ACTION:
            uri = decision.get_navigation_action().get_request().get_uri()
        elif kind == WebKit2.PolicyDecisionType.RESPONSE:
            if not decision.is_main_frame_main_resource():
                return False
            uri = decision.get_response().get_uri()
        else:
            # Block new windows, including links that would escape Studio.
            decision.ignore()
            return True
        if local_url(uri, self.port):
            decision.use()
        elif local_url(uri, self.port, ("/api/view",)):
            decision.download()
        else:
            decision.ignore()
        return True

    def download_started(self, _context, download):
        if self.closed or not local_url(download.get_request().get_uri(), self.port, ("/api/view",)):
            download.cancel()
            return
        download.connect("decide-destination", self.save_download)
        download.connect("failed", self.download_failed)

    def save_download(self, download, suggested):
        response = download.get_response()
        if (self.closed or not response or response.get_status_code() != 200 or
                not local_url(response.get_uri(), self.port, ("/api/view",))):
            download.cancel()
            return True
        dialog = Gtk.FileChooserDialog(title="Save generation", transient_for=self.window, modal=True,
                                       action=Gtk.FileChooserAction.SAVE)
        dialog.add_buttons("Cancel", Gtk.ResponseType.CANCEL, "Save", Gtk.ResponseType.ACCEPT)
        dialog.set_default_response(Gtk.ResponseType.ACCEPT)
        folder = GLib.get_user_special_dir(GLib.UserDirectory.DIRECTORY_DOWNLOAD)
        if folder and Path(folder).is_dir():
            dialog.set_current_folder(folder)
        name = Path(suggested or "generation").name
        dialog.set_current_name(name if name and not name.startswith(".") else "generation")
        destination = None
        while dialog.run() == Gtk.ResponseType.ACCEPT:
            filename = dialog.get_filename()
            if filename and not os.path.lexists(filename):
                destination = Path(filename).as_uri()
                break
            dialog.set_title("Choose an unused file name")
        dialog.destroy()
        if destination:
            download.set_allow_overwrite(False)
            download.set_destination(destination)
        else:
            download.cancel()
        return True

    def download_failed(self, _download, error):
        if not error.matches(WebKit2.DownloadError.quark(), WebKit2.DownloadError.CANCELLED_BY_USER):
            self.alert("Could not save the generation", str(error))


def activate(app):
    window = app.get_active_window()
    if window:
        window.present()
    else:
        app.studio = Studio(app)


def main():
    parser = argparse.ArgumentParser(description="Open Generation Studio in its own Linux desktop window.")
    parser.add_argument("--check", action="store_true", help="Check GTK and WebKitGTK dependencies without opening a window.")
    args = parser.parse_args()
    try:
        load_runtime()
    except (ImportError, ValueError, RuntimeError, OSError) as error:
        if args.check:
            print(DEPS, "\n", error, file=sys.stderr)
        else:
            missing_runtime(error)
        return 1
    if args.check:
        print(f"GTK {Gtk.get_major_version()}.{Gtk.get_minor_version()}, "
              f"WebKitGTK {WebKit2.get_major_version()}.{WebKit2.get_minor_version()} (API 4.1)")
        return 0
    if not Gdk.Display.get_default():
        print("Open Generation Studio from a Linux desktop session.", file=sys.stderr)
        return 1
    GLib.set_prgname(APP_ID)
    GLib.set_application_name(NAME)
    app = Gtk.Application(application_id=APP_ID, flags=Gio.ApplicationFlags.FLAGS_NONE)
    app.connect("activate", activate)
    return app.run([sys.argv[0]])


if __name__ == "__main__":
    sys.exit(main())
