#!/usr/bin/python3
"""Offline checks. All writes are confined to a disposable Linux home."""
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile

HERE = Path(__file__).resolve().parent
SLUG = "local_generation_studio"
ENTRY = "local.generationstudio.app.desktop"


def test_install(base):
    home = base / "studio user"
    home.mkdir()
    env = dict(os.environ, HOME=str(home), XDG_DATA_HOME=str(home / ".local/share"),
               XDG_CONFIG_HOME=str(home / ".config"), XDG_CACHE_HOME=str(home / ".cache"),
               PYTHONDONTWRITEBYTECODE="1")
    for key in ("DISPLAY", "WAYLAND_DISPLAY", "DBUS_SESSION_BUS_ADDRESS", "XDG_RUNTIME_DIR"):
        env.pop(key, None)
    pkg = base / "package"
    src = HERE.parent / SLUG
    if not src.is_dir():
        src = HERE.parents[2] / "custom_nodes" / SLUG
    (pkg / "linux").mkdir(parents=True)
    for name in ("install.sh", "setup_studio.py", "README.md", "studio.py"):
        shutil.copyfile(HERE / name, pkg / "linux" / name)
    for name in ("device_info.py", "creations.py", "workers.py", "assistant_runtime.py", "apple_engines.py", "lmstudio_local.py", "timeline.py", "remote.py", "__init__.py", "README.md"):
        (pkg / SLUG).mkdir(exist_ok=True)
        shutil.copyfile(src / name, pkg / SLUG / name)
    shutil.copytree(src / "web", pkg / SLUG / "web")
    desktop = home / "Desktop"
    desktop.mkdir()
    root = home / "ComfyUI portable" / "ComfyUI"
    (root / "models").mkdir(parents=True)
    (root / "custom_nodes").mkdir()
    launcher = home / "launch test.sh"
    launcher.write_text("#!/bin/sh\nexit 1\n")
    launcher.chmod(0o755)
    cfg = home / ".config/generation-studio/config.json"
    app = home / ".local/share/generation-studio"
    menu = app.parent / "applications" / ENTRY
    shortcut = desktop / "Generation Studio.desktop"
    live = root / "custom_nodes" / SLUG

    def run(*args, repair=False, fail=False):
        script = (app if repair else pkg) / "linux/install.sh"
        cmd = ["bash", str(script), "--no-launch", "--root", str(root.parent)]
        if repair:
            cmd.append("--setup")
        proc = subprocess.run(cmd + list(args), text=True, cwd=home, env=env,
                              capture_output=True, timeout=25)
        assert (proc.returncode != 0) == fail, (proc.args, proc.returncode, proc.stdout, proc.stderr)
        return proc

    run("--port", "65536", fail=True)
    run("--root", str(home), fail=True)
    run("--launcher", str(launcher) + " --args", fail=True)
    assert not cfg.exists()
    result = run("--port", "8188", "--launcher", str(launcher))
    defaults = {"root": str(root), "launcher": str(launcher), "port": "8188"}
    assert json.loads(cfg.read_text()) == defaults
    assert cfg.stat().st_mode & 0o777 == 0o600
    for rel in ("web/logo.svg", "web/extension.js", "web/index.html", "web/studio.mjs", "device_info.py", "creations.py", "workers.py", "assistant_runtime.py", "apple_engines.py", "lmstudio_local.py", "timeline.py", "remote.py"):
        assert (live / rel).read_bytes() == (app / SLUG / rel).read_bytes() == (src / rel).read_bytes()
    assert menu.read_bytes() == shortcut.read_bytes()
    assert 'StartupWMClass=GenerationStudio' in menu.read_text()
    assert os.access(shortcut, os.X_OK)
    if shutil.which("desktop-file-validate"):
        subprocess.run(["desktop-file-validate", str(menu)], env=env, cwd=home, check=True)
    if subprocess.run(["/usr/bin/python3", "-B", "-c", "import gi"], cwd=home, env=env,
                      capture_output=True).returncode == 0:
        inspect = """
import sys
try:
    from gi.repository import GioUnix as api
except ImportError:
    from gi.repository import Gio as api
app = api.DesktopAppInfo.new_from_filename(sys.argv[1])
assert app and app.get_name() == 'Generation Studio'
assert app.get_executable() == '/usr/bin/python3'
assert app.get_startup_wm_class() == 'GenerationStudio'
assert 'Setup' in app.list_actions()
"""
        subprocess.run(["/usr/bin/python3", "-B", "-c", inspect, str(menu)], cwd=home, env=env, check=True)
        print("PASS  GIO read the menu entry and repair action.")
    print("PASS  Validated launcher, root and port. Installed extension, settings and desktop entries.")
    print(result.stderr.strip() or "Host dependencies available.")
    run()
    assert not (app / "backups").exists()
    cfg.write_text(json.dumps(dict(defaults, futureKey=True)))
    (live / "web/index.html").write_text("old version")
    (live / "local-notes.txt").write_text("preserved")
    shortcut.write_text("personal shortcut")
    run("--port", "", "--launcher", "", repair=True)
    assert json.loads(cfg.read_text()) == dict(defaults, launcher="", port="", futureKey=True)
    assert (live / "web/index.html").read_bytes() == (src / "web/index.html").read_bytes()
    assert (live / "local-notes.txt").read_text() == "preserved"
    assert shortcut.read_text() == "personal shortcut"
    assert any(p.read_text() == "old version" for p in (app / "backups").glob("*/comfy/web/index.html"))
    print("PASS  Repeat install, backup, repair, preference reset and unrelated file preservation.")
    (live / "README.md").write_text("rollback marker")
    (live / "web/index.html").unlink()
    (live / "web/index.html").symlink_to(launcher)
    run(repair=True, fail=True)
    assert (live / "README.md").read_text() == "rollback marker"
    assert launcher.read_text() == "#!/bin/sh\nexit 1\n"
    (live / "web/index.html").unlink()
    (live / "web/extension.js").write_text("another extension")
    run(repair=True, fail=True)
    assert (live / "web/extension.js").read_text() == "another extension"
    cfg.write_text("{")
    run(fail=True)
    assert cfg.read_text() == "{"
    print("PASS  Rejected symlink, rolled back changes and preserved a foreign extension and unreadable config.")


if __name__ == "__main__":
    with tempfile.TemporaryDirectory(prefix="studio-installer-") as tmp:
        test_install(Path(tmp))
