# Generation Studio

Open **Generation Studio** from your Windows Start menu, your Mac’s Applications folder, or your Linux applications menu. The app connects to ComfyUI locally and starts a configured launcher when needed. You can also open Studio from its ComfyUI sidebar icon.

## New workspaces

**Audio** uses local Stable Audio models. Install the matching checkpoint and text encoder using the ComfyUI templates. Select Rescan, choose duration and format, then Generate audio. Finished clips stay paused.

Choose **⋯ → Hide** beside a conversation to move it to **Conversations → ⋯ → Hidden conversations**. Choose **Restore** to bring it back. The same local profile can read hidden chats.

**Chat** uses a local llama.cpp server executable and compatible GGUF weights in one file or a complete numbered set. Open Models → Language models and scan the folders you use. Select a model, adapter and profile. Direct requests like “generate a video” start a render. Name a model and duration to use them in your draft. Director splits longer requests into supported lengths and renders each part in order. Say “draft only” to review it first, then “generate it now” to run that prompt. Ask for help, a plan or a refinement to keep the discussion in Chat. Check the hint under the message before sending. In a Ready card, choose Show to reveal a private image or video in Chat and Hide to cover it again. Audio has a player in either mode. Open result goes to the editor. Chat can also send a storyboard to Director or guide Phone pairing. Use Attach or paste files in Chat. After a successful exchange, Clear leaves copies in Saved files. Use a tag again, replace its file or delete a saved version there. Hover over image and video tags for previews when Privacy is off. Chat automatically analyzes attachments on Send. A vision model with a compatible projector inspects images and sampled video frames. Audio analysis uses native audio, local speech and sound tools, or levels depending on the installation. Audio tools and GGUF models are installed separately.

**Director** lets you save a project, order shots and reuse the current editor or a recent Library item. Review selected shots or the whole project before approving the queue. Choose Continue to start a shot from a previous frame when supported. Use Build preview to check a cut or dissolve. Export MP4 creates a new file in H3_Studio.

**Phone** offers optional private HTTPS access for Android and iPhone through a browser or the Studio Remote companion. Phone Privacy starts on. Open My jobs to review results and Device to forget the computer. Choose the local network or your private VPN, check the certificate fingerprint, and compare pairing numbers on both devices before approving. Keep Studio open. Turn the remote off when you are done.

## Move media between drafts

Select a filename or media card, then press **Ctrl+C** to copy or **Ctrl+X** to cut an attachment. Paste with **Ctrl+V**. On macOS use **⌘**. Cut removes only the draft attachment. Outputs are copy-only. Copy works within the same Studio window. Use Download for another app. Studio also accepts pasted screenshots or supported files when the system makes them available.

## Start a generation

1. Choose **Image** or **Video** and select the model.
2. Choose a mode. Drag in any pictures or clips you want to use. In Omni and supported image edits, type @ to pick a file or just describe what you want.
3. Write the prompt, choose a size and select **Outputs** for one to eight variations. Click **Generate**, press Ctrl+Enter on Windows or Linux, or use Command+Return on a Mac.

## Using references

Studio sends every active attachment to your local model. In **Edit image**, the first image is the source. In **Omni**, MiniMax H3 and Pika H3 Flex can use pictures, video and audio together. HyperFlow accepts images only. Try any of these approaches.

| Prompt | What happens |
| --- | --- |
| Keep the subject in @Image-1 and use the movement from @Video-2. | **Tagged** shows the files you named. Studio translates each tag into the model’s own format. |
| Keep the face from the first photo and the lighting from the second image. | **Auto matched** highlights the files by position. “The last one” also works when all references have the same media type. |
| Follow the scenery image I attached. Use the two attached photos of the boy. | Studio can match “scenery” to one file and “boy” to a pair by name. It shows the matched tags above the prompt. |
| Follow the attached references and make the scene feel like late afternoon. | **Auto** shows the number of files included. The model decides how to interpret them. |

**Name references** is optional. For example, give two photos the name “boy” and the background photo the name “scenery”. Blank names use words from the original filename. The labels stay in the current draft and the files keep their original names.

When the requested count covers the entire group, Studio can use the group even with generic filenames. For example, “both attached photos” identifies two images when you attached exactly two images and a video. If a description is ambiguous, Studio passes it to the model with all attachments. Studio matches text locally and leaves visual interpretation to the generation model. Use @ for a precise choice.

Type **@** to open the picker. Click a file or use the arrow keys and Enter. Escape dismisses it. Paste variants such as @image1, @Image_1, @VIDEO-2 and @audio1. Each needs the @ sign. When previews are hidden, the picker uses icons and filenames.

