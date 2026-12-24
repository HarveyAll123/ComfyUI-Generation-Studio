"""Local Director editing. Read Studio outputs, write new files, never replace originals."""
import asyncio
import json
import math
from itertools import chain
import os
from pathlib import Path
import re
import stat
from uuid import uuid4

from .creations import AUDIO, IMAGES, VIDEOS, LOOPBACK, FOLDER, _plain, _library_directory

FPS, RATE = 24, 48000
MAX_SECONDS = 600
KINDS = {"image": IMAGES, "video": VIDEOS, "audio": AUDIO}


def plain_folder(path):
    path = Path(path)
    if not all(_plain(p.lstat(), stat.S_ISDIR) for p in (path.parent, path)):
        raise ValueError("Use the regular Studio input and output folders.")
    return path


def source(name, kind):
    if not isinstance(name, str) or not re.fullmatch(r"[A-Za-z0-9][\w. ()-]{0,240}", name) or ".." in name:
        raise ValueError("Choose a saved Studio output.")
    path = plain_folder(_library_directory()) / name
    if path.suffix.lower() not in KINDS[kind] or not _plain(path.lstat(), stat.S_ISREG):
        raise ValueError("Unsupported clip or missing original.")
    return path


def bounded(value, low, high):
    if type(value) not in (int, float) or not math.isfinite(value) or not low <= value <= high:
        raise ValueError("Review durations, transitions, volume and trim points.")
    return value


def timeline(entries):
    if not isinstance(entries, list) or not 1 <= len(entries) <= 120:
        raise ValueError("Choose between 1 and 120 saved clips.")
    clips, end, previous, audio_length = [], 0, 0, 0
    for item in entries:
        if not isinstance(item, dict) or item.get("kind") not in KINDS:
            raise ValueError("Invalid timeline clip.")
        kind = item["kind"]
        path = source(item.get("filename"), kind)
        length = math.floor(FPS * bounded(item.get("duration"), .05, MAX_SECONDS) + .5)
        trim = bounded(item.get("trim", 0), 0, MAX_SECONDS)
        fade = math.floor(FPS * bounded(item.get("fade", 0), 0, 2) + .5)
        if kind == "audio":
            start = math.floor(FPS * bounded(item.get("position", 0), 0, MAX_SECONDS) + .5)
            fade = 0
        else:
            if not end:
                fade = 0
            if fade and (fade >= previous or fade >= length):
                raise ValueError("Shorten the dissolve or extend the adjacent shots.")
            start = end - fade
            end = start + length
            previous = length - fade
        gain = bounded(item.get("volume", 1), 0, 2)
        clips.append((path, kind, start, length, trim, fade, gain))
        audio_length += length if kind == "audio" else 0
        if end > FPS * MAX_SECONDS or audio_length > FPS * MAX_SECONDS * 4:
            raise ValueError("Export in shorter sections of up to ten minutes.")
    if not end:
        raise ValueError("Add a visual shot first. Download individual audio in Audio.")
    if any(s >= end for _, k, s, *_ in clips if k == "audio"):
        raise ValueError("An audio track starts after the picture ends.")
    return clips, end


def picture(path, kind, at=0, tail=False):
    if kind == "image":
        from PIL import Image, ImageOps
        with Image.open(path) as image:
            if image.width * image.height > 36_000_000:
                raise ValueError("Choose a smaller still image.")
            return ImageOps.exif_transpose(image).convert("RGB")
    import av
    result = None
    with path.open("rb") as raw, av.open(raw, format=container(path)) as stream:
        video = stream.streams.video[0]
        if video.width * video.height > 16_800_000:
            raise ValueError("Choose a smaller clip.")
        for frame in stream.decode(video):
            if result is not None and (frame.time or 0) >= at > 0:
                break
            result = frame
            if not tail and not at:
                break
            if (frame.time or 0) > MAX_SECONDS:
                break
        if result is None:
            raise ValueError("No usable video frame.")
        return result.to_image()


