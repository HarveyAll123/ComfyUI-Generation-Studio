"""List Studio outputs. Only the full library requests the complete index."""
import asyncio
import heapq
import json
import os
import re
import stat

FOLDER = "H3_Studio"
IMAGES = {".png", ".jpg", ".jpeg", ".webp", ".gif", ".avif", ".bmp", ".tif", ".tiff"}
AUDIO = {".wav", ".flac", ".mp3", ".ogg", ".aac", ".m4a", ".opus"}
VIDEOS = {".mp4", ".webm", ".mov", ".mkv", ".m4v", ".avi"}
LOOPBACK = {"127.0.0.1", "::1", "::ffff:127.0.0.1"}
MAX_PROMPT = 2 * 1024 * 1024
# SaveImageAdvanced omits the final underscore that SaveImage and SaveVideo use.
STUDIO_FILE = re.compile(r"([A-Za-z0-9][A-Za-z0-9_-]{0,190})_[0-9]{5,12}_?\.(png|mp4|mov|webm)", re.ASCII | re.I)


def _library_directory():
    import folder_paths
    return os.path.abspath(os.path.join(folder_paths.get_output_directory(), FOLDER))


def _plain(info, test):
    return test(info.st_mode) and not (getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT)


def _recent(full=False):
    directory = _library_directory()
    output = os.path.dirname(directory)
    recent, total = [], 0
    try:
        if not all(_plain(os.lstat(p), stat.S_ISDIR) for p in (output, directory)):
            return {"items": [], "total": 0}
        with os.scandir(directory) as entries:
            for entry in entries:
                suffix = os.path.splitext(entry.name)[1].lower()
                if suffix not in IMAGES and suffix not in VIDEOS and not (full and suffix in AUDIO):
                    continue
                try:
                    info = entry.stat(follow_symlinks=False)
                except OSError:
                    continue
                if not _plain(info, stat.S_ISREG):
                    continue
                total += 1
                row = (info.st_mtime_ns, entry.name, "video" if suffix in VIDEOS else "audio" if suffix in AUDIO else "image")
                if full:
                    recent.append(row)
                elif len(recent) < 250:
                    heapq.heappush(recent, row)
                else:
                    heapq.heappushpop(recent, row)
    except OSError:
        pass
    return {"total": total, "items": [
        {"filename": name, "subfolder": FOLDER, "kind": kind, "modified": ns // 1_000_000}
        for ns, name, kind in sorted(recent, reverse=True)
    ]}


def _embedded_prompt(stream, extension):
    if extension == "png":
        from PIL import Image
        # ComfyUI puts its text chunks before IDAT. Do not load the pixels.
        with Image.open(stream, formats=("PNG",)) as image:
            return image.info.get("prompt")
    import av
    # Supply the already checked file handle and a fixed container format.
    with av.open(stream, mode="r", format=extension) as video:
        return video.metadata.get("prompt") or video.metadata.get("PROMPT")


def _library_metadata(filename):
    match = STUDIO_FILE.fullmatch(filename) if isinstance(filename, str) else None
    if not match:
        return {}
    prefix, extension = match.group(1), match.group(2).lower()
    directory = _library_directory()
    path = os.path.join(directory, filename)
    try:
        if not all(_plain(os.lstat(p), stat.S_ISDIR) for p in (os.path.dirname(directory), directory)):
            return {}
        info = os.lstat(path)
        if not _plain(info, stat.S_ISREG):
            return {}
        with open(path, "rb") as stream:
            if not os.path.samestat(info, os.fstat(stream.fileno())):
                return {}
            prompt = _embedded_prompt(stream, extension)
        if (not isinstance(prompt, str) or len(prompt) >= MAX_PROMPT
                or len(prompt.encode("utf-8")) >= MAX_PROMPT):
            return {}
        graph = json.loads(prompt)
        if not isinstance(graph, dict) or not 1 <= len(graph) <= 2048:
            return {}
        save_types = {"SaveImage", "SaveImageAdvanced"} if extension == "png" else {"SaveVideo"}
        matches = []
        for node_id, node in graph.items():
            if (not re.fullmatch(r"[0-9]{1,16}", node_id) or not isinstance(node, dict)
                    or not isinstance(node.get("inputs"), dict) or not isinstance(node.get("class_type"), str)):
                return {}
            if node["class_type"] in save_types and node["inputs"].get("filename_prefix") == f"{FOLDER}/{prefix}":
                matches.append(node_id)
        if len(matches) != 1:
            return {}
        # Avoid returning non-JSON numbers accepted by Python's permissive parser.
        json.dumps(graph, allow_nan=False)
        return {"graph": graph, "saveNodeId": matches[0]}
    except Exception:
        # The output can be moved, incomplete, corrupt or lack a metadata reader.
        return {}


def register():
    from aiohttp import web
    from server import PromptServer
    lock = asyncio.Lock()

    @PromptServer.instance.routes.get("/generation-studio/library-folder")
    async def library_folder(request):
        # Local read-only lookup. The desktop host opens this fixed directory.
        if request.remote not in LOOPBACK:
            raise web.HTTPForbidden()
        return web.json_response({"directory": _library_directory()}, headers={"Cache-Control": "no-store"})

    @PromptServer.instance.routes.get("/generation-studio/library-metadata")
    async def library_metadata(request):
        if request.remote not in LOOPBACK:
            raise web.HTTPForbidden()
        async with lock:
            result = await asyncio.to_thread(_library_metadata, request.query.get("filename"))
        return web.json_response(result, headers={"Cache-Control": "no-store"})

    @PromptServer.instance.routes.get("/generation-studio/creations")
    async def creations(request):
        async with lock:
            result = await asyncio.to_thread(_recent, request.query.get("all") == "1")
        return web.json_response(result, headers={"Cache-Control": "no-store"})