A tag identifies the file. It leaves conditioning strength unchanged. When you change the order, tags follow the files and descriptions like “the first photo” follow the new order. Replace or delete any missing tag before generating.

## Automatic framing and duration

**Auto** reads the prompt first. Try “9:16” or “a vertical clip for eight seconds.” Without those cues it uses the first visual reference for framing and the longest active clip for duration. Without references it starts at 1:1 for images or 16:9 and five seconds for video. Model limits, frame counts and timeline guides can change the actual duration. Check the dimensions and playback time below the menus. Pick a manual value to lock either setting.

## Edit image size

In **Image → Edit image**, attach your source first. The controls below the prompt show the output size before you generate.

- **Auto** follows framing instructions like “vertical” or “4:5” and can read a pixel size like “1536 × 1024” within the model’s size range. Without a size instruction, Studio uses the model’s usual source sizing.
- Choose **Match source** to keep the first picture’s proportions, or choose a fixed aspect ratio. You can still set **Resolution** separately. A 1K preset uses about as many pixels as a 1024 × 1024 square, distributed across the chosen shape.
- **Resolution → Custom** sets width and height together and overrides prompt sizing. Studio rounds each dimension to the nearest 32 pixels. Select a different ratio to leave Custom and return resolution to Auto.

MiniMax H3 and FLUX.2 Klein can use the full reference with a different output shape. Qwen Image 2.1 and Stable Diffusion use the first image to set the canvas. Studio warns when it needs to center-crop that image for the edit. The original file and the framing of other references stay intact.

Studio disables unsupported controls and explains the limitation below the menus. For example, without a compatible **ImageScale** node, Qwen can still use its built-in resolution presets with **Match source**. After updating ComfyUI or adding a model, use **Models → Scan models** to refresh these controls.

## Window controls

The button at the far right of the toolbar switches between full screen and your previous window. **F11** also switches views. On keyboards with media keys, use **Fn+F11**.

## Protect your previews

Studio shows results by default. Use **Hide result** before generating to cover just the viewer. The Library stays in its current state. A new hidden result appears as a covered tile if the Library is already open. A finished job shows a checkmark. Clicking its notice brings Studio forward and leaves the cover in place. Click **Show result** to view the output. When results are visible, notices include a thumbnail if the preview loads.

Click **Privacy** in the header or press **Alt+Shift+H** to cover results, collapse the Library and hide attachment previews. The shield works inside the Library and expanded preview. You can still see filenames and use references. **Show result** reveals one result while Privacy stays on. The next output is covered again. Click **Show library** to view saved files independently. Press Escape in the main viewer to cover both again.

When you turn off Privacy, choose **Show result**, **Show previews** or **Show library** under the viewer to bring each view back. The **Hide previews** control works across Edit image, Frames, Omni and timeline guides. These preferences are saved in the current Studio profile for this ComfyUI address. Privacy affects Studio’s display. Prompt text, filenames, files on disk, ComfyUI and other apps remain accessible.

A background Chat reply, a successful generation and a failure each have a different alert sound. A red **×** indicates a failed generation or Chat request. A Chat job uses the same completion alert as an editor job. Desktop completion popups work while Studio is minimized. Click a popup to return to the result. Hidden results stay covered until you click **Show result**. A slow or unavailable preview falls back to a checkmark. Keep Studio running to receive popups.

## Library

Choose **Open folder** in the Library strip or expanded window to open File Explorer on Windows, Finder on macOS or the Linux file manager. Right-click **Library** or press **Shift+F10** on the tab to open the folder or copy its path. The embedded ComfyUI view offers the path for manual opening.

The file manager can show filenames and thumbnails outside Studio. Studio asks before opening it when Privacy is on or the Library or result is hidden. This leaves your Studio privacy settings intact.

Select **Library** below the result and click **Show library** if the strip is closed. Click **Expand** or select **Library** again to search by model or filename. Choose **All**, **Images** or **Videos**. Sort newest or oldest first, or use filename order A–Z or Z–A. The grid and strip share filters, sorting and pages of 48 items. **Reset** clears the filters and restores newest first. **Hide library** collapses the strip. **Show library** brings it back without revealing the main result. Studio respects the reduced motion setting on your computer.

The Library reads saved images and videos from the active ComfyUI output folder’s `H3_Studio` subfolder. When the extension is unavailable, Studio uses recent local results and ComfyUI jobs. Seeds are available for results recorded by this profile. Select a saved image and choose **Animate** to use it as the first frame or **Edit** to make it the source image.

