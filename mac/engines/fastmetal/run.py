#!/usr/bin/env python3
"""Offline FastMetal-5B-QAD text-to-video and five-shot sequences on Apple silicon.

Sampling follows FastVideo's MLX Wan2.2 example at the revision in prepare_vendor.py.
The output center crop is applied to decoded RGB pixels, before H.264 encoding.
"""
from __future__ import annotations
import argparse
import hashlib
import json
import os
import re
import subprocess
from pathlib import Path
import sys
import tempfile
import time

START = time.perf_counter()
ROOT = Path(__file__).resolve().parent
DEFAULT_MODEL = Path.home() / "ComfyUI-Shared/models/fastmetal/FastMetal-5B-QAD"
TAE_SHA = "d053e216ca50e2bb837bbcd79b85f0366bea00e5938025572382a773b74c559a"
os.environ.update(HF_HUB_OFFLINE="1", HF_HUB_DISABLE_TELEMETRY="1",
                  TOKENIZERS_PARALLELISM="false", HF_HUB_DISABLE_PROGRESS_BARS="1",
                  HF_HUB_DISABLE_IMPLICIT_TOKEN="1", FASTVIDEO_MLX_COMPILE="0",
                  FASTVIDEO_MLX_FAST_NORM="1", FASTVIDEO_MLX_DQ_GEMM="1")
os.environ.pop("IMAGEIO_FFMPEG_EXE", None)
sys.path.insert(0, str(ROOT / "vendor"))


def offline_only(event, args):
    if event in ("socket.connect", "socket.getaddrinfo", "socket.sendto", "urllib.Request"):
        raise PermissionError("This runner only reads local model files.")


def arguments(argv=None):
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--model-dir", type=Path, default=DEFAULT_MODEL)
    p.add_argument("--prompt")
    p.add_argument("--seed", type=int, default=1234)
    p.add_argument("--width", type=int, default=1280)
    p.add_argument("--height", type=int, default=736)
    p.add_argument("--num-frames", type=int, default=121)
    p.add_argument("--fps", type=int, default=24)
    p.add_argument("--crop-width", type=int, help="Output width after optional horizontal center crop")
    p.add_argument("--crop-height", type=int, help="Even height after optional vertical center crop")
    p.add_argument("--output", type=Path, help="New .mp4 file")
    p.add_argument("--check", action="store_true", help="Check environment and complete model files without inference")
    p.add_argument("--self-test", action="store_true", help="Check runtime and sampling grid only, no inference")
    a = p.parse_args(argv)
    a.model_dir = a.model_dir.expanduser().resolve()
    if not (0 <= a.seed < 2**64):
        p.error("seed must be an unsigned 64-bit integer")
    if a.num_frames != 360 and not (5 <= a.num_frames <= 121 and a.num_frames % 4 == 1):
        p.error("frames must be 4n + 1 from 5 to 121, or 360 for five shots")
    if a.num_frames == 360 and a.fps != 24:
        p.error("The five-shot sequence requires 24 fps.")
    if not 1 <= a.fps <= 60:
        p.error("fps outside the supported range")
    if any(d % 32 or not 64 <= d <= 1344 for d in (a.width, a.height)) or a.width*a.height > 1344*768:
        p.error("use dimensions divisible by 32, 64 to 1344, no more than 1344 x 768 pixels")
    if a.crop_width is None:
        a.crop_width = a.width
    if not 2 <= a.crop_width <= a.width or a.crop_width % 2:
        p.error("crop width must be even and fit within the generated frame")
    if a.crop_height is None:
        a.crop_height = a.height
    if not 2 <= a.crop_height <= a.height or a.crop_height % 2:
        p.error("crop height must be even and fit within the generated frame")
    if not (a.check or a.self_test):
        if not (a.prompt or "").strip() or not a.output or a.output.suffix.lower() != ".mp4":
            p.error("provide a nonempty prompt and an output MP4 path")
        a.output = a.output.expanduser().absolute()
        if a.output.exists() or a.output.is_symlink():
            p.error("the output path is in use, choose a new filename")
        a.output.parent.mkdir(parents=True, exist_ok=True)
    return a


