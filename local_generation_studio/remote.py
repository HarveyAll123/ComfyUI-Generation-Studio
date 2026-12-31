"""Opt-in, separate HTTPS companion for trusted phones. No remote ComfyUI routes."""
import asyncio
import base64
import datetime
from fractions import Fraction
import gzip
import hashlib
import io
import ipaddress
import json
import math
import os
from pathlib import Path
import re
import secrets
import ssl
import stat
import tempfile
import time
from urllib.parse import urlsplit

from aiohttp import web

PORT = 8643
MAX_UPLOAD = 24 * 1024 ** 2
NETWORKS = tuple(ipaddress.ip_network(net) for net in (
    "10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "100.64.0.0/10"))
COOKIE = "__Host-studio-remote"
STATIC = Path(__file__).parent / "web"
PAGE = """<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="theme-color" content="#101113"><title>Studio Remote</title>
<meta name="apple-mobile-web-app-capable" content="yes">
<link rel="manifest" href="/manifest.webmanifest"><link rel="apple-touch-icon" href="/icon-192.png">
<link rel="stylesheet" href="/remote.css"></head>
<body class="sr-mobile"><div id="studioPhone"></div>
<script type="module" src="/remote.mjs"></script></body></html>"""
WORKER = """self.addEventListener('notificationclick',event=>{
  event.notification.close();
  event.waitUntil((async()=>{
    const windows=await self.clients.matchAll({type:'window',includeUncontrolled:true});
    if(windows.length)return windows[0].focus();
    return self.clients.openWindow('/');
  })());
});"""


def _require(condition, status=web.HTTPBadRequest):
    if not condition:
        raise status()


def _allowed(address):
    try:
        ip = ipaddress.ip_address(address)
        return any(ip in net for net in NETWORKS)
    except ValueError:
        return False


def _interfaces():
    import psutil
    return [{"name": name, "ip": addr.address} for name, addresses in psutil.net_if_addrs().items()
            for addr in addresses if _allowed(addr.address)]


def _local(request):
    # Custom header and exact loopback origin protect desktop controls from other sites.
    url = urlsplit(request.headers.get("Origin", ""))
    return (request.remote in {"127.0.0.1", "::1", "::ffff:127.0.0.1"}
            and request.headers.get("X-Studio-Remote") == "1"
            and url.scheme in ("http", "https") and url.hostname in ("127.0.0.1", "localhost", "::1")
            and url.netloc == request.host)


def _plain(path, predicate):
    info = os.lstat(path)
    return (predicate(info.st_mode) and (not stat.S_ISREG(info.st_mode) or info.st_nlink == 1)
            and not getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT)


def _base():
    import folder_paths
    build = hashlib.sha256(os.fsencode(os.path.realpath(folder_paths.get_user_directory()))).hexdigest()[:16]
    return Path.home() / (".generation-studio-remote-" + build)


def _store(path, raw):
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    _require(_plain(path.parent, stat.S_ISDIR))
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as f:
        tmp = Path(f.name)
        f.write(raw)
    try:
        os.replace(tmp, path)
    finally:
        tmp.unlink(missing_ok=True)


def _tls(root, host):
    # Keep a per-address local identity. The phone displays the same URL after restart.
    from cryptography import x509
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import ec
    path = root / ("local-" + host + ".pem")
    now = datetime.datetime.now(datetime.timezone.utc)
    cert = x509.load_pem_x509_certificate(path.read_bytes()) if path.exists() else None
    if cert is not None and not hasattr(cert,"not_valid_after_utc"):
        raise ImportError("Upgrade cryptography to 42 or newer")
    if cert is None or cert.not_valid_after_utc <= now:
        key = ec.generate_private_key(ec.SECP256R1())
        name = x509.Name([x509.NameAttribute(x509.oid.NameOID.COMMON_NAME, "Studio Remote")])
        cert = (x509.CertificateBuilder().subject_name(name).issuer_name(name)
                .public_key(key.public_key()).serial_number(x509.random_serial_number())
                .not_valid_before(now - datetime.timedelta(minutes=5))
                .not_valid_after(now + datetime.timedelta(days=365))
                .add_extension(x509.SubjectAlternativeName([x509.IPAddress(ipaddress.ip_address(host))]), False)
                .sign(key, hashes.SHA256()))
        _store(path, cert.public_bytes(serialization.Encoding.PEM) + key.private_bytes(
            serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()))
    ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    ctx.minimum_version = ssl.TLSVersion.TLSv1_2
    ctx.load_cert_chain(path)
    return ctx, cert.fingerprint(hashes.SHA256()).hex(":").upper()


def _qr(value):
    try:
        try:
            import qrcode
            stream = io.BytesIO()
            qrcode.make(value).save(stream, format="PNG")
            data = stream.getvalue()
        except ImportError:
            import cv2
            matrix = cv2.QRCodeEncoder_create().encode(value)
            matrix = cv2.copyMakeBorder(matrix, 4, 4, 4, 4, cv2.BORDER_CONSTANT, value=255)
            data = cv2.imencode(".png", cv2.resize(matrix, None, fx=6, fy=6, interpolation=cv2.INTER_NEAREST))[1]
        return "data:image/png;base64," + base64.b64encode(data).decode("ascii")
    except Exception:
        return ""  # The URL and manual pairing code are always available.


def _reference(raw, mime):
    if mime in ("image/png", "image/jpeg", "image/webp"):
        from PIL import Image
        with Image.open(io.BytesIO(raw), formats=("JPEG", "PNG", "WEBP")) as image:
            width, height = image.size
            _require(width * height <= 16_777_216 and not getattr(image, "is_animated", False))
            ext = {"JPEG": "jpg", "PNG": "png", "WEBP": "webp"}[image.format]
            image.verify()
        return ext, dict(type="image", width=width, height=height)
    if mime in ("audio/wav", "audio/x-wav", "audio/wave"):
        import wave
        with wave.open(io.BytesIO(raw)) as sound:
            _require(sound.getframerate() > 0 and 0 < sound.getnchannels() <= 2)
            duration = sound.getnframes() / sound.getframerate()
            _require(2 <= duration <= 15)
        return "wav", dict(type="audio", duration=duration)
    _require(mime == "video/mp4" and raw[4:8] == b"ftyp")
    import av
    with av.open(io.BytesIO(raw), format="mov", options={"enable_drefs": "0", "use_absolute_path": "0"}) as video:
        _require(len(video.streams.video) == 1 and video.duration)
        stream = video.streams.video[0]
        duration = video.duration / 1_000_000
        _require(2 <= duration <= 15 and stream.codec_context.name == "h264"
                 and 0 < stream.width * stream.height <= 2_100_000 and 0 < stream.frames <= 480)
        return "mp4", dict(type="video", width=stream.width, height=stream.height,
                           duration=duration, sound=False)


def _folder(folder, create=False):
    root = Path(folder)
    _require(_plain(root, stat.S_ISDIR), web.HTTPForbidden)
    path = root / "H3_Studio"
    if create:
        path.mkdir(exist_ok=True)
    _require(_plain(path, stat.S_ISDIR), web.HTTPForbidden)
    return path


def _save_upload(folder, raw, mime):
    ext, ref = _reference(raw, mime)
    name = "phone-" + secrets.token_hex(16) + "." + ext
    dest = _folder(folder, True) / name
    with dest.open("xb") as f:
        f.write(raw)
    return dict(ref, name=name, path="H3_Studio/" + name)


def _output(folder, file):
    name = file.get("filename", "")
    _require(file.get("subfolder") == "H3_Studio" and isinstance(name, str)
             and re.fullmatch(r"[\w-][\w-]{0,200}\.(png|jpg|jpeg|webp|mp4|webm|mov|wav|flac|mp3|ogg|opus)", name, re.ASCII | re.I),
             web.HTTPNotFound)
    path = _folder(folder) / name
    _require(_plain(path, stat.S_ISREG), web.HTTPNotFound)
    return path


def _library_reference(output_dir, input_dir, record, cached):
    # A Library ID represents one specific output. Check the open file, so a
    # replacement between listing, selecting and sending will not be imported.
    try:
        source = _output(output_dir, record["file"])
        mime = {".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg",
                ".webp": "image/webp", ".mp4": "video/mp4", ".wav": "audio/wav"}.get(source.suffix.lower())
        _require(mime and 0 < record["size"] <= MAX_UPLOAD, web.HTTPUnsupportedMediaType)
        with source.open("rb") as stream:
            def verify():
                info = os.fstat(stream.fileno())
                _require(stat.S_ISREG(info.st_mode) and info.st_nlink == 1 and (info.st_size, info.st_mtime_ns) ==
                         (record["size"], record["stamp"]), web.HTTPNotFound)
            verify()
            if cached:
                return None
            raw = stream.read(record["size"] + 1)
            verify()
            _require(len(raw) == record["size"], web.HTTPNotFound)
    except OSError:
        raise web.HTTPNotFound() from None
    try:
        return _save_upload(input_dir, raw, mime)
    except Exception:
        raise web.HTTPUnsupportedMediaType() from None


def _digest(token):
    return hashlib.sha256(token.encode()).hexdigest()


def _draft_script():
    # Bundle the same pure parsers as desktop. No extra HTTP round trips or
    # general-purpose module serving on the paired phone's listener.
    modules = ("reference-tags", "edit-size", "prompt-time", "chat-intent",
               "chat-render-settings", "phone-draft")
    parts = ["const phoneDraftPlan=(()=>{"]
    for name in modules:
        source = (STATIC / (name + ".mjs")).read_text(encoding="utf8")
        exports = ",".join(re.findall(r"^export (?:const|function) (\w+)", source, re.M))
        source = re.sub(r"^import [^\n]+;\n", "", source, flags=re.M)
        source = re.sub(r"^export ", "", source, flags=re.M)
        parts.append("const {" + exports + "}=(()=>{\n" + source + "\nreturn {" + exports + "};})();")
    parts.append("return phoneDraftPlan;})();")
    return "\n".join(parts)


def _mobile_script():
    # The already-installed Android client allows only /remote.mjs. Serve the
    # same modules to both native clients without adding a generic file route.
    parts = [_draft_script(), (STATIC / "remote.mjs").read_text(encoding="utf8")]
    for module, name in (("phone-chat", "mountPhoneChat"), ("phone-director", "mountPhoneDirector"),
                         ("phone-controls", "mountPhoneControls")):
        source = (STATIC / (module + ".mjs")).read_text(encoding="utf8")
        if module == "phone-chat":
            markup = (STATIC / "chat-markdown.mjs").read_text(encoding="utf8")
            source = re.sub(r"^import \{markdownBody,copyText\} from '\./chat-markdown\.mjs[^']*';",
                            lambda _: re.sub(r"^export ", "", markup, flags=re.M), source, count=1)
        parts.append(f"function {name}(root,api){{\n" +
                     source.replace("export function " + name, "function " + name) +
                     f"\nreturn {name}(root,api);\n}}")
    return "\n".join(parts).encode("utf8")


def _library_page(directory, body):
    kind, order, offset = body.get("kind", "all"), body.get("sort", "new"), body.get("offset", 0)
    search = body.get("search", "")
    _require(isinstance(search, str) and len(search) <= 128 and type(offset) is int and offset >= 0)
    _require(kind in ("image", "video", "audio", "all") and order in ("new", "old", "az", "za"))
    try:
        folder = _folder(directory)
    except FileNotFoundError:
        return [], 0
    rows = []
    with os.scandir(folder) as entries:
        for entry in entries:
            if search.casefold() not in entry.name.casefold():
                continue
            file = {"filename": entry.name, "subfolder": "H3_Studio"}
            try:
                path = _output(directory, file)
                info = entry.stat(follow_symlinks=False)
            except (OSError, web.HTTPException):
                continue
            media = ("video" if path.suffix.lower() in (".mp4", ".mov", ".webm") else
                     "image" if path.suffix.lower() in (".png", ".jpg", ".jpeg", ".webp") else "audio")
            if kind in ("all", media) and info.st_size:
                rows.append(dict(file=file, kind=media, size=info.st_size, time=info.st_mtime_ns // 1000000,
                                 stamp=info.st_mtime_ns))
    rows.sort(key=lambda r: (r["stamp"] if order in ("new", "old") else 0,
                             r["file"]["filename"].casefold()), reverse=order in ("new", "za"))
    return rows[offset:offset+20], len(rows)


def _chat_output(record):
    import folder_paths
    try:
        path = _output(folder_paths.get_output_directory(), record["file"])
        info = path.lstat()
    except OSError:
        raise web.HTTPNotFound() from None
    _require((info.st_size, info.st_mtime_ns) == (record["size"], record["stamp"]), web.HTTPNotFound)
    _require(0 < info.st_size <= 96 * 1024 * 1024, web.HTTPBadRequest)
    return dict(library=True, name=path.name, type=record["kind"], size=info.st_size,
                stamp=str(info.st_mtime_ns))


def _read_chat_output(directory, ref):
    # Read only the generation that was selected. The phone never supplies
    # a filename. This second check covers waiting for desktop Chat to poll.
    try:
        source = _output(directory, dict(filename=ref.get("name"), subfolder="H3_Studio"))
        with source.open("rb") as stream:
            def verify():
                info = os.fstat(stream.fileno())
                _require(stat.S_ISREG(info.st_mode) and info.st_nlink == 1 and
                         0 < info.st_size <= 96 * 1024 * 1024 and info.st_size == ref.get("size")
                         and str(info.st_mtime_ns) == ref.get("stamp"), web.HTTPNotFound)
                return info.st_size
            size = verify()
            raw = stream.read(size + 1)
            _require(verify() == len(raw), web.HTTPNotFound)
            return raw
    except OSError:
        raise web.HTTPNotFound() from None


def _workspace_request(area, data, uploads, library=None):
    _require(isinstance(data, dict) and len(data) <= 36)
    chat = area == "chat"
    actions = ("state", "send", "rename", "autoTitle", "hide", "restore", "delete", "model", "preview",
               "edit", "regenerate") if chat else (
        "state", "new", "choose", "project", "add", "edit", "move", "duplicate", "remove",
        "review", "queue", "pause", "resume", "cancel", "preview", "export", "restore", "previewTag")
    _require(data.get("action") in actions)
    strings = ("action thread text title model sound" if chat else
               "action project shot revision title brief continuity ratio kind model mode prompt direction "
               "dialogue sound transition scope approval").split()
    flags = ("visual", "hidden", "confirmDelete") if chat else ("selected", "pin", "audio", "random")
    numbers = () if chat else ("seconds", "trim", "tail", "fade", "position", "volume", "seed",
                               "flashSteps", "offset", "version")
    out = {}
    for field, value in data.items():
        if chat and field == "turn" and data["action"] in ("edit", "regenerate", "preview"):
            _require(isinstance(value, str) and re.fullmatch(
                r"turn-[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}", value))
            out[field] = value
            continue
        if field == "tag" and data["action"] == ("preview" if chat else "previewTag"):
            _require(isinstance(value, str) and re.fullmatch(r"@(Image|Video|Audio)-[1-9][0-9]{0,5}", value))
            out[field] = value
            continue
        if field == "labels" and data["action"] in ("send", "edit", "add"):
            # Display metadata only. Upload lookup still uses opaque IDs.
            _require(isinstance(value, list) and isinstance(data.get("refs"), list)
                     and len(value) == len(data["refs"]) <= (9 if chat else 16)
                     and all(isinstance(s, str) and 0 < len(s) <= 140
                             and not re.search(r"[\\/\x00-\x1f]", s) for s in value))
            out[field] = value
            continue
        if field == "refs":
            _require(data["action"] in ("send", "edit", "add") and isinstance(value, list)
                     and len(value) <= (9 if chat else 16)
                     and all(isinstance(item, str) and (item in uploads or
                             (chat and library and item in library)) for item in value))
            out[field] = [uploads[item] if item in uploads else _chat_output(library[item]) for item in value]
            continue
        if field in strings:
            _require(isinstance(value, str) and len(value) <= (4000 if chat else 12000))
        elif field in flags:
            _require(type(value) is bool)
        elif field in numbers:
            _require(type(value) in (int, float) and abs(value) <= 9007199254740991 and math.isfinite(value))
        else:
            raise web.HTTPBadRequest()
        out[field] = value
    if chat:
        action = out["action"]
        if action == "preview":
            _require("tag" in out and out.keys() <= {"action", "thread", "hidden", "tag", "turn"})
        if action in ("edit", "regenerate"):
            fields = {"action", "thread", "hidden", "turn"}
            if action == "edit":
                fields.add("text")
                _require(out.get("text", "").strip())
            _require("turn" in out and out.keys() <= fields)
        if action in ("rename", "autoTitle", "hide", "restore", "delete", "preview", "edit", "regenerate"):
            _require(re.fullmatch(r"[A-Za-z0-9:_-]{1,96}", out.get("thread", "")))
        if action in ("hide", "restore"):
            _require(out.get("hidden", False) == (action == "restore"))
        if action == "delete":
            _require(out.get("confirmDelete") is True)
        else:
            _require("confirmDelete" not in out)
    if not chat and out["action"] == "previewTag":
        _require(out.keys() == {"action", "project", "shot", "revision", "tag"})
        _require(all(re.fullmatch(r"[A-Za-z0-9:_-]{1,96}", out[k]) for k in ("project", "shot", "revision")))
    if chat and out["action"] == "send":
        _require(out.get("text", "").strip() and out.get("sound", "off") in
                 ("off", "native", "speech", "sounds", "both", "levels"))
    return out


def _phone_options(body, model, kind, mode):
    options = body.get("options", {})
    _require(isinstance(options, dict))
    allowed = {"seed": lambda v: type(v) is int and 0 <= v < 10**15}
    if kind == "audio":
        allowed["format"] = lambda v: v in ("flac", "mp3", "opus") and v in model.get("formats", [])
    elif kind == "video":
        if model["id"] in ("h3", "hyperflow", "pika", "ltx-2.5"):
            allowed["draft"] = lambda v: type(v) is bool
        if model["id"] in ("h3", "hyperflow"):
            allowed["steps"] = lambda v: type(v) is int and v in ((4, 6, 8) if model["id"] == "hyperflow" else (16, 20, 25, 50))
    else:
        allowed["pixels"] = lambda v: type(v) is int and v in model.get("editSizes" if mode == "edit" else "sizes", [])
    _require(all(k in allowed and allowed[k](v) for k, v in options.items()))
    return options


def _thumbnail(path, kind, stamp):
    """One modest poster, stripped of metadata. Never transcode the video."""
    from PIL import Image, ImageOps
    with path.open("rb") as stream:
        info = os.fstat(stream.fileno())
        _require(stat.S_ISREG(info.st_mode) and info.st_nlink == 1 and
                 (info.st_size, info.st_mtime_ns) == stamp, web.HTTPNotFound)
        output = io.BytesIO()
        def encode(picture):
            _require(0 < picture.width * picture.height <= 24_000_000)
            picture.thumbnail((480, 480), Image.Resampling.BILINEAR)
            image = ImageOps.exif_transpose(picture).convert("RGB")
            image.info.clear()
            image.save(output, format="JPEG", quality=76)
        if kind == "image":
            with Image.open(stream, formats=("PNG", "JPEG", "WEBP")) as image:
                encode(image)
        else:
            import av
            fmt = "matroska" if path.suffix.lower() == ".webm" else "mov"
            with av.open(stream, format=fmt, options={"enable_drefs":"0", "use_absolute_path":"0",
                                                       "probesize":"1048576", "analyzeduration":"1000000"}) as video:
                track = video.streams.video[0]
                track.thread_count = 1
                _require(0 < track.width * track.height <= 8_400_000)
                for index, packet in enumerate(video.demux(track)):
                    _require(index < 64)
                    frames = packet.decode()
                    if frames:
                        frame = frames[0]
                        scale = min(1, 480 / max(frame.width, frame.height))
                        encode(frame.to_image(width=max(1,round(frame.width * scale)),
                                              height=max(1,round(frame.height * scale))))
                        break
        _require(0 < output.tell() < 256 * 1024, web.HTTPUnsupportedMediaType)
        return output.getvalue()


def _smaller_copy(path, kind):
    """A limited, CPU-only export of an existing result. Never replace the original."""
    out = io.BytesIO()
    if kind == "image":
        from PIL import Image, ImageOps
        with Image.open(path) as picture:
            _require(picture.width * picture.height <= 24_000_000)
            picture.thumbnail((1440,1440), Image.Resampling.LANCZOS)
            ImageOps.exif_transpose(picture).convert("RGB").save(out,format="JPEG",quality=86)
        return out.getvalue(), "image/jpeg", ".jpg"
    _require(kind == "video" and path.suffix.lower() == ".mp4")
    import av
    with av.open(str(path),format="mov",options={"enable_drefs":"0","use_absolute_path":"0"}) as source:
        stream = source.streams.video[0]
        stream.thread_count = 1
        rate = stream.average_rate or Fraction(24, 1)
        _require(0 < stream.width * stream.height <= 8_400_000 and 0 < rate <= 60)
        _require(source.duration and 0 < source.duration <= 31_000_000 and 0 < stream.frames <= 960)
        sound = source.streams.audio[0] if source.streams.audio else None
        # Copy existing AAC packets unchanged. Do not silently omit other soundtracks.
        _require(sound is None or sound.codec_context.name == "aac")
        with av.open(out,mode="w",format="mp4") as dest:
            target = dest.add_stream("libx264",rate=rate,options={"crf":"26","preset":"veryfast"})
            scale = min(1.0, 960 / max(stream.width, stream.height))
            target.width = max(2,round(stream.width * scale / 2) * 2)
            target.height = max(2,round(stream.height * scale / 2) * 2)
            target.pix_fmt = "yuv420p"
            target.thread_count = 1
            audio = dest.add_stream_from_template(sound) if sound is not None else None
            count = 0
            for packet in source.demux():
                if packet.stream == stream:
                    for frame in packet.decode():
                        _require(count < 960 and out.tell() < 64 * 1024**2)
                        resized = frame.reformat(width=target.width,height=target.height,format="yuv420p")
                        resized.pts = count
                        resized.time_base = 1 / rate
                        dest.mux(target.encode(resized))
                        count += 1
                elif audio is not None and packet.stream == sound and packet.dts is not None:
                    packet.stream = audio
                    dest.mux(packet)
            dest.mux(target.encode(None))
            _require(count > 0)
    return out.getvalue(), "video/mp4", ".mp4"


def _session(response, token, age):
    response.set_cookie(COOKIE, token, max_age=age, httponly=True, secure=True, samesite="Strict", path="/")
    return response


def _json(data):
    return web.json_response(data, dumps=_compact, headers={"Cache-Control": "no-store"})


def _compact(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"))


def _asset(request, data, content_type):
    # Only public, static UI bytes are compressed. The API and exact, range-
    # addressable media continue to be sent separately, without compression.
    headers = {"Vary": "Accept-Encoding"}
    for entry in request.headers.get("Accept-Encoding", "").lower().split(","):
        if re.fullmatch(r"\s*gzip\s*(?:;\s*q\s*=\s*(?:1(?:\.0*)?|0?\.\d*[1-9]\d*)\s*)?", entry):
            data = gzip.compress(data, compresslevel=4, mtime=0)
            headers["Content-Encoding"] = "gzip"
            break
    return web.Response(body=data, content_type=content_type, charset="utf-8", headers=headers)


def _revision(data):
    return hashlib.blake2s(_compact(data).encode(), digest_size=12).hexdigest()


def _snapshot(data, body):
    # State snapshots are reconstructed by the handset from this session
    # only. A digest never grants access or replaces a fresh desktop check.
    prior = body.get("known")
    if not isinstance(prior, dict):
        return _json(data)
    changed = dict(data)
    versions = {}
    for name in ("messages", "threads", "models", "references", "reservedTags", "tags", "shots", "projects"):
        if name in data:
            versions[name] = _revision(data[name])
            if prior.get(name) == versions[name]:
                del changed[name]
    changed["versions"] = versions
    return _json(changed)


async def _payload(request):
    _require(request.content_type == "application/json" and request.content_length is not None
             and 0 < request.content_length <= 262144)
    try:
        value = await request.json()
    except (ValueError, UnicodeError, RecursionError):
        raise web.HTTPBadRequest()
    _require(isinstance(value, dict))
    return value


class Remote:
    def __init__(self, root):
        self.root = root
        path = root / "devices.json"
        self.settings = json.loads(path.read_bytes()) if path.exists() else {"devices": {}, "host": "", "auto": False}
        self.runner = None
        self.setup = asyncio.Lock()
        self.upload_lock = asyncio.Lock()
        self.copy_lock = asyncio.Lock()
        self.busy = True
        self.copy_times = {}
        self.models = []
        self.queue = {}
        self.refs = {}
        self.saved_refs = {}
        self.shared = {}
        self.library_refs = {}
        self.events = {}
        self.event_cursors = {}
        self.seen_events = {}
        self.requests = {}
        self.index_lock = asyncio.Lock()
        self.owner = ""
        self.last = 0
        self.pending = None
        self.code = ""
        self.until = 0
        self.attempts = []
        self.qr = ""
        self.fingerprint = ""
        self.signal = asyncio.Event()
        self.updates = asyncio.Event()
        self.waiters = {}
        self.preview_lock = asyncio.Lock()
        self.warning = ""
        self.maintenance = None

    @property
    def devices(self):
        return self.settings["devices"]

    def _wake_phones(self):
        self.updates.set()
        self.updates = asyncio.Event()

    def save(self):
        _store(self.root / "devices.json", json.dumps(self.settings).encode())

    @property
    def url(self):
        return f"https://{self.settings['host']}:{PORT}"

    def revoke(self, identity):
        self.clear_workspace(identity)
        self.devices.pop(identity, None)
        self.refs.pop(identity, None)
        self.copy_times.pop(identity, None)
        self.queue = {k: v for k, v in self.queue.items() if v["owner"] != identity}
        self.save()

    def clear_workspace(self, identity):
        self._wake_phones()
        self.shared.pop(identity, None)
        self.saved_refs.pop(identity, None)
        self.events.pop(identity, None)
        self.event_cursors.pop(identity, None)
        # Basic uploads remain available, but PC Library selections require a grant.
        for key in self.library_refs.pop(identity, {}).values():
            self.refs.get(identity, {}).pop(key, None)
        for ticket, (device, future, _) in list(self.requests.items()):
            if device == identity:
                self.requests.pop(ticket, None)
                if not future.done():
                    future.set_result(None)

    def workspace(self, device, revision=None):
        record = self.devices.get(device)
        _require(record and record.get("workspace") is True and
                 (revision is None or revision == record.get("revision", 0)), web.HTTPForbidden)
        return record.get("revision", 0)

    def grant(self, device, allow):
        _require(isinstance(device, str) and device in self.devices and type(allow) is bool)
        record = self.devices[device]
        self.clear_workspace(device)
        record.update(workspace=allow, revision=record.get("revision", 0)+1)
        try:
            self.save()
        except Exception:
            record["workspace"] = False
            raise
        self.signal.set()

    def share_file(self, device, row):
        records = self.shared.setdefault(device, {})
        key = next((k for k,v in records.items() if v == row), None) or secrets.token_hex(12)
        records.pop(key, None)
        records[key] = row
        while len(records) > 200:
            records.pop(next(iter(records)))
        return key

    def chat_results(self, device, reply):
        def check_inputs(inputs):
            for ref in inputs:
                source = ref.get("source")
                if not source:
                    continue
                handle = source.get("inputId")
                if handle in self.shared.get(device, {}):
                    ref["source"] = dict(libraryId=handle, size=source["size"])
                elif handle in self.refs.get(device, {}):
                    ref["source"] = dict(inputId=handle, size=source["size"])
                elif "savedId" in source:
                    key, size = source.get("savedId"), source.get("size")
                    if (isinstance(key, str) and re.fullmatch("[0-9a-f]{24}", key)
                            and type(size) is int and 0 < size <= 24 * 1024 * 1024):
                        ref["source"] = dict(savedId=key, size=size)
                    else:
                        ref.pop("source")
                else:
                    ref.pop("source")
        check_inputs(reply.get("references", []))
        for message in reply.get("messages", []):
            if message.get("draft"):
                check_inputs(message["draft"].get("inputs", []))
            for item in message.get("outputs", []):
                name = item.pop("filename", None)
                if item.get("status") != "completed" or not name:
                    continue
                import folder_paths
                file = dict(filename=name, subfolder="H3_Studio")
                try:
                    info = _output(folder_paths.get_output_directory(), file).stat()
                except (OSError, web.HTTPException):
                    continue
                row = dict(file=file, kind=item["kind"], size=info.st_size, time=info.st_mtime_ns // 1000000,
                           stamp=info.st_mtime_ns)
                item.update(id=self.share_file(device, row), time=row["time"])

    async def library(self, device, body):
        import folder_paths
        revision = self.workspace(device)
        async with self.index_lock:
            rows, total = await asyncio.to_thread(_library_page, folder_paths.get_output_directory(), body)
        self.workspace(device, revision)
        items = []
        for row in rows:
            name = row["file"]["filename"]
            key = self.share_file(device, row)
            items.append(dict(id=key, name=name, kind=row["kind"], size=row["size"], time=row["time"]))
        return _json(dict(items=items, total=total))

    async def attach(self, device, body):
        revision = self.workspace(device)
        ticket = body.get("id")
        _require(set(body) == {"op", "id"} and isinstance(ticket, str))
        record = self.shared.get(device, {}).get(ticket)
        _require(record, web.HTTPNotFound)
        _require(not self.upload_lock.locked(), web.HTTPTooManyRequests)
        async with self.upload_lock:
            import folder_paths
            refs = self.refs.setdefault(device, {})
            imported = self.library_refs.setdefault(device, {})
            key = imported.get(ticket)
            _require(key or len(refs) < 64, web.HTTPTooManyRequests)
            ref = await asyncio.to_thread(_library_reference, folder_paths.get_output_directory(),
                                          folder_paths.get_input_directory(), record, bool(key))
            self.workspace(device, revision)
            _require(self.shared.get(device, {}).get(ticket) == record, web.HTTPForbidden)
            if not key:
                key = secrets.token_hex(12)
                refs[key] = ref
                imported[ticket] = key
            return _json(dict(id=key))

    async def relay(self, owner, area, body):
        revision = self.workspace(owner)
        if area == "recipe":
            key = body.get("id")
            record = self.shared.get(owner, {}).get(key) if isinstance(key, str) else None
            _require(record, web.HTTPNotFound)
            spec = dict(kind=record["kind"], file=record["file"], modified=record["time"])
        elif area == "attachSaved":
            _require(set(body) == {"op", "id"} and isinstance(body["id"], str)
                     and re.fullmatch("[0-9a-f]{24}", body["id"]))
            spec = dict(id=body["id"])
        elif area == "queue":
            spec = dict(action="state")
        else:
            spec = _workspace_request(area, body.get("request"), self.refs.get(owner, {}), self.shared.get(owner))
            if area == "chat" and spec.get("refs"):
                # These handles have just been resolved for this owner. Preserve
                # their order so Studio can bind each one to the saved chat file.
                spec["phoneInputs"] = list(body["request"]["refs"])
        _require(sum(device == owner for device, _, _ in self.requests.values()) < 4, web.HTTPTooManyRequests)
        ticket = secrets.token_hex(12)
        future = asyncio.get_running_loop().create_future()
        cmd = dict(ticket=ticket, owner=owner, revision=revision, task=area, spec=spec)
        self.requests[ticket] = (owner, future, cmd)
        self.signal.set()
        try:
            reply = await asyncio.wait_for(future, timeout=12)
            self.workspace(owner, revision)
            _require(reply is not None, web.HTTPConflict)
            if area == "attachSaved":
                # The file stays in desktop Chat. Only an opaque reference may
                # pass through the phone, scoped to this workspace grant.
                _require(reply.get("type") in ("image", "video", "audio"), web.HTTPNotFound)
                refs = self.saved_refs.setdefault(owner, {})
                token = secrets.token_hex(12)
                refs[token] = dict(type=reply["type"], savedId=spec["id"], revision=revision)
                while len(refs) > 64:
                    refs.pop(next(iter(refs)))
                return _json(dict(id=token))
            if area == "chat":
                self.chat_results(owner, reply)
            # The relay validates display labels. Advertise this only when the
            # running engine understands them, even if the UI is newer.
            if (area == "chat" and "threads" in reply) or (area == "director" and "shots" in reply):
                reply["acceptsLabels"] = True
                return _snapshot(reply, body)
            return _json(reply)
        except asyncio.TimeoutError:
            raise web.HTTPGatewayTimeout() from None
        finally:
            self.requests.pop(ticket, None)

    def clear_code(self):
        self.code = self.qr = ""
        self.until = 0

    def expire(self):
        now = time.monotonic()
        if now >= self.until:
            self.clear_code()
        if self.pending and self.pending["expires"] <= now:
            self.pending = None
        for key, device in list(self.devices.items()):
            if device["expires"] < time.time():
                self.revoke(key)

    def pair(self, code, name, ip):
        self.expire()
        now = time.monotonic()
        self.attempts = [t for t in self.attempts if now - t < 60]
        _require(self.code and len(self.attempts) < 8, web.HTTPTooManyRequests)
        self.attempts.append(now)
        _require(isinstance(code, str) and re.fullmatch("[0-9]{8}", code)
                 and secrets.compare_digest(code, self.code), web.HTTPForbidden)
        _require(isinstance(name, str) and 0 < len(name.strip()) <= 40 and name.isprintable())
        _require(len(self.devices) < 8 and not self.pending, web.HTTPConflict)
        token = secrets.token_urlsafe(32)
        self.pending = dict(id=secrets.token_hex(12), name=name.strip(), ip=ip, expires=now + 120,
                            token=_digest(token), check=str(secrets.randbelow(900000) + 100000))
        self.clear_code()
        self.signal.set()
        return token, self.pending["check"]

    def decide(self, key, allow):
        self.expire()
        _require(self.pending and key == self.pending["id"], web.HTTPConflict)
        if allow:
            self.devices[key] = dict(name=self.pending["name"], token=self.pending["token"],
                                     expires=int(time.time()) + 90 * 86400, jobs={})
            self.save()
        self.pending = None

    def identify(self, token):
        if not token:
            return None
        key = _digest(token)
        return next((i for i, d in self.devices.items() if secrets.compare_digest(d["token"], key)), None)

    def submit(self, owner, body):
        # Never accept paths, graph nodes, workflow JSON or file names from the phone.
        kind, model, mode = (body.get(k) for k in ("kind", "model", "mode"))
        settings = next((m for m in self.models if m["kind"] == kind and m["id"] == model), None)
        _require(settings and mode in settings["modes"] and kind in ("image", "video", "audio"))
        if kind == "audio":
            _require(mode == "text")
        prompt = body.get("prompt")
        _require(isinstance(prompt, str) and 0 < len(prompt.strip()) <= 4000)
        ratio = body.get("ratio")
        _require(ratio in ("auto", "1:1", "16:9", "9:16", "4:3", "3:4", "3:2", "2:3", "21:9"))
        if mode == "edit" and settings.get("editRatio") is False:
            ratio = "auto"
        seconds = body.get("seconds", 5)
        if kind in ("video", "audio"):
            _require(seconds == "auto" or
                     (type(seconds) is int and seconds in settings.get("seconds", [])))
        options = _phone_options(body, settings, kind, mode)
        ref_ids = body.get("refs", [])
        allowed = {**self.refs.get(owner, {}), **self.saved_refs.get(owner, {})}
        _require(isinstance(ref_ids, list) and len(ref_ids) <= (16 if mode == "edit" else 12) and
                 all(isinstance(k, str) and k in allowed for k in ref_ids))
        refs = [allowed[k] for k in ref_ids]
        revision = next((r["revision"] for r in refs if "savedId" in r), None)
        if revision is not None:
            self.workspace(owner, revision)
        _require((mode == "text" and not refs) or (mode in ("edit","omni","frames") and refs))
        if mode == "omni":
            _require(len(refs) <= (settings.get("maxRefs") or 12))
            _require(settings.get("videoRefs") is not False or all(r["type"] == "image" for r in refs))
            _require(any(r["type"] != "audio" for r in refs))
            for media, maximum in (("image", 9), ("video", 3), ("audio", 3)):
                _require(sum(r["type"] == media for r in refs) <= maximum)
                _require(sum(r.get("duration",0) for r in refs if r["type"] == media) <= 15.005)
            _require(settings.get("audioRefs") is not False or all(r["type"] != "audio" for r in refs))
        else:
            _require(all(r["type"] == "image" for r in refs))
        if mode == "frames":
            _require(len(refs) <= (1 if settings.get("last") is False else 2))
        if mode == "edit":
            _require(len(refs) <= (settings.get("maxRefs") or 1))
        jobs = self.devices[owner]["jobs"]
        _require(sum(j["status"] in ("queued","running","sending") for j in jobs.values()) < 3, web.HTTPTooManyRequests)
        recent = sorted(jobs, key=lambda k: jobs[k]["time"])
        for key in recent:
            if len(jobs) < 40:
                break
            if jobs[key]["status"] not in ("queued","running","sending"):
                jobs.pop(key)
        ticket = secrets.token_hex(12)
        spec = dict(kind=kind, model=model, mode=mode, prompt=prompt, refs=refs, ratio=ratio, options=options,
                    seconds=seconds if kind != "image" else 5, audio=bool(kind == "video" and settings.get("audio") and body.get("audio") is True))
        jobs[ticket] = dict(kind=kind, model=settings["name"], status="sending", time=int(time.time()*1000))
        if revision is not None:
            jobs[ticket]["workspaceRevision"] = revision
        self.queue[ticket] = dict(owner=owner, task="submit", spec=spec)
        self._wake_phones()
        self.signal.set()
        return ticket

    def cancel(self, owner, ticket):
        _require(isinstance(ticket, str) and ticket in self.devices[owner]["jobs"], web.HTTPNotFound)
        job = self.devices[owner]["jobs"][ticket]
        _require(job["status"] in ("queued", "running") and job.get("jobId"), web.HTTPConflict)
        self.queue[ticket] = dict(owner=owner, task="cancel", jobId=job["jobId"])
        self.signal.set()

    def emit(self, kind, status, owner=None):
        # Push only the outcome. Every device gets a separate in-memory buffer
        # with no file names, prompts, thread IDs, thumbnails or error details.
        if kind not in ("image", "video", "audio", "chat") or status not in ("completed", "failed"):
            return
        now = int(time.time() * 1000)
        for key, device in self.devices.items():
            if key == owner or device.get("workspace") is True:
                cursor = self.event_cursors[key] = max(self.event_cursors.get(key, 0) + 1, now)
                events = self.events.setdefault(key, [])
                events.append(dict(id=cursor, kind=kind, status=status))
                del events[:-64]
        self._wake_phones()

    def _events(self, owner, body):
        cursor = self.event_cursors.setdefault(owner, int(time.time() * 1000))
        since = body.get("since", cursor)
        _require(type(since) is int and 0 <= since <= 9007199254740991)
        return dict(cursor=cursor, events=[e for e in self.events.get(owner, []) if e["id"] > since])

    def read_events(self, owner, body):
        return _json(self._events(owner, body))

    def _commands(self):
        # Drain once at the initial sync or immediately after its wait wakes.
        # Sending an empty reply first would cost an extra desktop round trip.
        commands = []
        for ticket, (device, future, command) in self.requests.items():
            if command is not None and not future.done():
                self.workspace(device, command["revision"])
                commands.append(command)
                self.requests[ticket] = (device, future, None)
        if self.queue:
            for ticket, action in self.queue.items():
                job = self.devices[action["owner"]]["jobs"][ticket]
                commands.append(dict(action, ticket=ticket))
                job["issued"] = int(time.time())
            self.queue.clear()
            self.save()
        return commands

    def sync(self, body):
        models = [m for m in body.get("models", []) if m.get("kind") in ("image","video","audio")]
        if self.models != models or self.busy != body.get("busy", True):
            self._wake_phones()
        self.models = models
        self.busy = body.get("busy", True)
        self.last = time.monotonic()
        updates = body.get("acks", {})
        live = {j["id"]: j for j in body.get("jobs", [])}
        sources = {j["sourceId"]: j for j in live.values() if j.get("sourceId")}
        changed = False
        # The desktop retries a batch if a sync reply was lost. A repeated
        # event must never deliver a second notification.
        events = body.get("events", [])
        _require(isinstance(events, list) and len(events) <= 64 and all(isinstance(e, dict) for e in events))
        for event in events:
            nonce = event.get("id")
            if not isinstance(nonce, str) or not re.fullmatch("[0-9a-f-]{36}", nonce) or nonce in self.seen_events:
                continue
            self.seen_events[nonce] = True
            if len(self.seen_events) > 256:
                self.seen_events.pop(next(iter(self.seen_events)))
            self.emit(event.get("kind"), event.get("status"))
        for identity, device in self.devices.items():
            for ticket, job in device["jobs"].items():
                previous = job["status"]
                answer = updates.get(ticket)
                if answer and job["status"] == "sending":
                    if answer.get("id"):
                        job.update(jobId=answer["id"], status="queued")
                    else:
                        job.update(status="failed")
                    changed = True
                if answer and answer.get("canceled"):
                    job.update(status="canceled")
                    changed = True
                # The desktop may have enqueued successfully just before a dropped acknowledgement.
                update = live.get(job.get("jobId")) or sources.get("phone:" + ticket)
                if update and not job.get("file") and job["status"] != "canceled":
                    if update["id"] != job.get("jobId"):
                        job["jobId"] = update["id"]
                        changed = True
                    job.pop("missing", None)
                    status = update.get("status")
                    if status in ("queued","running","completed","failed","canceled"):
                        if job["status"] != status:
                            changed = True
                        job["status"] = status
                    progress = max(0, min(100, round(update.get("progress") or 0)))
                    if job.get("progress") != progress:
                        self._wake_phones()
                    job["progress"] = progress
                    if status == "completed" and update.get("file"):
                        job["file"] = update["file"]
                        changed = True
                elif not update and job["status"] in ("queued","running"):
                    unseen = job.setdefault("missing",time.time())
                    if time.time() - unseen > 180:
                        job["status"] = "unavailable"
                        changed = True
                if ticket not in self.queue and job["status"] == "sending" and time.time() - job.get("issued",0) > 120:
                    job["status"] = "failed"
                    changed = True
                if job["status"] != previous:
                    self.emit(job["kind"], job["status"], identity)
        if changed:
            self._wake_phones()
            self.save()
        return self._commands()

    def status(self):
        self.expire()
        return {"enabled": bool(self.runner), "host": self.settings["host"], "auto": self.settings["auto"],
                "url": self.url if self.runner else "", "fingerprint": self.fingerprint,
                "code": self.code, "qr": self.qr, "seconds": max(0, int(self.until-time.monotonic())),
                "warning": self.warning,
                "pending": {k:self.pending[k] for k in ("name","id","ip","check")} if self.pending else None,
                "devices": [{"id": i, "name": d["name"], "workspace": d.get("workspace") is True}
                            for i,d in self.devices.items()]}

    async def stop(self):
        if self.maintenance and self.maintenance is not asyncio.current_task():
            self.maintenance.cancel()
        self.maintenance = None
        self.clear_code()
        self.owner = ""
        self.busy = True
        self.models = []
        self.pending = None
        self.signal.set()
        self._wake_phones()
        for device in self.devices.values():
            for job in device["jobs"].values():
                if job["status"] == "sending":
                    job["status"] = "failed"
        self.queue.clear()
        self.seen_events.clear()
        for device in self.devices:
            self.clear_workspace(device)
        self.refs.clear()
        self.saved_refs.clear()
        runner, self.runner = self.runner, None
        if runner:
            await runner.cleanup()

    async def watch(self):
        while self.runner:
            await asyncio.sleep(15)
            if time.monotonic()-self.last > 120:
                async with self.setup:
                    if time.monotonic()-self.last > 120:
                        await self.stop()
                        return

    async def start(self, host, owner):
        _require(host in [i["ip"] for i in _interfaces()])
        ctx, fingerprint = await asyncio.to_thread(_tls, self.root, host)
        runner = web.AppRunner(self.app(host), access_log=None, shutdown_timeout=1)
        try:
            await runner.setup()
            await web.TCPSite(runner, host=host, port=PORT, ssl_context=ctx).start()
        except Exception:
            await runner.cleanup()
            raise
        self.settings["host"] = host
        self.runner = runner
        self.last = time.monotonic()
        self.owner = owner
        self.fingerprint = fingerprint
        self.warning = ""
        self.maintenance = asyncio.create_task(self.watch())
        try:
            self.save()
        except Exception:
            await self.stop()
            raise


    def app(self, host):
        url = f"https://{host}:{PORT}"
        mesh = ipaddress.ip_address(host) in NETWORKS[-1]

        @web.middleware
        async def gate(request, handler):
            _require(request.scheme == "https" and request.host == f"{host}:{PORT}"
                     and _allowed(request.remote) and not request.headers.get("Content-Encoding"),
                     web.HTTPForbidden)
            if mesh:
                _require(ipaddress.ip_address(request.remote) in NETWORKS[-1], web.HTTPForbidden)
            if request.method == "POST":
                _require(request.headers.get("Origin") == url, web.HTTPForbidden)
            _require(request.headers.get("Sec-Fetch-Site", "none") in ("same-origin", "none")
                     or request.path == "/", web.HTTPForbidden)
            self.expire()
            return await handler(request)

        async def protect(request, response):
            response.headers.update({
                "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer",
                "X-Content-Type-Options": "nosniff", "X-Frame-Options": "DENY",
                "Cross-Origin-Resource-Policy": "same-origin",
                "Content-Security-Policy": ("default-src 'self'; img-src 'self' blob:; media-src 'self' blob:; frame-ancestors 'none'; "
                                            "object-src 'none'; base-uri 'none'; form-action 'none'")})

        async def entry(request):
            if request.path == "/":
                return web.Response(text=PAGE, content_type="text/html")
            if request.path == "/notify.js":
                return web.Response(text=WORKER, content_type="text/javascript")
            if request.path == "/manifest.webmanifest":
                return web.json_response(dict(name="Generation Studio Remote", short_name="Studio", start_url="/",
                    display="standalone", background_color="#101113", theme_color="#101113",
                    icons=[dict(src=f"/icon-{n}.png", sizes=f"{n}x{n}", type="image/png") for n in (192,512)]),
                    content_type="application/manifest+json")
            if request.path in ("/icon-192.png", "/icon-512.png"):
                from PIL import Image, ImageDraw
                icon = Image.new("RGB", (1080,1080), "#d0fa65")
                paint = ImageDraw.Draw(icon)
                for points in ((7,21,15,9,20,9,12,21), (12,27,24,9,29,9,17,27), (21,27,29,15,29,23,26,27)):
                    paint.polygon([c*30 for c in points],fill="#202318")
                size = 192 if "192" in request.path else 512
                png = io.BytesIO()
                icon.resize((size,size),Image.Resampling.LANCZOS).save(png,"PNG")
                return web.Response(body=png.getvalue(),content_type="image/png")
            css = request.path == "/remote.css"
            return _asset(request, (STATIC / "remote.css").read_bytes() if css else _mobile_script(),
                          "text/css" if css else "text/javascript")

        app = web.Application(middlewares=[gate], client_max_size=MAX_UPLOAD + 1)
        app.on_response_prepare.append(protect)
        for path in ("/", "/remote.mjs", "/remote.css", "/notify.js", "/manifest.webmanifest", "/icon-192.png", "/icon-512.png"):
            app.router.add_get(path, entry)
        app.router.add_post("/phone", self.phone)
        app.router.add_post("/upload", self.upload)
        app.router.add_get("/result/{ticket}", self.result)
        return app

    def _state(self, key):
        device = self.devices[key]
        jobs = [dict(id=ticket, kind=j["kind"], model=j["model"], time=j["time"],
                     status=j["status"], progress=j.get("progress", 0), ready=bool(j.get("file")),
                     canCopy=not self.busy and (j["kind"] == "image" or
                              j.get("file",{}).get("filename","").lower().endswith(".mp4")))
                for ticket,j in reversed(list(device["jobs"].items()))]
        return dict(paired=True, name=device["name"], jobs=jobs, models=self.models,
                    workspace=device.get("workspace") is True, previews=True)

    async def _state_update(self, key, token, body):
        # Hold only the read-only heartbeat, never a user action. Old clients
        # still get an immediate full snapshot. Wake on queue and grant changes.
        if not isinstance(body.get("known"), dict):
            return _json(self._state(key))
        known = body["known"]
        deadline = time.monotonic() + 7
        while True:
            self.expire()
            if self.identify(token) != key:
                return _json({"check": ""})
            state = self._state(key)
            versions = {k:_revision(state[k]) for k in ("models", "jobs")}
            versions["access"] = self.devices[key].get("revision", 0)
            events = self._events(key, body) if "since" in body else None
            remaining = deadline - time.monotonic()
            if (versions != known or body.get("watch") is not True or remaining <= 0
                    or events and events["events"]
                    or not self.runner or self.waiters.get(key, 0) >= 2):
                for field in ("models", "jobs"):
                    if known.get(field) == versions[field]:
                        del state[field]
                if events:
                    state["alerts"] = events
                return _json(dict(state, versions=versions))
            self.waiters[key] = self.waiters.get(key, 0) + 1
            try:
                await asyncio.wait_for(self.updates.wait(), timeout=remaining)
            except asyncio.TimeoutError:
                deadline = 0
            finally:
                self.waiters[key] -= 1
                if not self.waiters[key]:
                    self.waiters.pop(key)

    async def phone(self, request):
        body = await _payload(request)
        op = body.get("op")
        token = request.cookies.get(COOKIE, "")
        key = self.identify(token)
        waiting = self.pending and secrets.compare_digest(self.pending["token"], _digest(token))
        if op == "forget":
            if key:
                self.revoke(key)
            if waiting:
                self.pending = None
            self.signal.set()
            return _session(_json({}), "", 0)
        if op == "pair":
            _require(not key, web.HTTPConflict)
            token, check = self.pair(body.get("code"), body.get("name"), request.remote)
            return _session(_json({"check": check}), token, 90 * 86400)
        if not key and op == "state":
            return _json({"check": self.pending["check"] if waiting else ""})
        _require(key, web.HTTPUnauthorized)
        if op == "events":
            return self.read_events(key, body)
        if op == "state":
            return await self._state_update(key, token, body)
        if op == "library":
            return await self.library(key, body)
        if op == "attach":
            return await self.attach(key, body)
        if op in ("chat", "director", "recipe", "queue", "attachSaved"):
            return await self.relay(key, op, body)
        if op == "submit":
            return _json({"id": self.submit(key, body)})
        if op == "cancel":
            self.cancel(key, body.get("id"))
            return _json({})
        raise web.HTTPBadRequest()

    async def upload(self, request):
        import folder_paths
        token = request.cookies.get(COOKIE)
        owner = self.identify(token)
        _require(owner, web.HTTPUnauthorized)
        _require(request.content_length and request.content_length <= MAX_UPLOAD)
        _require(not self.upload_lock.locked(), web.HTTPTooManyRequests)
        async with self.upload_lock:
            payload = await request.read()
            _require(owner == self.identify(token), web.HTTPUnauthorized)
            refs = self.refs.setdefault(owner, {})
            _require(len(refs) < 64, web.HTTPTooManyRequests)
            try:
                ref = await asyncio.to_thread(_save_upload, folder_paths.get_input_directory(),
                                              payload, request.content_type)
            except Exception:
                raise web.HTTPUnsupportedMediaType() from None
            _require(owner == self.identify(token), web.HTTPUnauthorized)
            key = secrets.token_hex(12)
            refs[key] = ref
            return _json(dict(id=key, type=ref["type"]))

    async def result(self, request):
        import folder_paths
        owner = self.identify(request.cookies.get(COOKIE))
        _require(owner, web.HTTPUnauthorized)
        ticket = request.match_info["ticket"]
        record = self.devices[owner]["jobs"].get(ticket)
        shared = record is None
        if shared:
            self.workspace(owner)
            record = self.shared.get(owner, {}).get(ticket)
        _require(record and record.get("file"), web.HTTPNotFound)
        try:
            file = _output(folder_paths.get_output_directory(), record["file"])
            if shared:
                info = file.stat()
                _require((info.st_size, info.st_mtime_ns) == (record["size"], record["stamp"]), web.HTTPNotFound)
        except OSError:
            raise web.HTTPNotFound() from None
        if "preview" in request.query:
            _require(request.method == "GET" and list(request.query.items()) == [("preview","1")]
                     and record["kind"] in ("image","video"))
            # Bound concurrent decoding separately from the user's downloads.
            # Never persist a thumbnail or send the source if previewing fails.
            async with self.preview_lock:
                def check_access():
                    self.expire()
                    _require(owner == self.identify(request.cookies.get(COOKIE)), web.HTTPForbidden)
                    if shared:
                        self.workspace(owner)
                        _require(self.shared.get(owner, {}).get(ticket) == record, web.HTTPForbidden)
                    else:
                        _require(self.devices[owner]["jobs"].get(ticket) is record, web.HTTPForbidden)
                check_access()
                try:
                    stamp = (record["size"], record["stamp"]) if shared else None
                    if not stamp:
                        current = file.stat()
                        stamp = (current.st_size, current.st_mtime_ns)
                    raw = await asyncio.to_thread(_thumbnail, file, record["kind"], stamp)
                    check_access()
                    current = _output(folder_paths.get_output_directory(), record["file"]).stat()
                    _require(stamp == (current.st_size, current.st_mtime_ns), web.HTTPNotFound)
                except web.HTTPException:
                    raise
                except Exception:
                    raise web.HTTPUnsupportedMediaType() from None
                return web.Response(body=raw, content_type="image/jpeg")
        if "small" in request.query:
            _require(request.method == "GET" and not self.busy and not self.copy_lock.locked(),
                     web.HTTPConflict)
            now = time.monotonic()
            _require(now - self.copy_times.get(owner, -60) >= 10, web.HTTPTooManyRequests)
            self.copy_times[owner] = now
            async with self.copy_lock:
                try:
                    raw, mime, ext = await asyncio.to_thread(_smaller_copy, file, record["kind"])
                except Exception:
                    raise web.HTTPUnsupportedMediaType() from None
                _require(owner == self.identify(request.cookies.get(COOKIE)), web.HTTPForbidden)
                if shared:
                    _require(self.shared.get(owner, {}).get(ticket) is record, web.HTTPForbidden)
                return web.Response(body=raw,content_type=mime,headers={
                    "Content-Disposition": 'attachment; filename="Studio-mobile' + ext + '"'})
        # FileResponse may auto-select compressed siblings. Only the exact job output is shared.
        _require(not any(os.path.lexists(str(file) + ext) for ext in (".gz", ".br")), web.HTTPNotFound)
        response = web.FileResponse(file)
        if "download" in request.query:
            response.headers["Content-Disposition"] = 'attachment; filename="' + file.name + '"'
        return response

    async def desktop(self, body):
        op, owner = body.get("op"), body.get("client")
        _require(isinstance(owner, str) and re.fullmatch(r"[\w-]{16,80}", owner))
        self.expire()
        if op in ("workspace-check", "reply", "access"):
            _require(self.runner and self.owner == owner, web.HTTPConflict)
            device = body.get("device")
            _require(isinstance(device, str))
            if op == "access":
                self.grant(device, body.get("allow"))
                return dict(self.status(), owner=True, interfaces=_interfaces())
            revision = body.get("revision")
            _require(type(revision) is int)
            self.workspace(device, revision)
            if op == "reply":
                pending = self.requests.get(body.get("ticket"))
                _require(pending and pending[0] == device and pending[2] is None, web.HTTPConflict)
                reply = body.get("reply")
                _require(isinstance(reply, dict) and not pending[1].done(), web.HTTPConflict)
                pending[1].set_result(reply)
            return {"valid": True}
        if op == "verify":
            _require(self.runner and self.owner == owner, web.HTTPConflict)
            device = self.devices.get(body.get("device"))
            job = device and device["jobs"].get(body.get("ticket"))
            _require(job and job.get("issued") and job["status"] == "sending", web.HTTPForbidden)
            if "workspaceRevision" in job:
                self.workspace(body["device"], job["workspaceRevision"])
            return {"valid": True}
        if op == "sync":
            _require(self.runner and self.owner == owner, web.HTTPConflict)
            self.signal.clear()
            commands = self.sync(body)
            if not commands:
                try:
                    await asyncio.wait_for(self.signal.wait(), timeout=2.5)
                except asyncio.TimeoutError:
                    pass
            _require(self.runner and self.owner == owner, web.HTTPConflict)
            status = self.status()
            return dict(status, commands=commands or self._commands())
        async with self.setup:
            if op == "stop":
                self.settings["auto"] = False
                await self.stop()
                self.save()
            elif op == "close":
                if self.owner == owner:
                    await self.stop()
                    self.save()
            elif op == "start":
                _require(not self.runner, web.HTTPConflict)
                await self.start(body.get("host"), owner)
            elif op == "hello":
                if self.runner and time.monotonic() - self.last > 30:
                    await self.stop()
                if self.settings["auto"] and not self.runner:
                    try:
                        await self.start(self.settings["host"], owner)
                    except (ImportError, OSError, web.HTTPException):
                        self.warning = "Remote could not reconnect. Check your adapter, VPN and port."
                elif self.runner and not self.owner:
                    self.owner = owner
            elif op == "auto":
                _require(self.runner and self.owner == owner, web.HTTPConflict)
                self.settings["auto"] = body.get("value") is True
                self.save()
            elif op == "revoke":
                _require(body.get("id") in self.devices)
                self.revoke(body["id"])
            elif op == "invite":
                _require(self.runner and self.owner == owner and not self.pending and len(self.devices) < 8,
                         web.HTTPConflict)
                self.code = str(secrets.randbelow(90000000) + 10000000)
                self.until = time.monotonic() + 120
                self.qr = await asyncio.to_thread(_qr, self.url + "/#" + self.code)
            elif op == "decide":
                _require(self.owner == owner, web.HTTPConflict)
                self.decide(body.get("id"), body.get("allow") is True)
            elif op != "status":
                raise web.HTTPBadRequest()
            return dict(self.status(), owner=self.owner == owner, interfaces=_interfaces())


def register():
    from server import PromptServer
    remote = None

    @PromptServer.instance.routes.post("/generation-studio/chat-output")
    async def chat_output(request):
        import folder_paths
        _require(_local(request), web.HTTPForbidden)
        ref = await _payload(request)
        raw = await asyncio.to_thread(_read_chat_output, folder_paths.get_output_directory(), ref)
        return web.Response(body=raw, headers={"Cache-Control": "no-store"})

    @PromptServer.instance.routes.post("/generation-studio/remote")
    async def control(request):
        nonlocal remote
        _require(_local(request), web.HTTPForbidden)
        body = await _payload(request)
        try:
            if remote is None:
                remote = Remote(_base())
            return _json(await remote.desktop(body))
        except ImportError:
            return _json({"error": "Remote needs cryptography 42+ and psutil in ComfyUI's Python environment."})
        except (OSError, ValueError):
            return _json({"error": "Check the private address, port 8643 and access to your remote settings."})

