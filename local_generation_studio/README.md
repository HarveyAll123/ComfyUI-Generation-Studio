# Generation Studio

Open **Generation Studio** from your Windows Start menu, your Mac’s Applications folder, or your Linux applications menu. The app connects to ComfyUI locally and starts a configured launcher when needed. You can also open Studio from its ComfyUI sidebar icon.

## Start a generation

1. Choose **Image** or **Video** and select the model.
2. Choose a mode. Drag in any pictures or clips you want to use. Click a file tag to insert its name in your prompt.
3. Write the prompt, choose a size and select **Outputs** for one to eight variations. Click **Generate**, press Ctrl+Enter on Windows or Linux, or use Command+Return on a Mac.

## Library and history

**History** shows your previous results below the preview. **Hide** gives that space to the preview. **Show** brings the strip back. Studio remembers your choice. Enable reduced motion in your operating system for instant transitions. **Library** opens a larger grid with image and video filters, model and filename search and a refresh button. Choose a creation for a full preview. **Animate** uses an image as the first frame. **Edit** uses it as the edit source.

The local extension reads up to 250 recent image and video filenames from the active ComfyUI output folder’s `H3_Studio` subfolder. When the extension has not loaded yet, Studio uses this app’s local history and the recent ComfyUI job list. The grid only shows saved Studio files. Seeds are available for results recorded by this profile. Closing or hiding the library keeps the files on disk.

## Queue and memory

- Keep editing while a job runs. **Queue** adds the next request with its own prompt, settings and inputs. A random seed is chosen per output. A fixed seed increments once per additional output within each request.
- The list icon beside **Generate** opens the queue. It holds up to 32 outputs including active jobs. **Pause queue** lets active jobs finish. **Cancel** targets an active job and **Remove** skips one waiting item.
- Studio checks the ComfyUI queue and available memory before dispatch. If memory is low, it waits and checks again. **Release idle models** asks an idle ComfyUI build to unload its cached weights and results. It leaves saved files untouched. After a failure, check the message and choose **Resume queue** when ready.
- A single server normally processes one prompt at a time. An optional second worker can run eligible jobs on a separate GPU. The estimates cannot guarantee that a particular render will fit or that a machine is stable under load.
- Keep Studio open while work is waiting. Jobs already sent to ComfyUI can continue after you close the window. Prepared jobs, including their prompts and uploaded input paths, are stored in this app profile on the current server port and reopen paused. Unsaved draft text and unfinished uploads are lost on reload. Check ComfyUI before retrying if a connection dropped during submission.

## Model controls

- **MiniMax H3 Image** uses six steps. **Edit image** accepts up to 16 pictures including the source. **Qwen Image 2.1** uses 40 steps and accepts up to 10 pictures including the source. In both cases the source comes first.
- **MiniMax H3 video** has 16, 25 and 50 step options. **Pika H3 Flex** uses six steps. In **Frames**, add the first frame, last frame or both. The connected pictures are center-cropped to the selected ratio.
- **Omni** accepts 12 files combined. Use up to 9 pictures, 3 video clips and 3 separate audio clips. Include at least one picture or video. Use 24 fps video. Each video or audio clip must be 2–15 seconds long, up to 15 seconds combined for each media type. Embedded audio stays with the video and can be selected with **Use audio**. Check tags when removing or reordering references. Each upload must fit the local server's upload limit, often 100 MB.
- **MiniMax H3 timeline guides** work with both Frames and Omni. Use the slider, a shortcut or an exact frame number to place each picture. The first frame is 0. The duration settings snap to the H3 frame grid. A 15-second request gives 362 frames at 24 fps. Guide pictures are separate from numbered Omni references.
- For a new variation, leave **New seed each time** checked. **Use seed** copies the selected result's seed only. Matching other settings and inputs is necessary to reproduce a shot.

Long clips, multiple references, 4K images and maximum reference detail use more memory. The controls reflect model capabilities. They do not guarantee a particular GPU can handle all combinations. Start with a single short generation.

## Sound, models and setup

- **Video sound** controls the exported soundtrack. It starts on for supported models. Switching it off skips audio decoding and produces a silent file. H3 still samples jointly, so memory use and speed can be similar. **Use audio** on a reference clip separately controls conditioning.
- **Models** shows the device ComfyUI selected, versions, files, available modes, missing components and format warnings. A ready model has a matching workflow and its expected files and node classes. A real generation still depends on memory, model data and backend support.
- **Model folder** opens your local models folder. Use a matching ComfyUI template to install a model. Keep the original filenames and put the diffusion model, text encoder, VAE and any adapters in the template’s indicated subfolders. Shared libraries can be outside the build folder.
- Click **Scan models** to recheck. Studio also checks folders on startup and periodically while active. Returning to the app triggers another check. Model changes keep the active prompt when that mode remains available.
- The app includes profiles for MiniMax H3 video and image, Pika H3 Flex, Qwen Image 2.1 and Turbo, selected Z-Image, FLUX.1, FLUX.2 Klein and Wan 2.2 variants. It also checks compatible self-contained SD 1.x and SDXL safetensors in checkpoints. New architectures and renamed weights may need a new profile. Unrecognized files stay on disk.
- **Repair** on Windows and Linux reopens setup for paths, the extension and shortcuts. Use the matching Comfy Desktop build's repair options to restore Python packages. On Mac use the app menu to reconnect a build. See [ComfyUI setup](https://docs.comfy.org/installation/system_requirements) and [Builds](https://docs.comfy.org/installation/desktop/usage/instance-management).

## How it runs

The extension belongs in custom_nodes/local_generation_studio. It registers a read-only local diagnostic route for installed package versions, backend features and safetensors header checks. It uses existing ComfyUI nodes to render. Save open workflows and restart the ComfyUI build after first installing or updating the extension. If local diagnostics are unavailable, Studio uses the standard model and node lists. Some file and package checks require the diagnostic route.

The installation includes the Studio interface, illustrations and generation workflows. Obtain model weights separately and follow their licensing terms. You can inspect the model lists and supported modes in web/catalog.mjs and web/extra.mjs. Output goes to the active ComfyUI build's output directory under H3_Studio. Studio history is local to the current app profile and server port.
