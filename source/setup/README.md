# Windows setup

Run `./Build.ps1` in this setup folder on 64-bit Windows with the stock .NET Framework 4.8 compiler. The script looks for Studio.ico in the sibling bin folder created by the host build, the packaged windows/x64 folder, then the installed app. To choose the icon explicitly, use `./Build.ps1 -Icon 'path/to/Studio.ico'`. The wizard is AnyCPU, runs as the current user, and uses WinForms and Windows Script Host. Run `./Build.ps1 -Test` to build only the sandbox test executable. The test uses a fresh `qa-temp-*` directory beside the source with mock binaries, extension, launcher, Desktop and Start menu. It never starts a launcher. Offscreen page captures are saved as `page-0.png` and `page-1.png`.

## Layout

Ship the full directory tree. Setup only copies the listed files and ignores caches.

```text
package/
  local_generation_studio/
    __init__.py
    device_info.py
    creations.py
    workers.py
    README.md
    web/
  windows/
    SetupStudio.exe
    x64/
    arm64/
```

Both architecture folders contain `GenerationStudio.exe`, `GenerationStudio.exe.config`, `Studio.ico`, `Microsoft.Web.WebView2.Core.dll`, `Microsoft.Web.WebView2.WinForms.dll`, `WebView2Loader.dll`, `LICENSE.txt` and `NOTICE.txt`. Use the matching host and loader for each architecture. Keep both original SDK notice files with each build. Setup copies them to the user's installation alongside the DLLs.

Extract the whole package, then run `windows/SetupStudio.exe`. The wizard checks for a supported Windows platform, .NET Framework 4.8 on x64 or 4.8.1 on Windows 11 ARM64, WebView2 Evergreen and a complete local package. Its links open only when clicked. For GPU requirements consult the [ComfyUI installation guide](https://docs.comfy.org/installation/system_requirements). Windows ARM64 needs a separately working ComfyUI setup. The wizard makes no NPU acceleration assumptions.

Select the user's ComfyUI root containing `models` and `custom_nodes`. For portable installs select an existing trusted local launch script. Optional explicit launchers are full paths to .bat, .cmd or .exe files without arguments. Leaving the launcher's path blank uses Comfy Desktop. Empty port settings let Studio probe both 8000 and 8188.

## Repair and updates

Per-user install paths under `%LOCALAPPDATA%/GenerationStudio` are `bin/` for the app, setup and UTF-8 `studio.ini`, `extension/local_generation_studio/` for the extension source used during repairs and `backups/` for changed files. The active extension is copied to the chosen ComfyUI root under `custom_nodes/local_generation_studio`. Desktop and Start menu links target the per-user host.

Rerun the installed `bin/SetupStudio.exe` to adjust connection settings, restore shortcuts or reapply the stored extension. Use the extracted package wizard to update host binaries after closing Studio. Existing model files, workflows, unrecognized settings and extra extension files are preserved. Let current jobs finish, save unsaved edits and restart ComfyUI and Studio after changing the extension.
