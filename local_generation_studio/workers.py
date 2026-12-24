"""Opt-in, same-host broker for two separately pinned ComfyUI processes."""
import asyncio
import hashlib
import json
import os
import re
import uuid

import aiohttp
from aiohttp import web


BASE = "/generation-studio"
ALLOWED = set("""
BasicGuider BasicScheduler CFGGuider CLIPLoader CLIPTextEncode CLIPTextEncodeFlux
CheckpointLoaderSimple ConditioningZeroOut CreateVideo DualCLIPLoader EmptyFlux2LatentImage
EmptyHunyuanLatentVideo EmptyLatentImage EmptySD3LatentImage Flux2Scheduler GetImageSize
GetVideoComponents ImageScale ImageScaleToTotalPixels KSampler KSamplerAdvanced KSamplerSelect
LoadAudio LoadImage LoadVideo LoraLoaderModelOnly ManualSigmas MiniMaxH3AddGuide
MiniMaxH3ImageConditioning MiniMaxH3ImageToVideo MiniMaxH3ReferenceToVideo ModelAttentionBackend
HyperFlowLoader HyperFlowSigmas ModelSamplingFlux SamplerLCM TextEncodeMingImageEdit
ModelSamplingAuraFlow ModelSamplingSD3 QwenImage21Cache RandomNoise ReferenceLatent
SamplerCustomAdvanced SaveImage SaveImageAdvanced SaveVideo TextEncodeQwenImage21 UNETLoader
VAEDecode VAEDecodeAudio VAEEncode VAELoader Wan22ImageToVideoLatent WanFirstLastFrameToVideo
WanImageToVideo
""".split())
MEDIA = {"LoadImage": "image", "LoadAudio": "audio", "LoadVideo": "file"}
WEIGHTS = {"unet_name", "ckpt_name", "clip_name", "clip_name1", "clip_name2", "vae_name", "lora_name"}


def _check(condition):
    if not condition:
        raise ValueError()


def _fingerprint(value):
    return hashlib.sha256(json.dumps(value).encode()).hexdigest()


def _identity():
    import folder_paths
    from comfy import model_management as mm
    device, cuda = mm.get_torch_device(), mm.torch.cuda
    _check(device.type == "cuda" and device.index == 0 and cuda.device_count() == 1)
    props = cuda.get_device_properties(0)
    _check("MIG" not in props.name.upper())
    gpu = uuid.UUID(str(props.uuid).lower().removeprefix("gpu-"))
    _check(gpu.int > 0)
    paths = []
    for folder in (folder_paths.get_input_directory(), folder_paths.get_output_directory()):
        path = os.path.normcase(os.path.realpath(folder))
        _check(os.path.isdir(path))
        info = os.stat(path)
        paths.append((path, info.st_dev, info.st_ino))
    return {"gpu": _fingerprint(gpu.hex), "roots": _fingerprint(paths)}


def _prepare(body, job):
    """Accept only connected native Studio graphs, with one Studio output."""
    graph = body["prompt"]
    _check(isinstance(graph, dict) and 1 <= len(graph) <= 256)
    saves, links = [], {}
    for key, node in graph.items():
        _check(re.fullmatch(r"[0-9]{1,8}", key) and set(node) == {"class_type", "inputs"})
        kind, inputs = node["class_type"], node["inputs"]
        _check(kind in ALLOWED and isinstance(inputs, dict))
        links[key] = []
        for name, value in inputs.items():
            if isinstance(value, list):
                _check(len(value) == 2 and value[0] in graph and type(value[1]) is int)
                links[key].append(value[0])
            else:
                _check(isinstance(value, (int, float, str)))
            if name in WEIGHTS:
                _check(isinstance(value, str) and value.lower().endswith(".safetensors"))
                _check(not re.search(r"[:\x00-\x1f]|^[\\/]|(?:^|[\\/])\.\.(?:[\\/]|$)", value))
        if kind in MEDIA:
            path = inputs[MEDIA[kind]]
            _check(re.fullmatch(r"H3_Studio/[A-Za-z0-9_. ()-]{1,240}", path) and not path.endswith("."))
        if kind.startswith("Save"):
            prefix = inputs["filename_prefix"]
            _check(re.fullmatch(r"H3_Studio/[a-z0-9-]{1,90}-(?:text|edit|frames|omni)", prefix))
            inputs["filename_prefix"] = prefix + "-worker-" + job[:8]
            saves.append(key)
    _check(len(saves) == 1)
    seen = set()
    while saves:
        key = saves.pop()
        if key not in seen:
            seen.add(key)
            saves.extend(links[key])
    _check(len(seen) == len(graph))
    return {"prompt": graph, "prompt_id": job, "client_id": str(uuid.uuid4())}


def _stats(data):
    system, devices = data["system"], data["devices"]
    _check(len(devices) == 1 and devices[0]["type"] == "cuda" and devices[0]["index"] == 0)
    device = devices[0]
    _check(isinstance(device["name"], str))
    gpu = {"name": device["name"][:200], "type": "cuda", "index": 0}
    ram = {}
    for src, dest, field in ((device, gpu, "vram"), (system, ram, "ram")):
        for suffix in ("_total", "_free"):
            key = field + suffix
            _check(type(src[key]) is int and src[key] >= 0)
            dest[key] = src[key]
        _check(dest[field+"_total"] > 0 and dest[field+"_free"] <= dest[field+"_total"])
    return {"devices": [gpu], "system": ram}


