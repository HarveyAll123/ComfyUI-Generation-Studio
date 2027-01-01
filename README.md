# Generation Studio

A desktop workspace for making images, video and sound locally with [ComfyUI](https://www.comfy.org/download). Switch between text, image editing, keyframes and reference media without rewiring a graph. The interface runs in its own app window and connects to your local ComfyUI server.

![Studio with image controls, a landscape prompt idea and the Library tab](docs/studio.png)

## Install

Choose your operating system under [Releases](https://github.com/HarveyAll123/ComfyUI-Generation-Studio/releases). Each installer includes Studio and its workflows. Each computer also needs a local ComfyUI build and compatible model files.

To install from source, use **Code → Download ZIP** or clone the project. Extract the ZIP before running setup. Keep `local_generation_studio` beside the platform folders.

| System | Start setup |
| --- | --- |
| **Windows 10/11 x64 or Windows 11 Arm64** | Open `windows/SetupStudio.exe`. The wizard checks .NET and WebView2, locates ComfyUI, and adds Desktop and Start menu shortcuts. |
| **macOS 13+ on Apple silicon** | Open `mac/Install Generation Studio.command`. The app can share MLX and GGUF chat models with LM Studio and Bionic. Optional local MLX workers support FastMetal video and MiniMax H3 images. See the [Mac guide](mac/Read%20me%20first.md). |
| **Desktop Linux** | From the extracted directory run `bash linux/install.sh`. The wizard checks GTK 3, WebKitGTK 4.1 and PyGObject. See the [Linux guide](linux/README.md) for distro packages. |

1. Install and open a local ComfyUI build once. For automatic launch with Comfy Desktop, right-click the local build under **Builds** and enable **Auto start**.
2. Select the data folder containing `models` and `custom_nodes`. For a portable installation, select the launcher that normally starts ComfyUI. Default ports are 8000 and 8188.
3. Save your work, let existing jobs finish and restart the ComfyUI build once to load the Studio extension.
4. Open **Generation Studio → Models → Scan models**. Missing files and nodes appear under each model. Use a matching template in ComfyUI to install weights.

The package includes locally built, unsigned Windows executables and the source for each platform. The Mac installer builds and signs the application on your computer. Review the code before installing. Setup provides guidance and official download links for missing components. It leaves system drivers and your model collection in place.

## Workspaces

| Open | What you can do |
| --- | --- |
| [Audio](docs/audio.md) | Generate local effects and ambience, play an output on demand and reuse its prompt. |
| [Chat](docs/assistant.md) | Ask for drafts or generate media directly. Reuse saved references, hover over tags to preview them and send longer sequences to Director. |
| [Director](docs/director.md) | Review shots, pin references, continue longer scenes, edit a timeline and export MP4. |
| [Phone](docs/remote.md) | Pair the [Android](mobile/android/README.md) or [iOS](mobile/ios/README.md) app or a mobile browser. Create and download on a trusted network. Enable Chat, Director and the PC Library per device. Previews start covered. |

Wait for the queue to finish before an update. Close Studio and ComfyUI, install the matching package and reopen both. Weights, llama.cpp and VPN software are separate. See the [beta verification notes](docs/director.md#verification).

## Create

- Choose **Image** or **Video**, select a model and choose a supported mode. Studio disables unavailable modes and updates its list when you add compatible files.
- Leave **Aspect ratio**, **Resolution** and **Duration** on **Auto** to follow the prompt first. Try “Reframe this portrait to 16:9 at maximum resolution” or “Make a 12-second clip.” An explicit setting overrides Auto. Studio uses the available presets for each model. Audio has duration only.
- In **Image → Edit image**, set **Aspect ratio** and **Resolution** below the prompt. Use **Match source** to keep the original framing or **Resolution → Custom** to enter width and height. Check the [output size and crop notice](local_generation_studio/README.md#edit-image-size) before generating.
- In **Edit image** or **Omni**, describe what you want. Studio sends all active attachments. Type `@` to pick a file, refer to “the second image,” or use **Name references** to group files under a description like “both photos of the boy.” See [reference examples](local_generation_studio/README.md#using-references).
- Click **Full screen** at the far right of the header or press **F11**. Use the same control to restore your window.
- Paste media with **Ctrl+V** or **⌘V**. Select an attachment to copy or cut it between Studio drafts. [See media shortcuts](docs/assistant.md#media-shortcuts).
- Choose **Outputs** for 1–8 variations. Add more prompts while earlier jobs run. Open the list beside **Generate** to monitor, pause, cancel or resume work.
- Switch **Video sound** off for a silent export on supported workflows. Reference audio has separate controls.
- Use **Show library** or **Hide library** under the viewer independently of **Show result** or **Hide result**. Choose **Library** and **Expand** to search, filter by media type or sort by date and filename. The strip and grid share **All**, **Images**, **Videos** and **Audio**. Open a file and choose **Send to Chat** to attach it to a new or existing conversation. The eye icon opens hidden conversations. You can edit the message before sending.
- Click **Open folder** beside **Expand** to find your creations in File Explorer, Finder or your Linux file manager. Right-click **Library** to open the folder or copy its path.
- Select an image or video in **Library** to see its saved prompt. **Copy prompt** keeps the reference tags. **Reuse** fills an editable draft with the original settings and available references. In the editor, green tags match attached files and red, underlined tags indicate missing references. Review the draft and click **Generate** when ready.
- Leave Studio running for desktop alerts. A short beep announces a Chat reply when the app is minimized or fully covered. A rising sound signals a finished image, video or audio job, including jobs started in Chat. A falling double beep and a red **×** signal failure. Canceled jobs stay quiet. Turn off **Notification sounds** in the generation queue to mute Studio alerts.
- Chat previews finished images and videos in the notification when Privacy is off. Private results, audio and unavailable previews get a checkmark. A private result stays covered when you click the alert.
- Use **Privacy** in the header or press **Alt+Shift+H** to cover media, close the Library and replace attachment previews with filenames. The selected result’s prompt, **Use seed**, **Download**, **Copy prompt** and **Reuse** stay available when their data is saved. Only **Show result** reveals the preview. Successful private jobs show a checkmark and keep the result covered when clicked.
- Studio saves media to the ComfyUI output directory under `H3_Studio`. Privacy controls what appears in Studio. Prompts and filenames remain visible. A local profile keeps queue details including prepared prompts, input paths, seeds and recent result metadata. See the [user guide](local_generation_studio/README.md).

## Compatibility

Studio uses the device selected by ComfyUI. See the [ComfyUI hardware requirements](https://docs.comfy.org/installation/system_requirements) for CUDA, ROCm, Intel XPU, Apple Metal and CPU support. An Arm64 app on a Snapdragon laptop still needs a working local ComfyUI backend. This release provides no Qualcomm NPU or Adreno acceleration.

Profiles include MiniMax H3, LTX-2.5, HyperFlow H3 Flash, Pika H3 Flex, Ming Image 0.2 Design, Qwen Image 2.1, selected FLUX, Wan 2.2 and Z-Image variants, and compatible self-contained SD 1.x and SDXL checkpoints. Support depends on the files, node versions and hardware. New architectures require matching workflows. Model weights are distributed separately under their own terms.

A single GPU handles one render at a time. Studio waits when the engine is busy or memory falls below its thresholds. A failed render pauses waiting jobs. Keep Studio open to dispatch the next job. Prepared work reopens paused. See [optional two-GPU setup](docs/parallel.md) for the conditions under which two jobs can overlap. These estimates cannot guarantee hardware stability.

## Development

Run `python tools/version_web.py` after editing a stylesheet or JavaScript module. It refreshes local asset URLs so a desktop update loads its matching interface. Check them with `python tools/version_web.py --check`.

- [Windows host](source/host/README.md) and [setup wizard](source/setup/README.md) use PowerShell and the .NET Framework compiler. The Windows distributions include Microsoft's WebView2 SDK binaries, [license](windows/x64/LICENSE.txt) and [notices](windows/x64/NOTICE.txt).
- The Mac source is [main.swift](mac/main.swift). The Linux app uses [studio.py](linux/studio.py). Both load the same [Studio UI](local_generation_studio/web).
- Run `node --test tests/*.test.mjs` from the project root with a recent Node.js version. The Linux tests and Windows setup tests use temporary fixtures.
- Tested on Windows x64 with a local ComfyUI build, with small CPU export jobs, and in an isolated Ubuntu GTK session using simulated ComfyUI responses. The macOS build and local LM Studio vision chat have also been tested on Apple M5. Physical dual-GPU rendering and Windows Arm64 still need on-device validation.
