"""Optional read-only diagnostics. No loading model weights, installers, or arbitrary paths."""
import asyncio
import json
import os
import platform
from functools import lru_cache
from importlib import metadata
from pathlib import Path

FOLDERS = ("diffusion_models","checkpoints","loras","text_encoders","vae","clip_vision","latent_upscale_models")

def dependencies():
    import folder_paths
    path = Path(folder_paths.__file__).resolve().parent/"requirements.txt"
    missing, old = [], []
    try:
        from packaging.requirements import Requirement
        lines = path.read_text(encoding="utf8").splitlines()
    except (ImportError, OSError):
        return {"checked":False, "missing":missing,"old":old}
    for line in lines:
        if "non essential" in line.lower() or "non-essential" in line.lower():
            break
        line = line.split("#",1)[0].strip()
        if not line:continue
        try:
            req=Requirement(line)
            if req.marker and not req.marker.evaluate():continue
            v=metadata.version(req.name)
            # Newer frontend builds ship with Desktop. Only report older/missing requirements.
            if any(t.operator in ("==",">=","~=") and not t.contains(v,prereleases=True) for t in req.specifier):
                from packaging.version import Version
                if any(t.operator in ("==",">=","~=") and Version(v)<Version(t.version) for t in req.specifier):
                    old.append({"package":line,"installed":v})
        except metadata.PackageNotFoundError:
            missing.append(line)
        except Exception:
            continue
    return {"checked":True,"missing":missing,"old":old}

@lru_cache(maxsize=512)
def inspect_header(path, size, modified):
    if size<16:return "partial"
    with path.open("rb") as f:
        length=int.from_bytes(f.read(8),"little")
        if length>size-8 or length<2:return "partial"
        if length>16*1024**2:return "unknown"
        data=json.loads(f.read(length))
    if not isinstance(data,dict):return "partial"
    data.pop("__metadata__",None)
    if not data or max(v["data_offsets"][1] for v in data.values())!=size-length-8:return "partial"
    if "video_patch_proj.weight" in data and "condition_proj.weight" in data:
        return "h3-video" if "audio_patch_proj.weight" in data else "h3-image"
    if "img_in.weight" in data and "modulation.1.weight" in data and any(k.startswith("transformer_blocks.") or k.startswith("blocks.") for k in data):
        return "image-transformer"
    # A single-file SD/SDXL checkpoint must contain both a text encoder and a VAE.
    prefix="model.diffusion_model."
    channels=data.get(prefix+"input_blocks.0.0.weight",{}).get("shape",[])
    if channels[:2]==[320,4] and "first_stage_model.decoder.conv_in.weight" in data:
        dims={v["shape"][-1] for k,v in data.items() if k.startswith(prefix) and k.endswith(".attn2.to_k.weight")}
        if dims=={2048} and any(k.startswith("conditioner.embedders.0.") for k in data) and any(k.startswith("conditioner.embedders.1.") for k in data):
            return "sdxl"
        if dims=={768} and any(k.startswith("cond_stage_model.") for k in data):
            return "sd1"
    return "unknown"

def models():
    import folder_paths
    answer={}
    for folder in FOLDERS:
        try:names=folder_paths.get_filename_list(folder)
        except Exception:continue
        for name in names:
            if not name.lower().endswith(".safetensors"):continue
            try:
                raw=folder_paths.get_full_path(folder,name)
                if not raw:continue
                path=Path(raw)
                stat=path.stat()
                label=inspect_header(path,stat.st_size,stat.st_mtime_ns)
                if label!="unknown":answer[folder+"/"+name]=label
            except (ValueError,TypeError,KeyError,IndexError):
                answer[folder+"/"+name]="partial"
            except OSError:continue
    return answer

def facts():
    from comfy import model_management as mm
    device=mm.get_torch_device()
    def test(name):
        try:return bool(getattr(mm,name)(device))
        except Exception:return None
    # The engine can be running under x64 emulation on Windows on Arm.
    machine=os.environ.get("PROCESSOR_ARCHITEW6432") or platform.machine()
    return {"machine":machine,"processor":platform.processor()[:150],"platform":platform.system(),
            "device":str(device),"fp4":test("supports_nvfp4_compute"),"fp8":test("supports_fp8_compute"),
            "int8":test("supports_int8_compute"),"packages":dependencies(),"headers":models()}

def register():
    from aiohttp import web
    from server import PromptServer
    lock=asyncio.Lock()
    @PromptServer.instance.routes.get("/generation-studio/capabilities")
    async def capabilities(request):
        async with lock:
            info=await asyncio.to_thread(facts)
            from .apple_engines import capabilities as apple_engines
            info["appleEngines"]=await asyncio.to_thread(apple_engines)
            return web.json_response(info,headers={"Cache-Control":"no-store"})
