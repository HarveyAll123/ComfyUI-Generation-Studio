# Generation Studio for Apple silicon

The Mac installer builds a local macOS app with its own Dock icon. It uses the Mac’s built-in WebKit for the interface. ComfyUI runs locally in the background. You can close Studio without stopping the ComfyUI build or its queue.

## Install once

1. Use an Apple silicon Mac running macOS 13 or newer. Extract the entire ZIP. Keep the **mac** and **local_generation_studio** folders together.
2. In **mac**, open **Install Generation Studio.command**. If Finder does not offer to launch the file, open Terminal, type `/bin/bash` followed by a space, drag the command file into Terminal, and press Return.
3. If prompted for [Apple’s Command Line Tools](https://developer.apple.com/documentation/xcode/installing-the-command-line-tools), choose **Install Tools**. Accept Apple's installer, wait for it to finish and choose **Check Again**. Studio builds from the bundled Swift source and signs the app locally. The build is unverified on macOS.
4. The app opens after installation. If Comfy Desktop is missing, choose **Download Comfy** and install the [official Mac app](https://www.comfy.org/download) in Applications. Open it once, create a local Apple silicon build and wait for installation. In **Builds**, right-click that build and enable **Auto start**. Return to Studio and click **Check Again**.
5. For the first connection, click **Choose Folder**. In Comfy Desktop use **Builds → Show in Finder** to locate the active build. Select its folder containing `custom_nodes`, or select `custom_nodes` directly. Older ComfyUI installations may keep that folder in `~/Documents/ComfyUI`. A replacement extension requires confirmation and is backed up first.
6. Save any open ComfyUI work and wait for the queue to clear. Restart the local build in Comfy Desktop once so it loads Studio. Studio checks the connection automatically.

## Open and use

Open **Generation Studio** from your Desktop or `~/Applications`. To keep it in the Dock, right-click its icon and choose **Options → Keep in Dock**. Studio opens Comfy Desktop when needed. A manually managed build must be started separately. Studio checks local ports 8000 and 8188.

The archive includes the interface and workflow recipes. Model weights must already be installed on the Mac or added separately. Select compatible models and scan the library. Apple silicon uses MPS and unified memory. Models optimized for CUDA, including some low-precision formats, may be unavailable or exceed memory limits on the Mac. Start with a small image and check GPU support in the [ComfyUI system requirements](https://docs.comfy.org/installation/system_requirements).

## Troubleshooting

- For missing packages or a failed build, open the build’s logs, use its update or repair options, wait for startup and choose **Retry**. See [Builds in Comfy Desktop](https://docs.comfy.org/installation/desktop/usage/instance-management).
- For a different ComfyUI build or an updated Studio package, choose **Generation Studio → Choose ComfyUI Folder…** and select the active build again. Saved backups are in `~/Library/Application Support/Generation Studio/Backups`.
- Missing download or model folders can usually be resolved by checking the build’s shared model and output paths. **Show Models** opens the selected data folder’s `models` subfolder.