def container(path):
    suffix = path.suffix.lower()[1:]
    return {"mp4": "mov", "m4a": "mov", "m4v": "mov", "webm": "matroska",
            "mkv": "matroska", "opus": "ogg"}.get(suffix, suffix)


def extract(item):
    import folder_paths
    kind = item.get("kind")
    if kind not in ("image", "video"):
        raise ValueError("Choose an image or a clip.")
    image = picture(source(item.get("filename"), kind), kind,
                    bounded(item.get("end", 0), 0, MAX_SECONDS), True)
    folder = Path(folder_paths.get_input_directory()) / FOLDER
    folder.mkdir(exist_ok=True)
    name = "frame-" + uuid4().hex + ".png"
    with (plain_folder(folder) / name).open("xb") as output:
        image.save(output, format="PNG")
    return dict(path=FOLDER + "/" + name, name=name, type="image", width=image.width, height=image.height)


def visual_frames(path, kind, length, trim, size):
    import av
    from PIL import ImageOps
    if kind == "image":
        image = ImageOps.pad(picture(path, kind), size, color="black")
        for _ in range(length):
            yield image
        return
    with path.open("rb") as raw, av.open(raw, format=container(path)) as stream:
        video = stream.streams.video[0]
        if video.width * video.height > 16_800_000:
            raise ValueError("Choose a smaller clip.")
        frames = iter(stream.decode(video))
        current = next(frames, None)
        if current is None:
            raise ValueError("An empty video cannot be exported.")
        upcoming = next(frames, None)
        scaled = None
        for n in range(length):
            at = trim + n / FPS
            while upcoming is not None and (upcoming.time or 0) <= at:
                current, upcoming, scaled = upcoming, next(frames, None), None
            if not upcoming and at > (current.time or 0) + .25:
                raise ValueError("Trim exceeds the original clip length. Shorten the shot.")
            if scaled is None:
                scaled = ImageOps.pad(current.to_image(), size, color="black")
            yield scaled


def joined(clips, size):
    from PIL import Image
    visuals = [c for c in clips if c[1] != "audio"]
    pending = []
    for i, (path, kind, _, length, trim, fade, _) in enumerate(visuals):
        reserve = visuals[i + 1][5] if i + 1 < len(visuals) else 0
        held = []
        for n, image in enumerate(visual_frames(path, kind, length, trim, size)):
            if n < fade:
                image = Image.blend(pending[n], image, (n + 1) / (fade + 1))
            if n >= length - reserve:
                held.append(image)
            else:
                yield image
        pending = held


