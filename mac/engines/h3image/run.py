#!/usr/bin/env python3
"""Local, six-step MiniMax-H3-Image inference for a dedicated MLX environment."""
from __future__ import annotations

import argparse
import json
import os
from pathlib import Path
import sys
import tempfile
from time import perf_counter

def parse_args():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--model-dir", type=Path, required=True, help="Root containing tokenizer.json, diffusion_models, text_encoders and vae")
    parser.add_argument("--prompt", required=True, help="For edits, name inputs as <Picture 1>, <Picture 2>, etc.")
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument("--width", type=int, default=2048)
    parser.add_argument("--height", type=int, default=2048)
    parser.add_argument("--output", type=Path, required=True, help="Destination PNG file")
    parser.add_argument("--reference", type=Path, action="append", default=[], help="Optional PNG, JPEG or WebP, in prompt order. May be repeated.")
    args = parser.parse_args()
    if not args.prompt.strip():
        parser.error("Provide a nonempty prompt.")
    if args.seed < 0:
        parser.error("The seed must be nonnegative.")
    if any(not 256 <= d <= 4096 or d % 32 for d in (args.width, args.height)):
        parser.error("Select dimensions from 256 to 4096, each a multiple of 32.")
    args.output = args.output.expanduser().absolute()
    if args.output.suffix.lower() != ".png" or args.output.is_dir():
        parser.error("Select a PNG output filename.")
    args.reference = [p.expanduser().resolve() for p in args.reference]
    if len(args.reference) > 16:
        parser.error("There can be up to 16 reference files.")
    for ref in args.reference:
        if not ref.is_file():
            parser.error(f"Missing reference image {ref}")
        if ref == args.output.resolve():
            parser.error("Use a separate output filename to preserve the reference.")
    return args

def configure():
    # The app may have another Python environment or experimental H3 options.
    # Its children must use this runtime and the stock six-step checkpoint schedule.
    for key in list(os.environ):
        if key in {"PYTHONPATH", "PYTHONHOME", "__PYVENV_LAUNCHER__"} or key.startswith("H3_"):
            del os.environ[key]
    os.environ.update(
        HF_HUB_OFFLINE="1",
        HF_HUB_DISABLE_TELEMETRY="1",
        TRANSFORMERS_OFFLINE="1",
        PYTHONNOUSERSITE="1",
        PYTHONSAFEPATH="1",
        H3_ASYNC="1",
        H3_PREFETCH="1",
        # The runtime uses this hint to reuse scratch buffers during denoising.
        # It is not a hard limit or a reservation.
        H3_GPU_BUDGET_MB="6144",
    )

def m5_edit(args):
    """Reuse the MLX context across the pinned h3-image-mlx stages on an M5.

    The model still streams from the original int8 files one block at a
    time. In 0.1.0a10 the M5 kernel tile and page-aligned reads are gated
    together with the resident path. Select only its arithmetic / read
    settings for edit jobs. The actual residency flag stays false.
    """
    import gc
    from functools import wraps
    import mlx.core as mx
    from h3_image_mlx import _stage, core, dit, text
    from h3_image_mlx.models import check_models
    from PIL import Image

    def streamed(fn, stage):
        @wraps(fn)
        def call(*a, **kwargs):
            if stage == 'dit' and a[5]:
                raise RuntimeError("Expected streamed diffusion weights")
            if stage == 'text':
                mx.set_cache_limit(512 << 20)
            token = core.m5_resident.set(True)
            try:
                return fn(*a, **kwargs)
            finally:
                core.m5_resident.reset(token)
        return call

    for ref in args.reference:
        with Image.open(ref) as im:
            if im.format not in ("PNG","JPEG","WEBP") or max(im.size)/min(im.size)*1024**2 > 12845056:
                raise ValueError("Unsupported reference type or aspect ratio")
    directory = check_models(args.model_dir, precision="int8")
    request = dict(prompt=args.prompt, models=str(directory), width=args.width, height=args.height,
                   seed=args.seed, references=[str(p) for p in args.reference], backend="w8a8",
                   dit_mode="stream", precision="int8")
    original_text, original_dit = text.encode, dit.denoise
    try:
        text.encode = streamed(original_text, 'text')
        dit.denoise = streamed(original_dit, 'dit')
        with tempfile.TemporaryDirectory(prefix="h3-studio-") as tmp:
            work = Path(tmp)
            (work/"request.json").write_text(json.dumps(request))
            for stage in ("text", "references", "dit", "vae"):
                started = perf_counter()
                _stage.main(stage,work)
                gc.collect()
                mx.clear_cache()
                print(f"{stage} {perf_counter()-started:.3f} s",flush=True)
            with Image.open(work/"image.png") as image:
                return image.convert("RGB")
    finally:
        text.encode, dit.denoise = original_text, original_dit


def compact_edit(references, width, height):
    """Use the M5 tile selection only for the smaller single-reference workload."""
    if len(references)!=1 or width*height > 2048**2:
        return False
    from PIL import Image
    with Image.open(references[0]) as source:
        return min(source.size) <= 1024 and max(source.size) <= 2048


def main():
    start = perf_counter()
    args = parse_args()
    configure()
    from h3_image_mlx import generate
    from PIL.PngImagePlugin import PngInfo
    args.output.parent.mkdir(parents=True, exist_ok=True)
    import mlx.core as mx
    device = mx.device_info()
    m5 = device["device_name"] == "Apple M5" and device["memory_size"] >= 24 * 1024**3
    if m5 and args.reference:
        os.environ["H3_GPU_BUDGET_MB"] = "11264"
    if m5 and compact_edit(args.reference, args.width, args.height):
        image = m5_edit(args)
    else:
        image = generate(
            args.prompt,
            model="h3",
            models=args.model_dir.expanduser().resolve(),
            seed=args.seed,
            width=args.width,
            height=args.height,
            references=args.reference,
            backend="auto",
            precision="int8",
            dit_mode="stream",
        )
    if image.size != (args.width, args.height):
        raise ValueError(f"Unexpected image dimensions {image.size}")
    metadata = PngInfo()
    metadata.add_text("Software", "Powered by MiniMax-H3-Image + h3-image-mlx")
    metadata.add_text("Description", "AI-generated image" if not args.reference else "AI-edited image")
    metadata.add_text("Seed", str(args.seed))
    # Save atomically so downstream consumers never read a partial PNG.
    scratch = None
    try:
        with tempfile.NamedTemporaryFile(dir=args.output.parent, suffix=".png", delete=False) as f:
            scratch = Path(f.name)
            image.save(f, format="PNG", pnginfo=metadata, compress_level=1)
        os.replace(scratch, args.output)
    finally:
        if scratch is not None:
            scratch.unlink(missing_ok=True)
    print(json.dumps(dict(
        output=str(args.output), width=image.width, height=image.height, seed=args.seed,
        steps=6, references=len(args.reference), seconds=round(perf_counter() - start, 3),
    )), flush=True)

if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, RuntimeError) as err:
        print(f"MiniMax H3 Image failed: {err}", file=sys.stderr)
        sys.exit(1)