def _history(record):
    outputs = {}
    for key, output in record["outputs"].items():
        for group in ("images", "videos", "gifs"):
            for item in output.get(group, []):
                name = item.get("filename", "")
                if (item.get("subfolder") == "H3_Studio" and item.get("type") == "output"
                        and re.fullmatch(r"[^/\\:\x00-\x1f]+", name) and name not in (".", "..")):
                    outputs.setdefault(key, {}).setdefault(group, []).append(
                        {"filename": name, "type": "output", "subfolder": "H3_Studio"})
    status = record["status"]
    messages = [[kind, {}] for kind, _ in status.get("messages", [])
                if kind in ("execution_interrupted", "execution_error")]
    return {"outputs": outputs, "status": {"messages": messages,
            "completed": bool(status["completed"]), "status_str": status["status_str"]}}


def _reply(data, code=200):
    return web.json_response(data, status=code, headers={"Cache-Control": "no-store"})


def _local(request):
    return request.remote in ("127.0.0.1", "::1", "::ffff:127.0.0.1")


def _error(message, code, retry=False):
    return _reply({"error": {"message": message}, "retry_local": retry}, code)


async def _request(session, path, body=None):
    async with session.request("GET" if body is None else "POST", path, json=body,
                               allow_redirects=False) as response:
        _check(response.status == 200)
        data = await response.json()
        _check(isinstance(data, dict))
        return data


def register():
    from server import PromptServer
    server = PromptServer.instance
    routes = server.routes
    port = os.environ.get("GENERATION_STUDIO_SECOND_PORT", "")
    worker = os.environ.get("GENERATION_STUDIO_WORKER") == "1"
    enabled = not worker and bool(re.fullmatch("[1-9][0-9]{0,4}", port)) and int(port) <= 65535
    instance = uuid.uuid4().hex
    jobs = {}
    submit_lock = asyncio.Lock()

    if worker:
        @routes.get(BASE + "/identity")
        async def identity(request):
            if not _local(request):
                raise web.HTTPNotFound()
            try:
                info = await asyncio.to_thread(_identity)
                remaining = server.prompt_queue.get_tasks_remaining()
                return _reply(dict(info, instance=instance, worker=True, idle=remaining == 0))
            except Exception:
                return _reply({"worker": False})

    def session():
        return aiohttp.ClientSession(base_url="http://127.0.0.1:" + port,
            cookie_jar=aiohttp.DummyCookieJar(), trust_env=False,
            timeout=aiohttp.ClientTimeout(total=8, connect=1.5))

    async def verify(client):
        own = await asyncio.to_thread(_identity)
        remote = await _request(client, "/api" + BASE + "/identity")
        _check(remote["worker"] is True and remote["roots"] == own["roots"])
        _check(re.fullmatch("[a-f0-9]{64}", remote["gpu"]) and remote["gpu"] != own["gpu"])
        _check(re.fullmatch("[a-f0-9]{32}", remote["instance"]) and type(remote["idle"]) is bool)
        return (remote["instance"], remote["gpu"], remote["roots"]), remote["idle"]

    @routes.get(BASE + "/worker-status")
    async def status(request):
        if enabled and _local(request) and not submit_lock.locked():
            try:
                async with session() as client:
                    _, idle = await verify(client)
                    if idle:
                        stats = _stats(await _request(client, "/api/system_stats"))
                        return _reply({"enabled": True, "stats": stats})
            except Exception:
                pass
        return _reply({"enabled": False})

    @routes.post(BASE + "/worker/prompt")
    async def prompt(request):
        if not enabled or not _local(request):
            return _error("The optional worker is disabled.", 503, True)
        job = str(uuid.uuid4())
        try:
            _check(request.content_type == "application/json")
            _check(request.content_length is not None and request.content_length <= 2_000_000)
            payload = _prepare(await request.json(), job)
        except Exception:
            return _error("This workflow requires the primary queue.", 400, True)
        async with submit_lock:
            started = False
            try:
                async with session() as client:
                    peer, idle = await verify(client)
                    if not idle:
                        return _error("The worker is busy.", 409, True)
                    started = True
                    result = await _request(client, "/api/prompt", payload)
                    _check(result["prompt_id"] == job)
                    jobs[job] = peer
                    if len(jobs) > 2048:
                        del jobs[next(iter(jobs))]
                    return _reply({"prompt_id": job})
            except Exception:
                if started:
                    return _error("Check the second ComfyUI queue before retrying.", 502)
                return _error("Worker verification failed.", 503, True)

    @routes.get(BASE + "/worker/history/{job_id}")
    @routes.post(BASE + "/worker/jobs/{job_id}/cancel")
    async def job_request(request):
        job = request.match_info["job_id"]
        if not enabled or not _local(request) or job not in jobs:
            return _error("Unknown or expired worker job.", 404)
        try:
            async with session() as client:
                peer, idle = await verify(client)
                if peer != jobs[job]:
                    return _error("The worker instance has changed.", 404)
                if request.method == "POST":
                    data = await _request(client, "/api/jobs/" + job + "/cancel", {})
                    return _reply({"cancelled": data.get("cancelled") is True})
                data = await _request(client, "/api/history/" + job)
                if job in data:
                    return _reply({job: _history(data[job])})
                if idle:
                    return _error("Worker job is no longer available.", 404)
                return _reply({})
        except Exception:
            return _error("Cannot confirm the worker connection.", 503)