def checked_files(model):
    from safetensors import safe_open
    names = ["mlx_dit.json", "mlx_dit.safetensors", "text_encoder/config.json",
             "text_encoder/model.safetensors.index.json", "tokenizer/tokenizer.json",
             "tokenizer/tokenizer_config.json", "tokenizer/spiece.model", "taew2_2.pth"]
    missing = [n for n in names if not (model/n).is_file()]
    if missing:
        raise FileNotFoundError("Missing local model files: " + ", ".join(missing))
    with (model/"taew2_2.pth").open("rb") as f:
        if hashlib.file_digest(f, "sha256").hexdigest() != TAE_SHA:
            raise ValueError("Invalid TAEHV decoder file checksum")
    cfg = json.loads((model/"mlx_dit.json").read_text())
    if cfg["format_version"] != 1 or cfg["num_blocks"] != 30 or cfg["config"]["in_channels"] != 48 or cfg["config"]["patch_size"] != [1,2,2] or cfg["quantization"]["bits"] != 8:
        raise ValueError("Expected the FastMetal-5B-QAD INT8 MLX checkpoint")
    idx = json.loads((model/names[3]).read_text())["weight_map"]
    paths = set(idx.values())
    if paths != {f"model-{i:05}-of-00003.safetensors" for i in (1,2,3)}:
        raise ValueError("Unexpected UMT5 shard list")
    for fn in paths:
        with safe_open(str(model/"text_encoder"/fn), framework="pt") as f:
            if not {k for k,v in idx.items() if v==fn} <= set(f.keys()):
                raise ValueError(f"UMT5 shard incomplete: {fn}")
    with safe_open(str(model/"mlx_dit.safetensors"), framework="pt") as f:
        if not set(cfg["quantized_keys"]) <= set(f.keys()):
            raise ValueError("Missing DiT tensors")
    return cfg["config"]


def decode_spans(total, chunk=8):
    # Three causal memory layers before each of the first two temporal stages,
    # then three more at doubled frame rate need at most 6 + ceil(3/2) past latents.
    # TAEHV drops three frames when decoding the first latent of each local batch.
    # For a 73-frame shot only two calls are needed with this same 8-latent lookback.
    if total == 19:
        chunk = 13
    for start in range(0, total, chunk):
        begin = max(0, start-8)
        end = min(total, start+chunk)
        trim = max(0, 4*(start-begin)-3)
        yield begin, end, trim


def rgb_crop(frame, crop, width):
    import numpy as np
    offset = (frame.shape[0] - crop)//2
    left = (frame.shape[1] - width)//2
    frame = frame[offset:offset+crop, left:left+width]
    if not np.isfinite(frame).all():
        raise ValueError("Decoder returned non-finite pixels")
    return np.ascontiguousarray((frame.clip(0, 1)*255.0 + .5).astype(np.uint8))


def decoded(a, latents):
    import mlx.core as mx
    import numpy as np
    from fastvideo.mlx_runtime.wan_vae import MLXTAEHVDecoder
    decoder = MLXTAEHVDecoder(a.model_dir/"taew2_2.pth", z_dim=48)
    # Avoid OOM in the last two float32 convolutions on long HD clips.
    for begin, end, trim in decode_spans(latents.shape[2]):
        batch = mx.array(latents[:, :,begin:end].transpose(0,2,1,3,4))
        result = decoder.decode_ntchw(batch)[0,trim:].transpose(0,2,3,1)
        mx.eval(result)
        pixels = np.array(result)
        del batch, result
        mx.clear_cache()
        if pixels.shape[1:] != (a.height,a.width,3):
            raise ValueError(f"Unexpected decoder frame size {pixels.shape}")
        for frame in pixels:
            yield rgb_crop(frame, a.crop_height, a.crop_width)
        del frame, pixels