def mix(clips, end):
    # Only reuse existing audio samples. No generated soundtrack.
    import av
    import numpy as np
    tracks = None
    for path, kind, start, length, trim, fade, gain in clips:
        pos, limit = start * RATE // FPS, min(end, start + length) * RATE // FPS
        if fade:
            f = fade * RATE // FPS
            ramp = np.linspace(0, 1, f, dtype=np.float32)
            if tracks is not None:
                tracks[:, pos:pos+f] *= 1 - ramp
        if kind == "image" or not gain:
            continue
        with path.open("rb") as raw, av.open(raw, format=container(path)) as stream:
            if not stream.streams.audio:
                continue
            if tracks is None:
                tracks = np.zeros((2, end * RATE // FPS), dtype=np.float32)
            resample = av.AudioResampler(format="fltp", layout="stereo", rate=RATE)
            skip = round(trim * RATE)
            for packet in chain(stream.decode(audio=0), (None,)):
                for frame in resample.resample(packet):
                    offset = min(skip, frame.samples)
                    skip -= offset
                    count = min(frame.samples - offset, limit - pos)
                    if count <= 0:
                        continue
                    data = frame.to_ndarray()[:, offset:offset+count] * gain
                    if fade:
                        a = pos - start * RATE // FPS
                        b = min(f, a + count)
                        if a < b:
                            data[:, :b-a] *= ramp[a:b]
                    tracks[:, pos:pos+count] += data
                    pos += count
                if pos >= limit:
                    break
    if tracks is not None:
        return np.clip(tracks, -1, 1, out=tracks)


def export(data):
    import av
    from fractions import Fraction
    clips, end = timeline(data.get("clips"))
    preview = data.get("preview") is True
    ratio = data.get("ratio", "16:9")
    width, height = {"16:9": (1920, 1080), "9:16": (1080, 1920), "1:1": (1080, 1080)}[ratio]
    if preview:
        width, height = width // 3, height // 3
    root = plain_folder(_library_directory())
    name = ("preview-" if preview else "film-") + uuid4().hex + ".mp4"
    temp = root / (name + ".part")
    audio = mix(sorted(clips, key=lambda c: c[1] == "audio"), end)
    try:
        with temp.open("xb") as raw, av.open(raw, mode="w", format="mp4") as output:
            video = output.add_stream("libx264", rate=FPS)
            video.width, video.height, video.pix_fmt = width, height, "yuv420p"
            video.thread_count = 2
            video.options = {"crf": "26" if preview else "17", "preset": "veryfast"}
            if audio is not None:
                sound = output.add_stream("aac", rate=RATE)
                sound.layout, sound.bit_rate = "stereo", 192000
            for i, image in enumerate(joined(clips, (width, height))):
                frame = av.VideoFrame.from_image(image)
                frame.pts, frame.time_base = i, Fraction(1, FPS)
                for packet in video.encode(frame):
                    output.mux(packet)
                if audio is not None:
                    pos = i * RATE // FPS
                    sample = av.AudioFrame.from_ndarray(audio[:, pos:pos+RATE//FPS].copy(), format="fltp", layout="stereo")
                    sample.sample_rate, sample.pts, sample.time_base = RATE, pos, Fraction(1, RATE)
                    for packet in sound.encode(sample):
                        output.mux(packet)
            for track in ([video, sound] if audio is not None else [video]):
                for packet in track.encode():
                    output.mux(packet)
        temp.rename(root / name)
    finally:
        temp.unlink(missing_ok=True)
    return dict(filename=name, subfolder=FOLDER, seconds=end / FPS)


def project_file(data):
    """Write a metadata-only copy to the fixed Library for the native download handler."""
    if data.get("schema") != "studio-project-1" or not isinstance(data.get("scenes"), list):
        raise ValueError("Invalid project.")
    encoded = json.dumps(data, ensure_ascii=False, allow_nan=False, indent=2).encode()
    Path(_library_directory()).mkdir(exist_ok=True)
    folder = plain_folder(_library_directory())
    name = "project-" + uuid4().hex + ".json"
    with (folder / name).open("xb") as handle:
        handle.write(encoded)
    return dict(filename=name, subfolder=FOLDER)


def register():
    from aiohttp import web
    from server import PromptServer
    lock = asyncio.Lock()

    @PromptServer.instance.routes.post("/generation-studio/director/{action}")
    async def handle(request):
        host = request.host
        if (request.remote not in LOOPBACK or request.headers.get("X-Studio-Director") != "1"
                or request.headers.get("Origin") not in ("http://" + host, "https://" + host)
                or not re.fullmatch(r"(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?", host)
                or request.content_type != "application/json"):
            raise web.HTTPForbidden()
        action = {"frame": extract, "export": export, "project": project_file}.get(request.match_info["action"])
        if not action or not request.content_length or request.content_length > (2_000_000 if action is project_file else 128000):
            raise web.HTTPBadRequest()
        async with lock:
            try:
                body = await request.json()
                if not isinstance(body, dict):
                    raise ValueError("Choose saved shots first.")
                result = await asyncio.to_thread(action, body)
                return web.json_response(result)
            except (KeyError, IndexError, TypeError, OSError, ImportError, ValueError) as exc:
                message = str(exc) if type(exc) is ValueError else "Check the original files, disk space and PyAV codecs."
                return web.json_response({"error": message}, status=400)

