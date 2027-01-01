# Generation Studio for Apple silicon

The Mac installer builds a local macOS app with its own Dock icon. It uses the Mac’s built-in WebKit for the interface. ComfyUI runs locally in the background. You can close Studio without stopping the ComfyUI build or its queue.

## Install once

1. Use an Apple silicon Mac running macOS 13 or newer. Extract the entire ZIP. Keep the **mac** and **local_generation_studio** folders together.
2. In **mac**, open **Install Generation Studio.command**. If Finder does not offer to launch the file, open Terminal, type `/bin/bash` followed by a space, drag the command file into Terminal, and press Return.
3. If prompted for [Apple’s Command Line Tools](https://developer.apple.com/documentation/xcode/installing-the-command-line-tools), choose **Install Tools**. Accept Apple's installer, wait for it to finish and choose **Check Again**. Studio builds from the bundled Swift source and signs the app locally.
4. The app opens after installation. If Comfy Desktop is missing, choose **Download Comfy** and install the [official Mac app](https://www.comfy.org/download) in Applications. Open it once, create a local Apple silicon build and wait for installation. In **Builds**, right-click that build and enable **Auto start**. Return to Studio and click **Check Again**.
5. For the first connection, click **Choose Folder**. In Comfy Desktop use **Builds → Show in Finder** to locate the active build. Select its folder containing `custom_nodes`, or select `custom_nodes` directly. Older ComfyUI installations may keep that folder in `~/Documents/ComfyUI`. A replacement extension requires confirmation and is backed up first.
6. Save any open ComfyUI work and wait for the queue to clear. Restart the local build in Comfy Desktop once so it loads Studio. Studio checks the connection automatically.

## Open and use

Open **Generation Studio** from your Desktop or `~/Applications`. To keep it in the Dock, right-click its icon and choose **Options → Keep in Dock**. Studio opens Comfy Desktop when needed. A manually managed build must be started separately. Studio checks local ports 8000 and 8188.

The archive includes the interface and workflow recipes. Model weights must already be installed on the Mac or added separately. Select compatible models and scan the library. Apple silicon uses MPS and unified memory. Models optimized for CUDA, including some low-precision formats, may be unavailable or exceed memory limits on the Mac. Start with a small image and check GPU support in the [ComfyUI system requirements](https://docs.comfy.org/installation/system_requirements).

## Local models on Apple silicon

For chat with GGUF or MLX models in LM Studio and Bionic, see [Chat on Apple silicon](../docs/assistant.md#chat-on-apple-silicon). Select **Models → Language models** to scan your existing folders.

Optional MLX workers use their own Python 3.12 environments in `~/Library/Application Support/Generation Studio/Local Engines`. Studio and ComfyUI both read the same weights in `~/ComfyUI-Shared/models`. The installers require Git, Python 3 and [uv](https://docs.astral.sh/uv/). Check the model licenses first. Run only the commands for the engines you want, from the repository root.

```sh
python3 mac/engines/setup.py fastmetal --with-weights
python3 mac/engines/setup.py h3image --with-weights
```

Setup downloads dependencies and verifies the listed checkpoint hashes. Omit `--with-weights` for a runtime-only install. The worker reads the exact paths in [weights.json](engines/weights.json). Use **Scan models** to refresh Studio after installing. If a worker is missing, check that the updated extension is in the active build’s custom nodes folder and restart that build once. Generation itself runs offline.

- [FastMetal 5B QAD](https://huggingface.co/FastVideo/FastMetal-5B-QAD) uses about 16.7 GB of files including its text encoder. In Video, choose text mode, 16∶9 and 5 seconds for 121 frames at 24 fps. The full-size worker generates 1280 × 736 and removes eight rows at each edge to export 1280 × 720. The published 121-frame preset is the longest single shot. Clips are silent. For a 15-second edit, choose **15 s · 5 shots**. The five three-second shots use separate noise seeds and hard cuts. Objects can change appearance between shots. Enter one description for all five shots, or write five descriptions with `---` on a separate line between them. The exporter keeps 72 generated frames per shot at 24 fps. In ComfyUI use **sequence_15s** on the FastMetal node. This switch overrides the single-shot seconds field.
- [MiniMax H3 Image](https://huggingface.co/Comfy-Org/MiniMax-H3-Image) uses about 49.3 GB of files. The [MLX worker](https://github.com/Anionex/h3-image-mlx) streams the quantized model from disk. Choose Image, square and 2K for 2048 × 2048, or use Edit with reference images. **Reference detail → Quick** reduces large inputs to a 1024-pixel short edge in memory, keeping the original files intact. Choose **Full input** to pass the original references to the model. Quick uses an automatic output budget of up to 1.5K unless you specify a size in the prompt or select a resolution. Extra references and larger sizes can increase memory use and generation time.

### Choosing an edit mode

For a full-frame 2K edit, set **Resolution → 2K** and **Aspect ratio → 1:1**. **Quick** and **Full input** both render the entire requested canvas. Quick reduces the input resolution before sampling. Full input keeps more source detail available to the model and can take longer. Both use the original six-step schedule. The M5 worker on Macs with at least 24 GB streams weights from disk. Small single-reference edits share an MLX context across stages. Larger references keep the stages isolated.

For a change to just one part of a photo, choose **Reference detail → Edit one area** and one of the nine positions. Attach one image with both sides at least 1024 pixels. H3 works on a 1024 × 1024 crop at the original scale. Studio blends its inner edges over 64 pixels and preserves the image size. Center the subject away from the crop boundary. ComfyUI must have its standard crop, mask and compositing nodes available.

In ComfyUI, look under **Generation Studio → Apple Silicon**. Connect the output to **Save Video** or **Save Image**. To edit an image, connect **Load Image** to the first reference input of the H3 node. Run one job at a time on memory-constrained Macs.

## Troubleshooting

- For missing packages or a failed build, open the build’s logs, use its update or repair options, wait for startup and choose **Retry**. See [Builds in Comfy Desktop](https://docs.comfy.org/installation/desktop/usage/instance-management).
- For a different ComfyUI build or an updated Studio package, choose **Generation Studio → Choose ComfyUI Folder…** and select the active build again. Saved backups are in `~/Library/Application Support/Generation Studio/Backups`.
- Missing download or model folders can usually be resolved by checking the build’s shared model and output paths. **Show Models** opens the selected data folder’s `models` subfolder.
