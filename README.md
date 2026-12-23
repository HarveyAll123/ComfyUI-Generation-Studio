# Generation Studio

A desktop workspace for making images and videos locally with [ComfyUI](https://www.comfy.org/download). Switch between text, image editing, keyframes and reference media without rewiring a graph. The interface runs in its own app window and connects to your local ComfyUI server.

![Studio with image controls, an illustrated landscape preview and the collapsible history strip](docs/studio.png)

## Install

Download the entire project with **Code → Download ZIP** or clone it. Extract the ZIP before running setup. Keep `local_generation_studio` beside the platform folders. Each computer needs a local ComfyUI build and compatible model files.

| System | Start setup |
| --- | --- |
| **Windows 10/11 x64 or Windows 11 Arm64** | Open `windows/SetupStudio.exe`. The wizard checks .NET and WebView2, locates ComfyUI, and adds Desktop and Start menu shortcuts. |
| **macOS 13+ on Apple silicon** | Open `mac/Install Generation Studio.command`. The installer uses Apple Command Line Tools to build the app locally. See the [Mac guide](mac/Read%20me%20first.md). |
| **Desktop Linux** | From the extracted directory run `bash linux/install.sh`. The wizard checks GTK 3, WebKitGTK 4.1 and PyGObject. See the [Linux guide](linux/README.md) for distro packages. |

1. Install and open a local ComfyUI build once. For automatic launch with Comfy Desktop, right-click the local build under **Builds** and enable **Auto start**.
2. Select the data folder containing `models` and `custom_nodes`. For a portable installation, select the launcher that normally starts ComfyUI. Default ports are 8000 and 8188.
3. Save your work, let existing jobs finish and restart the ComfyUI build once to load the Studio extension.
4. Open **Generation Studio → Models → Scan models**. Missing files and nodes appear under each model. Use a matching template in ComfyUI to install weights.

The package includes locally built, unsigned Windows executables and the source for each platform. The Mac installer builds and signs the application on your computer. Review the code before installing. Setup provides guidance and official download links for missing components. It leaves system drivers and your model collection in place.

## Create

- Choose **Image** or **Video**, select a model and choose a supported mode. Studio disables unavailable modes and updates its list when you add compatible files.
- Choose **Outputs** for 1–8 variations. Add more prompts while earlier jobs run. Open the list beside **Generate** to monitor, pause, cancel or resume work.
- Switch **Video sound** off for a silent export on supported workflows. Reference audio has separate controls.
- Open **History** below the preview. **Hide** and **Show** resize the preview, and **Library** opens a searchable grid of saved images and videos. The panel remembers your preference and honors reduced motion.
- Studio saves to the current ComfyUI output directory under `H3_Studio`. A local profile keeps queue details including prepared prompts, input paths, seeds and recent result metadata. The library reads the latest 250 Studio files. See the [user guide](local_generation_studio/README.md).

## Compatibility

Studio uses the device selected by ComfyUI. See the [ComfyUI hardware requirements](https://docs.comfy.org/installation/system_requirements) for CUDA, ROCm, Intel XPU, Apple Metal and CPU support. An Arm64 app on a Snapdragon laptop still needs a working local ComfyUI backend. This release provides no Qualcomm NPU or Adreno acceleration.

Profiles include MiniMax H3, Pika H3 Flex, Qwen Image 2.1, selected FLUX, Wan 2.2 and Z-Image variants, and compatible self-contained SD 1.x and SDXL checkpoints. Support depends on the files, node versions and hardware. New architectures require matching workflows. Model weights are distributed separately under their own terms.

A single GPU handles one render at a time. Studio waits when the engine is busy or memory falls below its thresholds. A failed render pauses waiting jobs. Keep Studio open to dispatch the next job. Prepared work reopens paused. See [optional two-GPU setup](docs/parallel.md) for the conditions under which two jobs can overlap. These estimates cannot guarantee hardware stability.

## Development

- [Windows host](source/host/README.md) and [setup wizard](source/setup/README.md) use PowerShell and the .NET Framework compiler. The Windows distributions include Microsoft's WebView2 SDK binaries, [license](windows/x64/LICENSE.txt) and [notices](windows/x64/NOTICE.txt).
- The Mac source is [main.swift](mac/main.swift). The Linux app uses [studio.py](linux/studio.py). Both load the same [Studio UI](local_generation_studio/web).
- Run `node --test tests/*.test.mjs` from the project root with a recent Node.js version. The Linux tests and Windows setup tests use temporary fixtures.
- Tested on Windows x64 with a local ComfyUI build, with small CPU export jobs, and in an isolated Ubuntu GTK session using simulated ComfyUI responses. Physical dual-GPU rendering, Windows Arm64 and macOS still need on-device validation.
