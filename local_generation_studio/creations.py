"""List Studio outputs. Only the full library requests the complete index."""
import asyncio
import heapq
import os
import stat

FOLDER = "H3_Studio"
IMAGES = {".png", ".jpg", ".jpeg", ".webp", ".gif", ".avif", ".bmp", ".tif", ".tiff"}
VIDEOS = {".mp4", ".webm", ".mov", ".mkv", ".m4v", ".avi"}


def _plain(info, test):
    return test(info.st_mode) and not (getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT)


def _recent(full=False):
    import folder_paths
    output = folder_paths.get_output_directory()
    directory = os.path.join(output, FOLDER)
    recent, total = [], 0
    try:
        if not all(_plain(os.lstat(p), stat.S_ISDIR) for p in (output, directory)):
            return {"items": [], "total": 0}
        with os.scandir(directory) as entries:
            for entry in entries:
                suffix = os.path.splitext(entry.name)[1].lower()
                if suffix not in IMAGES and suffix not in VIDEOS:
                    continue
                try:
                    info = entry.stat(follow_symlinks=False)
                except OSError:
                    continue
                if not _plain(info, stat.S_ISREG):
                    continue
                total += 1
                row = (info.st_mtime_ns, entry.name, "video" if suffix in VIDEOS else "image")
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


def register():
    from aiohttp import web
    from server import PromptServer
    lock = asyncio.Lock()

    @PromptServer.instance.routes.get("/generation-studio/creations")
    async def creations(request):
        async with lock:
            result = await asyncio.to_thread(_recent, request.query.get("all") == "1")
        return web.json_response(result, headers={"Cache-Control": "no-store"})