def save_frames(a, frames):
    import imageio_ffmpeg as ff
    with tempfile.TemporaryDirectory(dir=a.output.parent, prefix=".fastmetal-") as tmp:
        tmp_path = Path(tmp)/"clip.mp4"
        stream = ff.write_frames(str(tmp_path), (a.crop_width,a.crop_height),
            fps=a.fps, codec="libx264", quality=None, pix_fmt_in="rgb24",
            pix_fmt_out="yuv420p", macro_block_size=1, ffmpeg_log_level="error",
            output_params=["-crf","16","-preset","fast","-movflags","+faststart"])
        count = 0
        try:
            next(stream)
            for frame in frames:
                stream.send(frame.tobytes())
                count += 1
        finally:
            stream.close()
        if count != a.num_frames:
            raise RuntimeError(f"Expected {a.num_frames} frames, obtained {count}")
        # Decode once after muxing. FFmpeg reports dimensions, time base
        # and one compact row per frame without piping hundreds of MB to Python.
        result = subprocess.run([ff.get_ffmpeg_exe(), "-nostdin", "-v", "error", "-xerror",
                                 "-i", str(tmp_path), "-map", "0:v:0", "-f", "framehash", "-"],
                                capture_output=True, check=True, text=True)
        header = result.stdout
        actual = sum(row.startswith("0,") for row in header.splitlines())
        size_ok = re.search(rf"^#dimensions 0: {a.crop_width}x{a.crop_height}$", header, re.M)
        rate_ok = re.search(rf"^#tb 0: 1/{a.fps}$", header, re.M)
        if not size_ok or not rate_ok or actual != count:
            raise RuntimeError(f"MP4 failed verification, frames={actual}, header={header[:320]!r}")
        # Commit without replacing a pre-existing user file.
        os.link(tmp_path, a.output)


def shot_prompts(prompt, sequence):
    """Separate explicit shot descriptions with a line containing ---."""
    if not sequence:
        return [prompt]
    shots = [s.strip() for s in re.split(r"(?m)^[ \t]*---[ \t]*\r?$", prompt)]
    if len(shots) == 1:
        return shots * 5
    if len(shots) != 5 or not all(shots):
        raise ValueError("Enter one prompt or five shot descriptions separated by --- on its own line.")
    return shots


def encode_shots(model_dir, shots):
    """Share UMT5 across shots. Omit padding from the encoder, then zero-pad to 512 for Wan."""
    import torch
    from transformers import AutoTokenizer, UMT5EncoderModel
    tokenizer = AutoTokenizer.from_pretrained(model_dir/"tokenizer", local_files_only=True, trust_remote_code=False)
    encoder = UMT5EncoderModel.from_pretrained(model_dir/"text_encoder", dtype=torch.float16,
        local_files_only=True, use_safetensors=True).eval()
    cache = {}
    with torch.inference_mode():
        for prompt in dict.fromkeys(shots):
            ids = tokenizer([prompt], max_length=512, truncation=True, return_tensors="pt")
            text = encoder(ids.input_ids, ids.attention_mask).last_hidden_state
            cache[prompt] = torch.nn.functional.pad(text, (0,0,0,512-text.shape[1]))
    return torch.cat([cache[p] for p in shots])


class TextSampler:
    """Only T2V, where every patch has an identical noise level."""
    def __init__(self, model):
        self.model = model
        self.patch_size = model.patch_size

    def __call__(self, latents, embeddings, timesteps, rotary):
        # Project the identical timestep once and broadcast the modulation.
        return self.model(latents, embeddings, timesteps[:, :1], rotary)


def use_fast_linears():
    # Pinned FastVideo affine path. Expand each INT8 matrix at the activation
    # precision just for its matmul. No second set of weights is stored.
    from fastvideo.mlx_runtime import fastwan, wan22
    base = fastwan.linear
    def linear(x, weight, bias=None, **kwargs):
        return base(x, weight, bias, use_affine_dq_gemm=True)
    fastwan.linear = wan22.linear = linear


