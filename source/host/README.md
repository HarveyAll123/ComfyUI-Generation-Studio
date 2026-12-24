# Generation Studio Windows host

GenerationStudio.exe opens the installed ComfyUI Studio extension in a Windows taskbar window. It uses Microsoft Edge WebView2 Runtime with its own local profile. Requests go to ComfyUI over its loopback API. Closing the app leaves ComfyUI and any running generation open. Opening the shortcut twice activates the existing window.

## Installation and startup

Copy these files from the matching build to a writable, per-user installation folder. Keep them together.

- GenerationStudio.exe and GenerationStudio.exe.config
- Microsoft.Web.WebView2.Core.dll and Microsoft.Web.WebView2.WinForms.dll
- WebView2Loader.dll for the target architecture
- LICENSE.txt, NOTICE.txt and Studio.ico
- SetupStudio.exe, if you are using the bundled wizard

The x64 build targets Windows with .NET Framework 4.8 or newer. The native Windows 11 ARM64 package needs .NET Framework 4.8.1 and the ARM64 WebView2 Runtime. The application is an AnyCPU IL-only assembly there, with a native ARM64 WebView2 loader. Verify the ComfyUI installation and supported compute device separately. Whether a device can load a specific image or video model depends on that device's inference backend, memory and weights.

Place studio.ini beside the executable. Use UTF-8, one setting per line. For example,

    Root=C:\Users\YourName\Documents\ComfyUI
    Launcher=C:\Apps\ComfyUI\Comfy Desktop.exe
    Port=8000

- Root points to the folder containing models and custom_nodes. By default it uses the current user's Documents\ComfyUI.
- Launcher is optional. Select the full path to an existing trusted .exe, .cmd or .bat that starts ComfyUI. No arguments are interpreted. An explicit batch launcher must work with its own directory as the working directory.
- When Launcher is blank, Studio checks standard Comfy Desktop and ComfyUI installation paths under the per-user local Programs directory and Program Files.
- When Port is blank, Studio checks ports 8000 and 8188. It uses 127.0.0.1 and expects the local ComfyUI endpoint at /api/system_stats, plus the installed Studio extension page.
- If ComfyUI is already running and the extension is missing, install the extension, save your work and restart the backend. Try again reloads studio.ini.
- The host restricts document navigation to the local Studio page. Fixed installation links open in the user's external browser only when requested.
- Open library folder asks the running backend for its local `H3_Studio` output directory. Older sessions use ComfyUI's output or base directory options, then the configured root. Explorer opens an existing local folder only. Network drives, junctions and symbolic links are excluded.

## Studio notifications

Studio displays one popup at a time for seven seconds, or 15 seconds on the active display when minimized. Click it to bring Studio forward or click the X to dismiss. The page can supply a small JPEG when previews are enabled. The host only uses the thumbnail in memory and never sends it to Windows notification history. A privacy change, page reload or exit dismisses the current popup.

A failed generation has a red X. Click it to open the queue. A failed chat request also has a red X and opens Chat. Chat replies show a message icon and **Open Chat** when Studio is minimized, hidden or completely covered. The coverage check runs when a reply arrives. It considers visible desktop areas across monitors and multiple windows together. Per-pixel transparent overlays may still leave part of the page visible, so Studio ignores those overlays. These alerts accept neither previews nor chat text. A displayed Chat reply sends the page a one-time notification token so it can play a sound.

While Studio is minimized, hidden or inactive and tracking jobs, Windows prompts the page to check for results every 2.7 seconds. This timer stops when Studio becomes active, the queue no longer needs monitoring, the page reloads or Studio closes.

## Build and tests

Use PowerShell 7.2 or newer on Windows with the .NET Framework 4.8 x64 compiler. Close Studio before rebuilding. Build.ps1 uses [Microsoft.Web.WebView2 1.0.4402.50](https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/1.0.4402.50/microsoft.web.webview2.1.0.4402.50.nupkg) as sdk.nupkg in the host folder. It verifies the NuGet SHA-512 digest and the three Microsoft Authenticode signatures. Verify-PE.ps1 checks target architectures and CLR flags.

Each Windows package must include the SDK's original LICENSE.txt and NOTICE.txt beside the WebView2 assemblies and loader. The browser engine comes from the separately installed [Evergreen Runtime](https://developer.microsoft.com/en-us/microsoft-edge/webview2/#download).

From this host folder, run `./Build.ps1`. If sdk.nupkg is missing, the script downloads the pinned release from NuGet. To supply it yourself, download it from the link above, name it sdk.nupkg and run `./Build.ps1 -Offline`. Windows certificate checks still use your system's trust settings. The script creates `../bin` for x64 and `../bin/arm64` for Windows on Arm. Build the wizard separately with `../setup/Build.ps1`. When packaging, copy only the intended files to the architecture folders under windows and put SetupStudio.exe directly under windows.

GenerationStudio.exe --verify runs a hidden connectivity and UI readiness check against an already-running ComfyUI, using an isolated test profile. It never starts the backend. TestStartup.ps1 runs two concurrent hidden test instances against a temporary local mock server. Neither test queues image or video work. Distribute only the intended application files, never a WebView2Data folder, test profile, user configuration or build output from this host directory.

Run `./TestReadyPopup.ps1` for an offscreen test of the popup, including chat and failure badges, simulated multi-window coverage, hidden previews, JPEG validation, click and dismiss behavior, DPI scaling, automatic expiry and background polling. It does not launch ComfyUI or open a visible window.

Run `./TestLibrary.ps1` to check folder lookup and local path validation against an isolated loopback server. The test uses synthetic directories under `proof` and never opens Explorer.
