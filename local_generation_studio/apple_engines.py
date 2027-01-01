"""Offline Apple Silicon workers. No downloads, shell commands or model path input from workflows."""
from __future__ import annotations
from pathlib import Path
import io
import json
import logging
import os
import platform
import re
import signal
import subprocess
import tempfile
import time

RUNTIMES = Path.home() / "Library/Application Support/Generation Studio/Local Engines"
MODELS = Path.home() / "ComfyUI-Shared/models"
FOLDERS = {"fastmetal": "fastmetal/FastMetal-5B-QAD", "h3image": "h3image"}
SUPPORTED = platform.system() == "Darwin" and platform.machine() == "arm64"

def capabilities():
    if not SUPPORTED:
        return {}
    try:
        rows = json.loads((RUNTIMES / "weights.json").read_text())
        result = {}
        for key, folder in FOLDERS.items():
            files = [(path, size) for path, _, size, _ in rows if path.startswith(folder + "/")]
            ok = bool(files) and all((MODELS / p).is_file() and (MODELS / p).stat().st_size == size for p, size in files)
            worker = RUNTIMES / key
            if (worker / 'run.py').is_file() and (worker / '.venv/bin/python').is_file():
                result[key] = {"files":[p for p, _ in files if p.endswith((".safetensors", ".pth"))], "ready":ok}
        return result
    except (ValueError, TypeError, OSError):
        return {}

def execute(key, prompt, seed, width, height, output, extra):
    from comfy import model_management as mm
    if not capabilities().get(key, {}).get("ready"):
        raise RuntimeError(f"{key} is still being installed or files are missing. Check Models in Generation Studio.")
    if not prompt.strip() or len(prompt.encode()) > 65536:
        raise ValueError("Enter a prompt up to 64 KB.")
    engine = RUNTIMES / key
    cmd = [str(engine / '.venv/bin/python'), '-I', str(engine / 'run.py'),
           '--model-dir', str(MODELS/FOLDERS[key]), '--prompt='+prompt.strip(),
           '--seed', str(seed), '--width', str(width), '--height', str(height), '--output', str(output), *extra]
    env = {k:os.environ[k] for k in ('HOME','TMPDIR','LANG','LC_ALL','USER','LOGNAME') if k in os.environ}
    env.update(PATH='/usr/bin:/bin:/usr/sbin:/sbin',HF_HUB_OFFLINE='1',TRANSFORMERS_OFFLINE='1',
               HF_HUB_DISABLE_TELEMETRY='1',HF_HUB_DISABLE_IMPLICIT_TOKEN='1',PYTHONNOUSERSITE='1')
    mm.throw_exception_if_processing_interrupted()
    mm.unload_all_models()
    mm.soft_empty_cache()
    start = time.monotonic()
    # Avoid deadlocking on a full pipe. A killed job also stops its decoder process.
    progress = None
    if key == "fastmetal" and "360" == extra[extra.index("--num-frames")+1]:
        from comfy.utils import ProgressBar
        progress = ProgressBar(6)
    completed = 0
    with tempfile.TemporaryFile() as capture:
        proc = subprocess.Popen(cmd, cwd=engine, env=env, stdin=subprocess.DEVNULL,
                                stdout=capture, stderr=subprocess.STDOUT, start_new_session=True)
        try:
            while proc.poll() is None:
                if progress is not None and completed < 5:
                    output_log = os.pread(capture.fileno(), 32768, 0)
                    for shot, duration in re.findall(rb"\[FastMetal\] Shot ([1-5]) finished in ([0-9.]+) s", output_log):
                        if int(shot) > completed:
                            completed = int(shot)
                            progress.update_absolute(completed)
                            logging.info("Generation Studio shot %d/5 finished in %s s",completed,duration.decode())
                time.sleep(0.25)
                mm.throw_exception_if_processing_interrupted()
        finally:
            if proc.poll() is None:
                try:
                    os.killpg(proc.pid, signal.SIGTERM)
                    proc.wait(timeout=6)
                except subprocess.TimeoutExpired:
                    os.killpg(proc.pid, signal.SIGKILL)
                    proc.wait()
                except ProcessLookupError:
                    pass
        capture.seek(max(0, capture.tell()-3072))
        tail = capture.read().decode('utf-8','replace').strip()
        if proc.returncode or not output.is_file():
            raise RuntimeError(f"{key} exited with code {proc.returncode}. "+tail[-1600:])
        if progress is not None:
            progress.update_absolute(6)
        logging.info("Generation Studio %s finished in %.2fs. %s",key,time.monotonic()-start,
                     tail.splitlines()[-1][:700] if tail else '')
    return output