def generate(a):
    import imageio_ffmpeg as ff
    import mlx.core as mx
    import numpy as np
    import torch
    from transformers import AutoTokenizer, UMT5EncoderModel
    from fastvideo.mlx_runtime.memory import cleanup_mlx
    from fastvideo.mlx_runtime.refine import plan_refine_resolutions
    from fastvideo.mlx_runtime.wan22 import mlx_wan22_dit_from_mlx_checkpoint
    from fastvideo.mlx_runtime.wan22_sample import build_wan22_dmd_schedule, sample_wan22_dmd
    from fastvideo.mlx_runtime.wan_vae import MLXTAEHVDecoder, TAEW2_2_SHA256
    from fastvideo.mlx_runtime.checkpoint import load_mlx_dit_checkpoint
    from wan_utils import make_rotary_embeddings
    if TAEW2_2_SHA256 != TAE_SHA:
        raise ValueError("Wrong decoder revision")
    sequence = a.num_frames == 360
    frames = 73 if sequence else a.num_frames
    shots = shot_prompts(a.prompt or "", sequence)
    use_fast_linears()
    mx.set_cache_limit(2048*1024**2)
    plan = plan_refine_resolutions(height=a.height, width=a.width, num_frames=frames,
        spatial_scale=1, vae_spatial_compression=16, vae_temporal_compression=4,
        patch_size=(1,2,2), enabled=False)
    t,h,w = plan.latent_frames,plan.stage1_latent_height,plan.stage1_latent_width
    metrics = dict(width=a.crop_width, render_width=a.width, height=a.crop_height, render_height=a.height,
                   num_frames=a.num_frames, fps=a.fps, duration_s=a.num_frames/a.fps,
                   seed=a.seed, prompt_cache=False, backend="MLX FastMetal-5B-QAD",
                   gpu=mx.device_info()["device_name"], ffmpeg=ff.get_ffmpeg_version())
    if a.self_test or a.check:
        if a.check:
            checked_files(a.model_dir)
            tokenizer = AutoTokenizer.from_pretrained(a.model_dir/"tokenizer", trust_remote_code=False, local_files_only=True)
            if not tokenizer("daylight").input_ids:
                raise RuntimeError("Invalid tokenizer")
        metrics.update(checkpoint_checked=a.check, latent_shape=[1,48,t,h,w],
                       timesteps=build_wan22_dmd_schedule()[1])
        return metrics

    config = checked_files(a.model_dir)
    print("[FastMetal] Encoding text locally on CPU",flush=True)
    t0 = time.perf_counter()
    embeds = encode_shots(a.model_dir, shots)
    if not torch.isfinite(embeds).all():
        raise ValueError("Non-finite UMT5 output")
    ehs = mx.array(embeds.numpy()).astype(mx.float16)
    del embeds
    metrics['prompt_encode_s'] = time.perf_counter()-t0
    print("[FastMetal] Loading INT8 model",flush=True)
    t0 = time.perf_counter()
    model = mlx_wan22_dit_from_mlx_checkpoint(a.model_dir, compile=False)
    freqs = make_rotary_embeddings(config,latent_frames=t,latent_height=h,latent_width=w)
    metrics['dit_load_s'] = time.perf_counter()-t0
    sampler = TextSampler(model)
    metrics['shot_times_s'] = []
    clips = []
    mx.reset_peak_memory()
    for i in range(len(shots)):
        print(f"[FastMetal] Shot {i+1}/{len(shots)} at {a.width}x{a.height}, 3 steps",flush=True)
        t0 = time.perf_counter()
        gen = torch.Generator().manual_seed(a.seed+i)
        noise = mx.array(torch.randn(1,48,t,h,w,generator=gen,dtype=torch.float32).numpy()).astype(mx.float16)
        out = sample_wan22_dmd(sampler,ehs[i:i+1],noise,freqs,dmd_denoising_steps=[1000,757,522],
                               flow_shift=5.0,warp_denoising_step=True,seed=i)
        latents = np.array(out.astype(mx.float32))
        if not np.isfinite(latents).all():
            raise ValueError("Non-finite denoising output")
        clips.append(latents)
        metrics['shot_times_s'].append(round(time.perf_counter()-t0,3))
        print(f"[FastMetal] Shot {i+1} finished in {metrics['shot_times_s'][-1]} s",flush=True)
        del out, noise
    metrics['denoise_s'] = sum(metrics['shot_times_s'])
    metrics['peak_denoise_gib'] = mx.get_peak_memory()/1024**3
    del model, sampler, ehs, freqs
    cleanup_mlx()
    mx.set_cache_limit(512*1024**2)
    print("[FastMetal] Decoding and verifying MP4",flush=True)
    def all_frames():
        for clip in clips:
            for j, frame in enumerate(decoded(a,clip)):
                # TAEHV yields 4n+1 frames. Keep exactly 3 seconds for each shot.
                if not sequence or j < 72:
                    yield frame
    t0=time.perf_counter()
    mx.reset_peak_memory()
    save_frames(a, all_frames())
    metrics['peak_decode_gib'] = mx.get_peak_memory()/1024**3
    metrics['decode_encode_verify_s'] = time.perf_counter()-t0
    metrics['output']=str(a.output)
    metrics['wall_total_s']=time.perf_counter()-START
    return metrics

if __name__ == "__main__":
    sys.addaudithook(offline_only)
    print(json.dumps(generate(arguments()),ensure_ascii=False),flush=True)
