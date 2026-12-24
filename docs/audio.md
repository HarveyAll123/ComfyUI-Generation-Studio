# Audio in Generation Studio

Open **Audio** in the top navigation. Choose a local model, describe the sound, set the target duration and export format, then select **Generate audio**. The clip joins the same Studio queue as images and videos. Open the list button beside Generate to see progress. A new seed is selected for each run unless you turn that option off.

## Model setup

Studio reads the node and model lists from the connected ComfyUI instance. Install one complete pair of files using ComfyUI's audio workflow templates, then select **Rescan** in Audio. Each file belongs in the indicated folder under ComfyUI’s `models` directory. Subdirectories are supported. Keep the template filenames.

| Model | checkpoints | text_encoders | Studio duration | Steps |
| --- | --- | --- | --- | --- |
| Stable Audio 3 Medium | `stable_audio_3_medium.safetensors` | `t5gemma_b_b_ul2.safetensors` | 1–150 s | 8 |
| Stable Audio 3 Medium Base | `stable_audio_3_medium_base.safetensors` | `t5gemma_b_b_ul2.safetensors` | 1–150 s | 50 |
| Stable Audio Open 1.0 | `stable-audio-open-1.0.safetensors` | `t5-base.safetensors` | 1–47 s | 50 |

The two Medium profiles share one encoder. The Studio graphs use the original prompt directly, with no optional Qwen rewriter. Studio uses the native checkpoint loader, text encoder, latent audio, sampler, VAE audio decoder and audio saver. If a node is missing, update ComfyUI after your queue finishes. The scan checks filenames and node options. Actual execution depends on the installed ComfyUI version, backend, hardware and available memory. Start with a short clip.

These are text-to-audio workflows for sounds such as effects and ambience. Speech synthesis, voice controls and input audio references are outside these profiles. Studio rounds the selectable duration to whole seconds. Encoded duration may differ slightly.

## Listen and reuse

- Select a clip in **Audio library** and press **Play**. Opening a result, entering Audio or restoring a draft never starts playback. Switching workspaces pauses it. Audio-only controls remain available in Privacy mode.
- Click the waveform to seek, or use the native player's controls. If the local webview cannot decode a file, choose **Download**. Waveform analysis skips files over 40 MiB and clips longer than 155 seconds.
- **Copy prompt** preserves the saved text. **Reuse** restores the model, prompt, duration, format and seed preference into the editor. Choose **Use seed** to keep the exact recorded seed. Only **Generate audio** submits the draft.
- Files are saved in `output/H3_Studio`. FLAC is lossless. MP3 and Opus appear when supported by the installed advanced saver. The Studio draft archive is local to the app profile. Files created elsewhere or after clearing app data may have no saved prompt.
- ComfyUI can embed prompt and workflow metadata in exported files. Check metadata before sharing sensitive material.

## Offline checks

Run `node --test tests/audio.test.mjs` to verify node and file matching, queue specifications, saved settings and library filtering using fixtures. The tests do not connect to ComfyUI, load model weights or render media.