def common():
    return {"prompt":("STRING", {"multiline":True,"default":""}),
            "seed":("INT", {"min":0,"max":999999999999999,"default":42,"control_after_generate":True})}

class StudioH3Image:
    CATEGORY = "Generation Studio/Apple Silicon"
    FUNCTION = "generate"
    RETURN_TYPES = ("IMAGE",)
    DESCRIPTION = "Local six-step generation or editing. Powered by MiniMax-H3-Image. Attach references in order."
    @classmethod
    def INPUT_TYPES(cls):
        size=("INT",{"min":256, "max":4096, "step":32, "default":2048})
        return {"required":{**common(),"width":size,"height":size},
                "optional":{f"reference_{i}":("IMAGE",) for i in range(1,17)},
                "hidden":{"extra_pnginfo":"EXTRA_PNGINFO"}}

    def generate(self, prompt, seed, width, height, extra_pnginfo=None, **refs):
        import torch
        import numpy as np
        from PIL import Image
        with tempfile.TemporaryDirectory(prefix="studio-h3-") as tmp:
            params=[]
            for i in range(1,17):
                ref=refs.get(f"reference_{i}")
                if ref is None:continue
                if ref.shape[0]!=1:raise ValueError("Choose one still per reference input.")
                name=Path(tmp)/f"ref-{i}.png"
                pixels=(ref[0,:,:,:3].detach().cpu().numpy()*255).round().clip(0,255).astype(np.uint8)
                Image.fromarray(pixels).save(name,compress_level=1)
                params+=['--reference',str(name)]
            dest=execute('h3image',prompt,seed,width,height,Path(tmp)/'image.png',params)
            with Image.open(dest) as img:
                if img.size!=(width,height):raise ValueError("The local engine returned a different image size.")
                data=np.asarray(img.convert('RGB'),dtype=np.float32)/255.
        if isinstance(extra_pnginfo,dict):
            extra_pnginfo["Software"]="AI-generated with MiniMax-H3-Image"
        return (torch.from_numpy(data).unsqueeze(0),)

class StudioFastMetalVideo:
    CATEGORY = "Generation Studio/Apple Silicon"
    FUNCTION = "generate"
    RETURN_TYPES = ("VIDEO",)
    DESCRIPTION = "Local FastMetal 5B QAD. Exact output size via a centered crop. Silent at 24 fps. Enable sequence_15s for five three-second shots, overriding seconds."
    @classmethod
    def INPUT_TYPES(cls):
        return {"required":{**common(),
                "width":("INT",{"default":1280,"min":256,"max":1344,"step":2}),
                "height":("INT",{"default":720,"min":256,"max":1344,"step":2}),
                "seconds":("INT",{"default":5,"min":1,"max":5})},
                "optional":{"sequence_15s":("BOOLEAN",{"default":False,
                    "tooltip":"Five 3-second shots with cuts. Overrides seconds. Use a single prompt or five separated by --- on its own line."})}}
    def generate(self,prompt,seed,width,height,seconds,sequence_15s=False):
        from comfy_api.latest import InputImpl
        w,h=[(int(v)+31)//32*32 for v in (width,height)]
        if w*h>1344*768 or width%2 or height%2:raise ValueError("Choose an even size up to the 1344 × 768 area.")
        params=['--crop-height',str(height),'--crop-width',str(width),'--num-frames',str(360 if sequence_15s else seconds*24+1),'--fps','24']
        with tempfile.TemporaryDirectory(prefix="studio-fastmetal-") as tmp:
            mp4=execute('fastmetal',prompt,seed,w,h,Path(tmp)/'shot.mp4',params)
            return (InputImpl.VideoFromFile(io.BytesIO(mp4.read_bytes())),)

MAPPINGS={'StudioH3Image':StudioH3Image,'StudioFastMetalVideo':StudioFastMetalVideo} if SUPPORTED else {}
NAMES={'StudioH3Image':'MiniMax H3 Image · Local MLX','StudioFastMetalVideo':'FastMetal 5B QAD · Local MLX'} if SUPPORTED else {}
