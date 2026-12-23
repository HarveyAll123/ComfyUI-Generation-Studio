# Generation Studio for Linux

## Install

Open [ComfyUI](https://www.comfy.org/download) once and find its data folder. It must contain both `models` and `custom_nodes`. If you run ComfyUI from source, follow the [installation and hardware guide](https://docs.comfy.org/installation/system_requirements) for your graphics stack. ComfyUI supplies the compute environment and model files.

Use your software manager to install the system Python 3 bindings for GTK 3 and WebKitGTK 4.1. Studio uses `/usr/bin/python3` independently of ComfyUI’s Python environment. Setup leaves system packages and drivers alone.

| Distribution | Packages |
|---|---|
| [Ubuntu](https://packages.ubuntu.com/noble/gir1.2-webkit2-4.1) or Debian | `python3 python3-gi gir1.2-gtk-3.0 gir1.2-webkit2-4.1` |
| [Fedora](https://packages.fedoraproject.org/pkgs/webkitgtk/webkit2gtk4.1/) | `python3 python3-gobject gtk3 webkit2gtk4.1` |
| [Arch](https://archlinux.org/packages/extra/x86_64/webkit2gtk-4.1/) | `python python-gobject gtk3 webkit2gtk-4.1` |

See also [PyGObject’s distribution packages](https://pygobject.gnome.org/getting_started.html). If GTK itself is missing, Setup tries Zenity, KDialog or xmessage and prints instructions in the terminal. If a preview has no picture or audio, check your distribution’s GStreamer codecs.

Extract the complete distribution. Keep the `linux` and `local_generation_studio` folders side by side. From the extracted folder, run this command as your desktop user.

```sh
bash linux/install.sh
```

1. Choose the ComfyUI data folder or its portable parent containing `ComfyUI/`.
2. Leave **Custom launcher** blank for Comfy Desktop detection or if you start ComfyUI yourself. For a manual install, choose a trusted executable startup script, AppImage or `.desktop` file. Use a single path without arguments. A script can set the working directory, activate the correct environment and supply your usual ComfyUI arguments.
3. Leave **Local port** blank to check 8000 and 8188, or enter the port used by your instance.
4. Select **Install Studio**. If ComfyUI was open, let current jobs finish, save your work and restart it to load the extension. Open **Generation Studio** from the applications menu. If a desktop shortcut was added, your desktop environment may ask you to allow launching it.

## Update or repair

Run the installer from a newer package to update. For repairs, press **Ctrl+,** in Studio, use **Setup and repair** in the application menu or run the installed helper.

```sh
bash "$HOME/.local/share/generation-studio/linux/install.sh" --setup
```

Setup copies the extension into `custom_nodes/local_generation_studio` under the chosen root. Studio keeps the host and a repair copy in `~/.local/share/generation-studio/`, changed files in its `backups/` directory, settings in `~/.config/generation-studio/config.json` and a menu entry in `~/.local/share/applications/`. Custom XDG data and config directories override these defaults. Selecting a different ComfyUI root leaves the old extension in place.

## Command line and tests

For an unattended install, supply both flags. Explicitly passing `--port ''` or `--launcher ''` restores automatic detection. Without those options, existing preferences are preserved. This mode can stage files on a machine missing the GUI packages and prints a warning if they are unavailable.

```sh
bash linux/install.sh --no-launch --root "$HOME/ComfyUI"
```

The installer checks use a temporary home and a mock ComfyUI folder. Run them from the source tree with `/usr/bin/python3 -B linux/test_setup.py`. To check host prerequisites without starting the desktop window, run `/usr/bin/python3 -B linux/studio.py --check`.