### Copy a prompt or reuse a draft

Select a Library image or video. Its prompt appears below the result. In **Privacy** mode, you can read the saved prompt, use its seed, download the file, copy the prompt or reuse the draft with the preview still covered. Only **Show result** reveals the image or video. Outside Privacy mode, **Hide result** hides both the preview and the prompt panel.

- **Copy prompt** copies the text, including tags such as `@Image-1`, `@Video-2` and `@Audio-1`. It leaves your editor and attachments alone.
- **Reuse** switches to the original model and mode, restores the prompt, settings and available inputs, and sets **Outputs** to one. You can edit the draft or click **Undo** to bring back the previous draft. Only **Generate** or **Queue** submits it. If the model is missing, restore it under **Models** or copy the prompt to another model.
- In the prompt editor, green tags match attached files. Red, underlined tags mean a reference is missing. Attach the right type of file or click **Replace** on its missing slot. Remove any unused missing files and their tags before generating. Other reference numbers stay in place when a file is unavailable.
- New drafts keep the original **New seed each time** choice. To repeat a particular seed, choose **Use seed** after **Reuse**.

Studio saves the original prompt, settings and input filenames in the local app profile. References point to files in ComfyUI’s `input/H3_Studio` folder. Moving media alone to another computer leaves those drafts and inputs behind. Privacy keeps saved prompts, the prompt editor and filenames readable.

For older results, Studio can sometimes recover the prompt and rendered settings from ComfyUI history or metadata in a supported PNG or video. **Recovered prompt** may show standardized tags and the actual output size instead of the original Auto choices. If both sources are unavailable, Studio says so.

## Queue and memory

- Keep editing while a job runs. **Queue** adds the next request with its own prompt, settings and inputs. A random seed is chosen per output. A fixed seed increments once per additional output within each request.
- The list icon beside **Generate** opens the queue. It holds up to 32 outputs including active jobs. **Pause queue** lets active jobs finish. **Cancel** targets an active job and **Remove** skips one waiting item.
- Studio checks the ComfyUI queue and available memory before dispatch. If memory is low, it waits and checks again. **Release idle models** asks an idle ComfyUI build to unload its cached weights and results. It leaves saved files untouched. After a failure, check the message and choose **Resume queue** when ready.
- A single server normally processes one prompt at a time. An optional second worker can run eligible jobs on a separate GPU. The estimates cannot guarantee that a particular render will fit or that a machine is stable under load.
- Keep Studio open while work is waiting. Jobs already sent to ComfyUI can continue after you close the window. Prepared jobs, including their prompts and uploaded input paths, are stored in this app profile on the current server port and reopen paused. Unsaved draft text and unfinished uploads are lost on reload. Check ComfyUI before retrying if a connection dropped during submission.

## Model controls

- **MiniMax H3 Image** uses six steps. **Edit image** accepts up to 16 pictures including the source. **Qwen Image 2.1** uses 25 steps, or eight with Turbo, and accepts up to 10 pictures including the source. In both cases the source comes first.
- **MiniMax H3 video** starts at 20 steps with Turbo off. You can also choose 16, 25 or 50 steps. Text and Frames use FL2VA. Omni uses Ref2VA. On a 12 GB GPU, Auto starts at 864 × 480 for widescreen clips. Choose Native for 1344 × 768 at 24 fps. **Pika H3 Flex** uses six steps. In **Frames**, add the first frame, last frame or both. The connected pictures are center-cropped to the selected ratio.
- **LTX-2.5 Distilled NVFP4** uses 8 sampling steps plus 3 refinement steps for text and a single first frame. Add both first and last frames for an 8-step pass with two guides. Native widescreen output is 1344 × 768. A 12 GB GPU starts in Draft at 832 × 448. Start with 5 seconds at 24 fps. Longer shots up to 20 seconds use more memory. Keep both the audio and video VAEs installed even for silent exports. The spatial upscaler belongs under `models/latent_upscale_models`.
- **HyperFlow H3 Flash** uses 6 steps by default. Choose 4 for speed or 8 for detail. Use Text, a first frame with an optional last frame, or Omni with up to 9 still images. The model generates sound, but the ComfyUI workflow only takes images as references. The 5–15 second settings use the nearest supported frame count at or above the request. Longer Chat requests are split in Director.
- **Ming Image 0.2 Design** uses 12 steps for text and editing. Edit accepts a source plus up to 7 reference images. Ming fits the image latents to the source canvas. Use the resolution and aspect ratio controls to change it.
- **MiniMax and Pika Omni** accept 12 files combined. Use up to 9 pictures, 3 video clips and 3 separate audio clips. Include at least one picture or video. Use 24 fps video. Each video or audio clip must be 2–15 seconds long, up to 15 seconds combined for each media type. Embedded audio stays with the video and can be selected with **Use audio**. Check tags when removing or reordering references. Each upload must fit the local server's upload limit, often 100 MB.
- **MiniMax H3 timeline guides** work with both Frames and Omni. Use the slider, a shortcut or an exact frame number to place each picture. The first frame is 0. The duration settings snap to the H3 frame grid. A 15-second request gives 362 frames at 24 fps. Guide pictures are separate from numbered Omni references.
- For a new variation, leave **New seed each time** checked. **Use seed** copies the selected result's seed only. Matching other settings and inputs is necessary to reproduce a shot.

