# Director

Start a local project with **Director → + New**. Give it a name, a brief and any recurring character, lighting, location, wardrobe or voice details. Studio saves drafts to the current app profile and server address. Prompts, settings, names and local input paths remain visible in Privacy mode. Previews stay covered until you choose Show.

## From an idea to a film

1. Start with **+ video**, **+ image** or **+ audio**. You can also ask **Chat** to plan a storyboard, choose **Review scenes**, then say “Send this storyboard to Director”. To create drafts in the project directly, say “Create a storyboard in Director about a train journey”. Shots wait for your approval before rendering.
2. To work with a specific resolution, ratio, seed, guide frame or attachment, configure Image, Video or Audio first. Choose **Use current editor** in Director to copy the draft into the selected shot. This uploads pending references to the local ComfyUI input folder. Save a version before making large changes. **Apply to editor** returns the shot to the full editor. For long shots the editor supports one model-length clip at a time.
3. Pin a reference set from a shot, then choose **Use pinned references** on a compatible shot. Each shot has its own continuity switch, camera direction, dialogue and sound notes. Those fields guide the generation prompt. For a separate soundtrack, add an audio track.
4. Select the shots to generate. **Review shot**, **Generate selected** and **Generate project** all lead to a job count and review screen. Choose **Approve & queue** to submit from this screen. A direct generation request from Chat starts only its new sequence. One job runs at a time for Director. The editor queue shows available memory, waiting reasons and cancellation controls.
5. **Add from recent Library** adds a previous local creation with a saved recipe directly to the timeline. Leave finished shots unchecked when generating more. **Generate project** requests a fresh render of every shot.
6. Reorder with the up and down buttons. For video, choose a cut or start from the previous visual shot. If a 15-second workflow supports 5-second clips, a 20-second shot uses 15 + 5. Studio extracts the last usable frame at the cut and saves it as a PNG in the input folder. The next clip uses that frame. Studio adjusts clip lengths to fit the requested duration. For instance, a 16-second Pika H3 request uses 11 + 5 seconds. A first-frame link cannot guarantee seamless motion or character identity. For Chat sequences, Studio can use a timeline guide or add a previous frame to an available Omni reference slot. If all slots are full, it keeps your references and uses cuts.
7. Retry an individual clip to keep earlier clips. If a linked frame changes, check dependent shots before exporting. Choose **Pause after clip** to stop further submissions. After a restart, inspect the Queue and resume waiting work, then resume the plan in Director. Studio waits for confirmation of uncertain jobs to avoid duplicates. If a job is missing, check Library before canceling the plan or resubmitting.
8. Adjust the start and end trims, still hold, volume, transition and audio offsets. **Build preview** and **Export MP4** save separate H.264 files. The preview uses a smaller canvas. Final output is 24 fps at 1920 × 1080, 1080 × 1920 or 1080 × 1080 with padding to preserve framing. Audio uses AAC when present. A dissolve overlaps adjacent clips, and audio ends with the picture. Both exports use CPU encoding. Exports are limited to 120 clips and 10 minutes per section. They require PyAV with libx264 and AAC, Pillow and NumPy.

## Moving projects

**Save project JSON** writes a metadata file to the output folder and requests a download. The file includes prompt text, filenames and settings. **Import draft JSON** creates a separate draft project with the shot order, prompts, common settings and timing. It does not restore job state, original files, prior versions, chat profiles or machine-specific configuration. Choose installed models, recheck resolution and relink references with the editor on the new computer. Keep original media files separately.

## Verification

| Target | Status in this beta |
| --- | --- |
| Windows x64 | Installer, offline desktop shell tests and mocked editor, chat, queue and continuation checks passed. No full model inference or GPU stress test. |
| Windows Arm64 including Snapdragon | Packaging and installer file checks passed. Native execution and accelerator support untested. |
| macOS on Apple silicon | Installer archive checked. Native build and runtime untested. Intel Mac installer unavailable. |
| Desktop Linux | Script and payload checks passed. Host logic tested on Windows with a platform shim. Native Linux setup and rendering untested. |
| Android and iPhone | Responsive browser and protocol fixtures passed. Real devices, certificate handling, VPN routing and notifications untested. |
| CPU, NVIDIA, AMD, Intel, Apple and Qualcomm accelerators | Capability depends on the installed backend and model. These checks do not verify individual chips. No dedicated NPU backend is bundled. |

Checks include an isolated, silent CPU timeline fixture and frame extraction. Model outputs, real audio playback and multi-track exports need separate hands-on testing. For troubleshooting, use the guides for [Chat](assistant.md), [Audio](audio.md) and [Phone](remote.md).