Long clips, multiple references, 4K images and maximum reference detail use more memory. The controls reflect model capabilities. They do not guarantee a particular GPU can handle all combinations. Start with a single short generation.

## Sound, models and setup

- **Video sound** controls the exported soundtrack. It starts on for supported models. Switching it off skips audio decoding and produces a silent file. H3 still samples jointly, so memory use and speed can be similar. **Use audio** on a reference clip separately controls conditioning.
- **Models** shows the device ComfyUI selected, versions, files, available modes, missing components and format warnings. A ready model has a matching workflow and its expected files and node classes. A real generation still depends on memory, model data and backend support.
- **Model folder** opens your local models folder. Use a matching ComfyUI template to install a model. Keep the original filenames and put the diffusion model, text encoder, VAE and any adapters in the template’s indicated subfolders. Shared libraries can be outside the build folder.
- Click **Scan models** to recheck. Studio also checks folders on startup and periodically while active. Returning to the app triggers another check. Model changes keep the active prompt when that mode remains available.
- The app includes profiles for MiniMax H3 video and image, LTX-2.5 Distilled NVFP4, Pika H3 Flex, HyperFlow H3 Flash, Ming Image 0.2 Design, Qwen Image 2.1 and Turbo, selected Z-Image, FLUX.1, FLUX.2 Klein and Wan 2.2 variants. It also checks compatible self-contained SD 1.x and SDXL safetensors in checkpoints. New architectures and renamed weights may need a new profile. Unrecognized files stay on disk.
- **Repair** on Windows and Linux reopens setup for paths, the extension and shortcuts. Use the matching Comfy Desktop build's repair options to restore Python packages. On Mac use the app menu to reconnect a build. See [ComfyUI setup](https://docs.comfy.org/installation/system_requirements) and [Builds](https://docs.comfy.org/installation/desktop/usage/instance-management).

### Installing HyperFlow and Ming on another computer

Download the [HyperFlow ComfyUI INT8 files](https://huggingface.co/VideoRebirthAI/hyperflow-h3-flash) for FL2VA and Ref2VA to diffusion_models. Use the single-file ComfyUI versions. Install the [HyperFlow nodes](https://github.com/Video-Rebirth/ComfyUI-HyperFlow-Flash) and their requirements in your ComfyUI environment. Use the [MiniMax H3 companions](https://huggingface.co/Comfy-Org/MiniMax-H3) for text encoding, video decoding and audio decoding. The publisher uses the FP16 video VAE.

For [Ming Image](https://huggingface.co/Comfy-Org/Ming-Image), use the 0.2 Design diffusion model, the 0.2 Ling Mini 2.0 text encoder and the BF16 Ming image VAE. Keep the original filenames and subfolders. The separate Layer model and prompt enhancer are unnecessary for this profile. Restart ComfyUI after installing nodes, then choose **Models → Scan models**. Weights and third-party nodes are separate downloads.

## How it runs

The extension belongs in custom_nodes/local_generation_studio. It registers a read-only local diagnostic route for installed package versions, backend features and safetensors header checks. It uses existing ComfyUI nodes to render. Save open workflows and restart the ComfyUI build after first installing or updating the extension. If local diagnostics are unavailable, Studio uses the standard model and node lists. Some file and package checks require the diagnostic route.

The installation includes the Studio interface, illustrations and generation workflows. Obtain model weights separately and follow their licensing terms. You can inspect the model lists and supported modes in web/catalog.mjs and web/extra.mjs. Output goes to the active ComfyUI build's output directory under H3_Studio. Studio history is local to the current app profile and server port.
