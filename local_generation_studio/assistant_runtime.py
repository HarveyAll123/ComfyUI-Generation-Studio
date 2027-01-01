"""Local LM Studio and GGUF catalogs with per-turn offline inference."""

import asyncio
import base64
import hashlib
import hmac
import io
import ipaddress
import importlib.util
import json
import math
import os
from pathlib import Path
import re
import secrets
import shutil
import socket
import struct
import subprocess
import sys
import time

from aiohttp import ClientError, ClientSession, ClientTimeout, web


if __package__:
    from . import lmstudio_local as _lm
else:  # Standalone audio worker and tests
    _spec = importlib.util.spec_from_file_location('lmstudio_local', Path(__file__).with_name('lmstudio_local.py'))
    _lm = importlib.util.module_from_spec(_spec)
    _spec.loader.exec_module(_lm)


def _id(*parts):
    return hashlib.sha256(repr(parts).encode()).hexdigest()


def _stat(path):
    st = path.stat()
    file_id = (st.st_dev, st.st_ino) if st.st_ino else str(path.resolve())
    return _id(file_id, st.st_size, st.st_mtime_ns), st.st_size


def _header(path):
    """Read only bounded metadata. Unknown GGUF extensions are left to the runtime."""
    formats = {0: 'B', 1: 'b', 2: 'H', 3: 'h', 4: 'I', 5: 'i', 6: 'f', 7: '?', 10: 'Q', 11: 'q', 12: 'd'}
    flags = {'clip.has_vision_encoder', 'clip.has_audio_encoder'}
    numbers = {'split.count', 'split.no', 'general.file_type', 'clip.vision.projection_dim', 'clip.audio.projection_dim'}
    keys = flags | numbers | {'general.architecture', 'general.name', 'general.type',
                              'adapter.type', 'general.base_model.0.name', 'clip.projector_type'}
    with path.open('rb') as handle:
        def read(fmt):
            return struct.unpack('<' + fmt, handle.read(struct.calcsize('<' + fmt)))[0]

        def string():
            size = read('Q')
            if size > 4096:
                raise ValueError()
            return handle.read(size).decode('utf-8', 'replace')

        if handle.read(4) != b'GGUF' or read('I') not in (2, 3) or not read('Q'):
            raise ValueError('Incomplete file or unsupported format. Choose a GGUF v2/v3 checkpoint.')
        result = {}
        for _ in range(min(read('Q'), 256)):
            key, kind = string(), read('I')
            if handle.tell() > 2**20:
                break
            if key.endswith('.embedding_length'):
                keys.add(key)
                numbers.add(key)
            if kind == 9:
                # Skip small string tags and language lists, never walk the tokenizer.
                item, count = read('I'), read('Q')
                if count > 4096 or item not in (*formats, 8):
                    break
                if item == 8:
                    for _ in range(count):
                        length = read('Q')
                        if length > 65536 or handle.tell() + length > 2**20:
                            raise ValueError('Oversized GGUF metadata.')
                        handle.seek(length, 1)
                else:
                    handle.seek(count * struct.calcsize('<' + formats[item]), 1)
                continue
            if kind == 8:
                if key not in keys:
                    if not 0 <= (length := read('Q')) <= 1048576:
                        break
                    handle.seek(length, 1)
                    continue
                value = string()
            elif kind in formats:
                value = read(formats[kind])
            else:
                break
            if key in keys:
                expected = bool if key in flags else int if key in numbers else str
                if type(value) is not expected or (expected is str and not value):
                    raise ValueError('Malformed GGUF metadata.')
                result[key] = value
        return result


_SPLIT = re.compile(r'(.+)-(\d{5})-of-(\d{5})(\.gguf)', re.IGNORECASE)


def _checkpoint(path, inspect=False):
    """Use the first shard as llama.cpp's entry point. Track the entire set."""
    match = _SPLIT.fullmatch(path.name)
    if not match:
        uid, size = _stat(path)
        return uid, size, (path,)
    prefix, part, count, extension = match.groups()
    if part != '00001' or not 1 <= int(count) <= 512:
        raise ValueError('Invalid split GGUF numbering.')
    paths = tuple(path.with_name(f'{prefix}-{i:05d}-of-{count}{extension}')
                  for i in range(1, int(count) + 1))
    stats = []
    for i, piece in enumerate(paths):
        if not piece.is_file() or piece.is_symlink():
            raise ValueError(f'Missing or linked GGUF shard: {piece.name}')
        if inspect:
            # A large first-shard tokenizer can precede the split keys. The
            # remaining shards carry a small metadata block with their index.
            header = _header(piece)
            if (header.get('split.count', len(paths) if i == 0 else None) != len(paths)
                    or header.get('split.no', i) != i):
                raise ValueError(f'Inconsistent GGUF shard: {piece.name}')
        stats.append(_stat(piece))
    return _id(tuple(stats)), sum(size for _, size in stats), paths


def _record(path):
    if path.stat().st_size > 256 * 1024:
        raise ValueError('Record too large')
    return json.loads(path.read_bytes())


def folders():
    home = Path.home()
    roots = {
        'LM Studio': [str(home / '.lmstudio/models'), str(home / '.cache/lm-studio/models')],
        'Bionic': [str(home / '.bionic/models')],
        'Ollama': [os.environ.get('OLLAMA_MODELS') or str(home / '.ollama/models')],
    }
    bionic = home / '.lmstudio/apps/bionic'
    if bionic.is_dir():
        presets = bionic / 'config-presets'
        roots['Bionic'] = [str(p) for p in (home / '.bionic/models', bionic / 'models', presets)
                           if p.is_dir()]
        # Bionic uses LM Studio's shared model store when it has no private one.
        shared = home / '.lmstudio/models'
        if shared.is_dir() and not (bionic / 'models').is_dir():
            roots['Bionic'].insert(0, str(shared))
        roots['LM Studio'] = [s for s in roots['LM Studio'] if Path(s).is_dir()]
    return roots


def _preferred_checkpoint():
    """Local opt-in for projects without a saved model selection."""
    config = Path.home() / '.generation-studio' / 'assistant.json'
    try:
        name = _record(config).get('preferredCheckpoint')
        if isinstance(name, str) and Path(name).name == name and name.lower().endswith('.gguf'):
            return name
    except (OSError, ValueError, AttributeError, RecursionError):
        pass
    return None


def _lm_cuda_backend():
    """Find an installed Windows LM Studio llama.cpp server with matching CUDA DLLs."""
    if os.name != 'nt':
        return None
    root = Path.home() / '.lmstudio/extensions/backends'
    vendor = root / 'vendor/win-llama-cuda12-vendor-v2'
    if not (vendor / 'cublas64_12.dll').is_file():
        return None
    candidates = []
    for folder in root.glob('llama.cpp-win-x86_64-nvidia-cuda12-avx2-*'):
        version = re.fullmatch(r'llama\.cpp-win-x86_64-nvidia-cuda12-avx2-(\d+\.\d+\.\d+)', folder.name)
        if version and all((folder / name).is_file() for name in
                           ('llama-server.exe', 'ggml-cuda.dll', 'llama.dll', 'mtmd.dll')):
            candidates.append((tuple(map(int, version[1].split('.'))), folder / 'llama-server.exe'))
    if candidates:
        return max(candidates)[1], vendor


def runtime(device='auto'):
    custom = os.environ.get('GENERATION_STUDIO_LLAMA_SERVER')
    search = os.pathsep.join(x for x in os.get_exec_path() if Path(x).is_absolute())
    root = Path.home() / '.generation-studio/runtimes'
    name = 'llama-server.exe' if os.name == 'nt' else 'llama-server'
    private = root / 'llama' / name
    cuda = root / 'llama-cuda' / name
    # Keep the complete accelerated package separate from the CPU runtime.
    # Never combine libraries from different versions or override a custom path.
    backend = cuda.with_name('ggml-cuda.dll' if os.name == 'nt' else 'libggml-cuda.so')
    if (device == 'auto' or not private.is_file()) and cuda.is_file() and backend.is_file():
        private = cuda
    executable = custom or (private if private.is_file() else shutil.which('llama-server', path=search))
    if not executable and (installed := _lm_cuda_backend()):
        executable = installed[0]
    if not executable:
        return None
    path = Path(executable)
    if not path.is_absolute() or not path.is_file() or not os.access(path, os.X_OK):
        return None
    if not custom and path.parent.resolve() == Path.cwd().resolve():
        return None
    if os.name == 'nt' and path.suffix.lower() != '.exe':
        return None
    return str(path.resolve())


def _whisper():
    directory = Path.home() / '.generation-studio/runtimes/whisper'
    executable = directory / ('whisper-cli.exe' if os.name == 'nt' else 'whisper-cli')
    if not executable.is_file() or not os.access(executable, os.X_OK):
        return None
    for variant in ('large-v3-turbo', 'small', 'small-q5_1', 'base', 'base-q5_1'):
        model = directory / f'ggml-{variant}.bin'
        if model.is_file() and model.stat().st_size:
            return executable, model
    return None


_AST_ID = 'MIT/ast-finetuned-audioset-10-10-0.4593'
# Upstream revision f826b80d28226b62986cc218e5cec390b1096902.
_AST_FILES = {
    'model.safetensors': (346404948, 'ae0c1e2ad4e1381d851fa9bf298ba13ebc9c5a914cdee2dbe427a6583869924d'),
    'config.json': (26763, 'a93d525511d77e8ecc933d09674b85099815bbbb417c228a4edd655e252fb9ff'),
    'preprocessor_config.json': (297, '8d04ba5a9c6fca5d39d0de2b1fd05ecf79deb589fbba279728bbebac39934231'),
}


def _classifier():
    root = Path.home() / '.generation-studio/runtimes/ast'
    if any(importlib.util.find_spec(lib) is None for lib in ('torch', 'transformers', 'safetensors', 'numpy')):
        return None
    for name, (size, _) in _AST_FILES.items():
        file = root / name
        if not file.is_file() or file.stat().st_size != size:
            return None
    return root


def _speech_info():
    pair = _whisper()
    ast = _classifier()
    return dict(transcription=bool(pair), transcriptionModel=pair[1].name if pair else None,
                transcriptionSize=pair[1].stat().st_size if pair else 0,
                classification=bool(ast), classificationModel=_AST_ID if ast else None,
                soloVoice=bool(ast and _voice_module()),
                classificationSize=_AST_FILES['model.safetensors'][0] if ast else 0)


def _local(path):
    if str(path).startswith(('//', '\\\\')) or not path.is_absolute():
        raise ValueError('Enter an absolute local folder path.')
    return path.resolve()


class Catalog:
    def __init__(self, digests=None):
        self.digests = dict(digests or {})
        self.files = {}
        self.projectors = {}
        self.siblings = {}
        self.manifest_pairs = {}
        self.pairs = {}
        self.issues = []
        self.models = []
        self.by_id = {}
        self.profiles = []
        self.presets = []
        self.records = {}
        self.managed = {}

    def issue(self, path, message):
        if len(self.issues) < 64:
            self.issues.append(f'{path} · {message}')

    def add(self, path, source, label, role=None):
        try:
            uid, size, parts = _checkpoint(path, inspect=True)
            if uid not in self.files:
                meta = _header(path)
                if meta.get('split.count', len(parts)) != len(parts):
                    raise ValueError('Split GGUF filenames must include the shard number and total count.')
                arch = meta.get('general.architecture', '')
                adapter = meta.get('general.type') == 'adapter' or meta.get('adapter.type') == 'lora'
                if (arch == 'clip' or meta.get('general.type') in ('projector', 'mmproj')
                        or 'mmproj' in path.stem.lower() or role == 'projector'):
                    if (role not in (None, 'projector') or arch != 'clip'
                            or not (meta.get('clip.has_vision_encoder') or meta.get('clip.has_audio_encoder'))):
                        raise ValueError('Unrecognized media projector or missing encoder flags.')
                    self.projectors[uid] = dict(uid=uid, size=size, path=path, meta=meta)
                    if not role:
                        self.siblings.setdefault(path.parent, set()).add(uid)
                    return uid
                if adapter and meta.get('adapter.type', 'lora') != 'lora':
                    raise ValueError('Only GGUF LoRA adapters are supported.')
                self.files[uid] = dict(
                    name=meta.get('general.name') or label, size=size, arch=arch,
                    width=meta.get(arch + '.embedding_length'),
                    base=meta.get('general.base_model.0.name'), adapter=adapter, locations=[],
                    quant=meta.get('general.file_type'))
            entry = self.files[uid]
            if role == 'projector' or role and (role == 'adapter') != entry['adapter']:
                raise ValueError('Manifest and file roles disagree.')
            loc = dict(source=source, name=label, path=str(path), uid=uid)
            existing = next((x for x in entry['locations'] if x['path'] == loc['path']), None)
            if existing and {source, existing['source']} == {'LM Studio', 'Bionic'}:
                existing['source'] = 'LM Studio / Bionic'
            elif not existing or (source == 'Ollama' and loc not in entry['locations']):
                entry['locations'].append(loc)
            return uid
        except (OSError, ValueError, struct.error) as exc:
            self.issue(label, str(exc) or 'Incomplete GGUF file')

    def manifest(self, root, path):
        label = '/'.join(path.parts[-2:])
        layers = _record(path)['layers']
        weights, adapters, projectors, settings, notices = [], [], [], {}, []
        if not isinstance(layers, list) or len(layers) > 64:
            raise ValueError('Unexpected manifest structure.')
        for layer in layers:
            role = layer['mediaType'].split('.')[-1]
            if role not in ('model', 'adapter', 'params', 'system', 'template', 'projector'):
                continue
            digest = layer['digest']
            if len(digest) != 71 or not digest.startswith('sha256:') or set(digest[7:]) - set('0123456789abcdef'):
                raise ValueError('Unsupported blob digest.')
            blob = _local(root / 'blobs' / digest.replace(':', '-'))
            if root not in blob.parents or not blob.is_file() or blob.stat().st_size != layer.get('size', blob.stat().st_size):
                raise ValueError('Missing or incomplete ' + role + ' layer.')
            if role in ('model', 'adapter'):
                uid = self.add(blob, 'Ollama', label, role)
                if not uid:
                    raise ValueError('Unsupported ' + role + ' layer.')
                (adapters if role == 'adapter' else weights).append(uid)
            elif role == 'params':
                params = _record(blob)
                for key, value in params.items():
                    if key == 'stop' and not (isinstance(value, str) or
                                              isinstance(value, list) and all(isinstance(s, str) for s in value)):
                        raise ValueError('Unsupported stop sequences.')
                    if key in ('num_ctx', 'temperature', 'top_p', 'stop'):
                        settings[{'num_ctx': 'context', 'top_p': 'topP'}.get(key, key)] = value
                    else:
                        notices.append('Unsupported parameter ' + key)
            elif role == 'system':
                if blob.stat().st_size > 16384:
                    raise ValueError('System prompt too large.')
                settings['system'] = blob.read_text(encoding='utf-8')
            elif role == 'template':
                notices.append('Ollama templates need manual translation. Using the GGUF template.')
            elif role == 'projector':
                uid = self.add(blob, 'Ollama', label, role)
                if uid:
                    projectors.append(uid)
                else:
                    notices.append('The installed media projector is incompatible.')
        if len(weights) != 1:
            raise ValueError('Expected one base GGUF.')
        self.manifest_pairs.setdefault(weights[0], set()).update(projectors)
        self.records[_id(path)] = path, _stat(path)[0]
        self.profiles.append(dict(id=_id(path), name='Ollama · ' + label, model=weights[0],
                                  adapters=[dict(id=uid, strength=1) for uid in adapters],
                                  settings=settings, notices=notices))

    def presets_in(self, directory, source):
        if not directory.is_dir() or directory.is_symlink():
            return
        for path in directory.glob('*.json'):
            if len(self.presets) >= 64:
                self.issue(directory, 'Only 64 JSON presets can be indexed.')
                break
            if not path.is_file() or path.is_symlink():
                continue
            try:
                raw = _record(path)
                if not isinstance(raw, dict):
                    continue
                version = _stat(path)[0]
                self.records[_id(path)] = path, version
                self.presets.append(dict(id=_id(path), version=version, name=path.stem,
                                         source=source, data=raw))
            except (OSError, ValueError, RecursionError):
                self.issue(path.name,'Unsupported JSON preset.')

    def scan(self, entries, verify=False):
        if not isinstance(entries, list) or len(entries) > 24:
            raise ValueError('Choose up to 24 folders.')
        shared = Path.home() / '.lmstudio/models'
        sources = {e['source'] for e in entries if e['source'] in ('LM Studio', 'Bionic')
                   and _local(Path(e['path']).expanduser()) == shared}
        managed = _lm.models(shared) if sources else []
        indexed = {f for m in managed for f in m.files}
        budget = 50000
        for item in entries:
            source = item['source']
            if source not in ('Ollama', 'LM Studio', 'Bionic', 'Folder'):
                raise ValueError('Unknown model source.')
            root = _local(Path(item['path']).expanduser())
            if root.parent == root:
                raise ValueError('Choose a model directory instead of a drive root.')
            if source in ('LM Studio', 'Bionic'):
                if root.name == 'config-presets':
                    self.presets_in(root, source)
                    continue
                if root.name == 'models' and root.is_dir() and not (
                        source == 'Bionic' and root.parent.name == '.lmstudio'):
                    self.presets_in(root.parent / 'config-presets', source)
            if not root.is_dir():
                self.issue(root, 'Folder missing. Add your local models folder.')
                continue
            manifests = root / 'manifests'
            for folder, dirs, names in os.walk(root, followlinks=False):
                parent = Path(folder)
                budget -= 1 + len(names)
                if budget < 0 or len(self.files) + len(self.projectors) > 2048:
                    raise ValueError('Select a smaller model folder.')
                dirs[:] = [d for d in dirs if d not in ('.git', 'node_modules', 'blobs')
                           and not getattr(parent / d, 'is_junction', lambda: False)()]
                for name in names:
                    path = parent / name
                    if path in indexed or path.is_symlink() or not path.is_file():
                        continue
                    try:
                        if source == 'Ollama' and manifests in path.parents:
                            self.manifest(root, path)
                        elif name.lower().endswith('.gguf'):
                            shard = _SPLIT.fullmatch(name)
                            if shard and shard[2] != '00001':
                                if not path.with_name(f'{shard[1]}-00001-of-{shard[3]}{shard[4]}').is_file():
                                    self.issue(name, 'Missing first GGUF shard.')
                                continue
                            self.add(path, source, name)
                        elif name.endswith(('.gguf.part', '.gguf.incomplete')):
                            self.issue(name, 'Incomplete download.')
                        elif name == 'config.json' and not (managed and root == shared) and any(n.endswith('.safetensors') for n in names):
                            self.issue(parent.name, 'Safetensors / MLX folders require a compatible GGUF alternative.')
                    except (OSError, KeyError, ValueError, AttributeError, TypeError, RecursionError):
                        self.issue(path.name, 'Incomplete or incompatible manifest or missing layers.')
        self.group(verify)
        for model in managed:
            self.register_local(model, sources)
        self.models = sorted(self.by_id.values(), key=lambda m: (m['name'], m['id']))
        return self

    def register_local(self, model, sources):
        # The GGUF path keeps its existing stable identity across upgrades.
        uid = (_checkpoint(model.path)[0] if model.format == 'GGUF'
               else _id('lmstudio', model.fingerprint))
        if uid in self.managed:
            return
        self.managed[uid] = model
        source = 'LM Studio / Bionic' if len(sources) > 1 else next(iter(sources))
        location = dict(source=source, name=model.path.name, path=str(model.path), uid=uid)
        entry = dict(id=uid, name=model.name, arch=model.arch, quant=model.quant,
                     size=model.size, disk=model.size, adapter=False, locations=[location],
                     vision=model.vision, audio=False, projectorSize=0, runtime='lmstudio',
                     format=model.format)
        self.by_id[uid] = entry
        for app, settings, path in model.profiles(sources):
            profile = dict(id=_id('local', uid, app), model=uid, name=app + ' · Saved settings',
                           adapters=[], settings=settings, local=True)
            profile['version'] = _id(profile)
            self.records[profile['id']] = path, _stat(path)[0]
            self.profiles.append(profile)
            entry.setdefault('defaultProfile', profile['id'])

    def group(self, verify):
        sizes = {}
        for item in self.files.values():
            sizes[item['size']] = sizes.get(item['size'], 0) + 1
        self.digests = {k: v for k, v in self.digests.items() if k in self.files}
        ids = {}
        for uid, item in self.files.items():
            if verify and sizes[item['size']] > 1 and uid not in self.digests:
                path = Path(item['locations'][0]['path'])
                digest = hashlib.sha256()
                for part in _checkpoint(path)[2]:
                    with part.open('rb') as handle:
                        for block in iter(lambda: handle.read(2 ** 20), b''):
                            digest.update(block)
                if _checkpoint(path)[0] != uid:
                    raise ValueError('File changed while verifying. Rescan.')
                self.digests[uid] = digest.hexdigest()
            key = 'sha256-' + self.digests[uid] if uid in self.digests else uid
            ids[uid] = key
            if key not in self.by_id:
                self.by_id[key] = dict(item, id=key, disk=0, locations=[])
            self.by_id[key]['disk'] += item['size']
            self.by_id[key]['locations'].extend(item['locations'])
        families = {}
        for entry in self.by_id.values():
            if not entry['adapter']:
                for loc in entry['locations']:
                    key = (Path(loc['path']).parent, entry['width'])
                    families.setdefault(key, set()).add((entry['arch'], entry['base'] or entry['name']))
        for entry in self.by_id.values():
            self.match_projector(entry, families)
        for profile in self.profiles:
            profile['model'] = ids[profile['model']]
            for adapter in profile['adapters']:
                adapter['id'] = ids[adapter['id']]
            profile['version'] = _id(profile)
        self.models = sorted(self.by_id.values(), key=lambda m: (m['name'], m['id']))

    def match_projector(self, entry, families):
        entry.update(vision=False, audio=False, projectorSize=0)
        if entry['adapter']:
            return
        candidates = set()
        for loc in entry['locations']:
            candidates.update(self.manifest_pairs.get(loc['uid'], ()))
            candidates.update(self.siblings.get(Path(loc['path']).parent, ()))
        matches = []
        for uid in candidates:
            projector = self.projectors[uid]
            meta = projector['meta']
            base = meta.get('general.base_model.0.name')
            if base and base not in (entry['base'], entry['name']):
                continue
            explicit = any(uid in self.manifest_pairs.get(loc['uid'], ()) for loc in entry['locations'])
            modes = [mode for mode in ('vision', 'audio') if meta.get(f'clip.has_{mode}_encoder')]
            widths = [meta.get(f'clip.{mode}.projection_dim') for mode in modes]
            if any(w and entry['width'] and w != entry['width'] for w in widths):
                continue
            if not (base or explicit):
                # A shared output width alone cannot identify the right model in a mixed folder.
                key = (projector['path'].parent, entry['width'])
                if not (entry['width'] and all(widths)) or len(families.get(key, ())) != 1:
                    continue
                if meta.get('clip.projector_type', '').startswith('qwen') and not entry['arch'].startswith('qwen'):
                    continue
            matches.append((projector, modes))
        if len(matches) == 1:
            projector, modes = matches[0]
            self.pairs[entry['id']] = projector
            entry.update(vision='vision' in modes, audio='audio' in modes, projectorSize=projector['size'])
        elif len(matches) > 1:
            self.issue(entry['name'], 'Multiple possible projectors. Use a folder with one matching pair.')

    def resolve(self, key, location, adapter=False):
        entry = self.by_id.get(key)
        if not entry or entry['adapter'] != adapter:
            raise ValueError('Model or adapter missing. Rescan and select the files again.')
        loc = next((x for x in entry['locations'] if x['path'] == location), None)
        if not loc:
            raise ValueError('Location unavailable. Select a verified location.')
        path = Path(loc['path'])
        if key in self.managed:
            self.managed[key].validate()
            return path
        if not path.is_file() or path.is_symlink() or _checkpoint(path)[0] != loc['uid']:
            raise ValueError('Model or adapter moved or changed. Rescan and review your setup.')
        return path


def _number(value, lo, hi, name):
    if type(value) not in (int, float) or not math.isfinite(value) or not lo <= value <= hi:
        raise ValueError(f'{name} must be between {lo} and {hi}.')
    return value


def _decode_media(uri, mime, limit):
    prefix = 'data:' + mime + ';base64,'
    if (not isinstance(uri, str) or not uri.startswith(prefix)
            or len(uri) > len(prefix) + 4 * ((limit + 2) // 3)):
        raise ValueError('Expected a small inline ' + mime + ' attachment.')
    try:
        raw = base64.b64decode(uri[len(prefix):], validate=True)
    except ValueError as exc:
        raise ValueError('Invalid base64 attachment.') from exc
    if not raw or len(raw) > limit:
        raise ValueError('Empty or oversized attachment.')
    return raw


def _check_frame(uri):
    from PIL import Image
    raw = _decode_media(uri, 'image/jpeg', 512 * 1024)
    try:
        with Image.open(io.BytesIO(raw), formats=['JPEG']) as frame:
            if max(frame.size) > 1024:
                raise ValueError('Chat snapshots must fit within 1024 × 1024 pixels.')
            frame.load()
    except (OSError, SyntaxError, Image.DecompressionBombError) as exc:
        raise ValueError('Invalid JPEG snapshot.') from exc


def _check_audio(uri):
    # The client encodes a standard 44-byte PCM WAV header, with no extra chunks.
    raw = _decode_media(uri, 'audio/wav', 44 + 30 * 32000)
    size = len(raw) - 44
    if (size <= 0 or size % 2 or struct.unpack_from('<4sI8sIHHIIHH4sI', raw) !=
            (b'RIFF', len(raw) - 8, b'WAVEfmt ', 16, 1, 1, 16000, 32000, 2, 16, b'data', size)):
        raise ValueError('Chat requires mono 16 kHz 16-bit PCM WAV samples.')
    return size


def _media_parts(attachments, entry, transcribe, classify):
    if len(attachments) > 9 or (len(attachments) == 9 and
                               not all(isinstance(a, dict) and a.get('type') == 'image' for a in attachments)):
        raise ValueError('Choose up to nine images or eight mixed chat attachments.')
    parts = []
    image_count = audio_bytes = 0
    for item in attachments:
        if not isinstance(item, dict) or set(item) - {'type', 'tag', 'name', 'images', 'audio'}:
            raise ValueError('Unsupported attachment.')
        kind = item.get('type')
        images = item.get('images', [])
        if (kind not in ('image', 'video', 'audio') or not isinstance(images, list)
                or kind == 'image' and (len(images) != 1 or 'audio' in item)
                or kind == 'audio' and (images or 'audio' not in item)
                or kind == 'video' and not 1 <= len(images) <= 3):
            raise ValueError('Attach an image, one to three video snapshots or an audio sample.')
        tag, name = item.get('tag'), item.get('name')
        if not (isinstance(tag, str) and 0 < len(tag) <= 64 and isinstance(name, str) and 0 < len(name) <= 512):
            raise ValueError('Missing or invalid attachment label.')
        if images and not entry['vision']:
            raise ValueError('This model has no matched vision projector.')
        if 'audio' in item and not (transcribe or classify or entry['audio']):
            raise ValueError('This model has no matched audio encoder.')
        image_count += len(images)
        if image_count > 12:
            raise ValueError('Send at most 12 snapshots per turn.')
        description = f'{len(images)} chronological video snapshots' if kind == 'video' else kind
        parts.append(dict(type='text', text=f'\n{tag} ({description}) {json.dumps(name, ensure_ascii=False)}\n'))
        for frame in images:
            _check_frame(frame)
            parts.append(dict(type='image_url', image_url=dict(url=frame)))
        if 'audio' in item:
            audio_bytes += _check_audio(item['audio'])
            if audio_bytes > 30 * 32000:
                raise ValueError('Limit combined audio samples to 30 seconds.')
            if transcribe or classify:
                parts.append(dict(type='studio_audio', tag=tag, audio=item['audio'],
                                  transcribe=transcribe, classify=classify))
            else:
                parts.append(dict(type='input_audio', input_audio=dict(data=item['audio'].split(',', 1)[1], format='wav')))
    return parts


def prepare(catalog, data):
    model = data['model']
    record = catalog.records.get(data.get('profile'))
    if record and _stat(record[0])[0] != record[1]:
        raise ValueError('Source profile or tag changed. Rescan and compare before using this setup.')
    path = catalog.resolve(model, data['location'])
    managed = catalog.managed.get(model)
    settings = data['settings']
    context = int(_number(settings['context'], 1024, 65536, 'Context'))
    if data['device'] not in ('cpu', 'auto'):
        raise ValueError('Unknown device.')
    args = ['--model', str(path), '--alias', 'studio', '--host', '127.0.0.1', '--parallel', '1',
            '--ctx-size', str(context), '--gpu-layers', '0' if data['device'] == 'cpu' else 'auto',
            '--offline', '--no-webui', '--no-warmup']
    if data['device'] == 'cpu':
        args += ['--device', 'none', '--threads', str(min(6, os.cpu_count() or 1))]
    if managed and (settings.get('template') or data['adapters']):
        raise ValueError('LM Studio uses its saved template and model. Select its local settings profile.')
    if settings.get('template'):
        if settings['template'] not in ('chatml', 'llama3', 'gemma', 'mistral-v3'):
            raise ValueError('Unsupported template. Choose the embedded template or a named template.')
        args += ['--chat-template', settings['template']]
    elif catalog.by_id[model]['arch'] == 'qwen4exp':
        # Some compatible exports omit their template. Use only a template
        # explicitly installed for Studio, never one from a scanned model folder.
        template = Path.home() / '.generation-studio/templates/qwen4exp.jinja'
        if template.is_file():
            args += ['--jinja', '--chat-template-file', str(template),
                     '--chat-template-kwargs', '{"enable_thinking":false,"reasoning_effort":"off"}']
    adapters = data['adapters']
    if not isinstance(adapters, list) or len(adapters) > 8:
        raise ValueError('Choose up to eight adapters.')
    stack = []
    extra_bytes = 0
    for adapter in adapters:
        file = catalog.resolve(adapter['id'], adapter['location'], True)
        base, delta = catalog.by_id[model], catalog.by_id[adapter['id']]
        if base['arch'] and delta['arch'] and base['arch'] != delta['arch']:
            raise ValueError('Adapter architecture mismatch.')
        if delta['base'] and delta['base'] != base['name']:
            raise ValueError('Adapter requires a different base model.')
        scale = _number(adapter['strength'], -4, 4, 'Adapter strength')
        if ',' in str(file):
            raise ValueError('llama.cpp cannot use adapter paths containing commas.')
        stack.append(f'{file}:{scale}')
        extra_bytes += delta['size']
    if stack:
        args += ['--lora-scaled', ','.join(stack)]
    stops = settings.get('stop', [])
    if not isinstance(stops, list) or len(stops) > 16 or any(not isinstance(s, str) or not 0 < len(s) <= 256 for s in stops):
        raise ValueError('Choose up to 16 stop sequences of 256 characters each.')
    messages = data['messages']
    if not isinstance(messages, list) or not 1 <= len(messages) <= 24:
        raise ValueError('No conversation or too many turns.')
    for message in messages:
        if set(message) != {'role', 'content'} or message['role'] not in ('user', 'assistant', 'system') or not isinstance(message['content'], str):
            raise ValueError('Unsupported message.')
    if settings.get('system'):
        if messages[0]['role'] == 'system':
            messages = [dict(role='system', content=settings['system'] + '\n\n' + messages[0]['content']), *messages[1:]]
        else:
            messages = [dict(role='system', content=settings['system']), *messages]
    if sum(len(msg['content'].encode()) for msg in messages) > 262144:
        raise ValueError('Shorten the conversation.')
    attachments = data.get('attachments', [])
    if not isinstance(attachments, list):
        raise ValueError('Expected an attachment list.')
    if attachments:
        if messages[-1]['role'] != 'user':
            raise ValueError('Attach media to a user message.')
        parts = _media_parts(attachments, catalog.by_id[model],
                             data.get('transcribe') is True, data.get('classify') is True)
        if data.get('soloVoice') is True:
            for part in parts:
                if part['type'] == 'studio_audio' and part['classify']:
                    part['solo'] = True
        parts.append(dict(type='text', text='\n' + messages[-1]['content']))
        messages = [*messages[:-1], dict(role='user', content=parts)]
        if not managed and any(part['type'] in ('image_url', 'input_audio') for part in parts):
            projector = catalog.pairs.get(model)
            if not projector:
                raise ValueError('No matching media projector. Rescan or send text only.')
            file = projector['path']
            if not file.is_file() or file.is_symlink() or _stat(file)[0] != projector['uid']:
                raise ValueError('Media projector moved or changed. Rescan and review your setup.')
            args += ['--mmproj', str(file)]
            extra_bytes += projector['size']
            if data['device'] == 'cpu':
                args.append('--no-mmproj-offload')
    if '--mmproj' not in args:
        args.append('--no-mmproj')
    if data['device'] == 'auto':
        # Leave 2 GiB per GPU for other apps plus the extra files that load
        # alongside the base GGUF. Let llama.cpp fit layers to actual free VRAM.
        args += ['--fit-target', str(2048 + math.ceil(extra_bytes / 2**20))]
    payload = dict(model='studio', messages=messages, max_tokens=min(2400, context // 2),
                   temperature=_number(settings['temperature'], 0, 2, 'Temperature'),
                   top_p=_number(settings['topP'], 0, 1, 'Top-p'), stop=stops, stream=False)
    if managed:
        if 'topK' in settings:
            payload['top_k'] = int(_number(settings['topK'], 1, 100000, 'Top-k'))
        args = ['--ctx-size', str(context)]
    return args, payload


def locate(path):
    """Only open a scanned model's containing folder, never the file itself."""
    if os.name == 'nt':
        os.startfile(str(path.parent))
    else:
        command = 'open' if sys.platform == 'darwin' else 'xdg-open'
        subprocess.Popen([command, str(path.parent)], stdin=subprocess.DEVNULL,
                         stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


def _windows(count):
    """Return overlapping 10-second spans, stepping by at most 5 s through the final sample."""
    span = 160000
    excess = max(0, count - span)
    steps = math.ceil(excess / 80000)
    for index in range(steps + 1):
        start = index * excess // max(steps, 1)
        yield start, min(count, start + span)


def _quiet(raw):
    # Reject very short or near-silent samples (RMS below approximately -60 dBFS).
    pcm = memoryview(raw)[44:]
    if len(pcm) < 3200:
        return True
    energy = sum(x * x for x, in struct.iter_unpack('<h', pcm))
    return energy < 32 ** 2 * len(pcm) // 2


def _sound_labels(scores, labels):
    # AudioSet classes overlap. A score is an independent model estimate, not a probability guarantee.
    ranked = sorted((i for i, score in enumerate(scores) if score >= .30), key=scores.__getitem__, reverse=True)
    visible = [f'{labels[i]} {scores[i]:.0%}' for i in ranked[:4]]
    speech = any(i in (0, 1, 2, 3, 4, 5, 7, 15) and scores[i] >= .45 for i in ranked)
    return ', '.join(visible) or 'uncertain', speech


def _voice_module():
    # Use the pinned local wheel on the Windows installation, otherwise allow
    # a normal praat-parselmouth installation in the engine environment.
    path = Path.home() / '.generation-studio/runtimes/voice/parselmouth.cp312-win_amd64.pyd'
    if os.name == 'nt' and sys.version_info[:2] == (3, 12) and path.is_file():
        if hashlib.sha256(path.read_bytes()).hexdigest() == '9a78f932269dff3b03467eecc46c36c2864be287a0d2f3d14db754ef805c9a0a':
            return importlib.util.spec_from_file_location('parselmouth', path)
    return importlib.util.find_spec('parselmouth')


def _isolated_speech(scores):
    # The selected AudioSet model has a pinned class ordering. Withhold the
    # estimate for ambiguous content even when the user selected solo speech.
    if len(scores) != 527 or scores[0] < .80:
        return False
    return max(scores[i] for i in range(len(scores)) if i not in (0, 1, 2, 3, 5, 7, 500, 506, 507)) < .15


def _intonation(samples, pm, np):
    if len(samples) < 16000:
        return ''
    # Gaussian low pass before Praat autocorrelation to reduce octave errors.
    # https://www.fon.hum.uva.nl/praat/manual/pitch_analysis_by_filtered_autocorrelation.html
    freqs = np.fft.rfftfreq(len(samples), 1/16000)
    filtered = np.fft.irfft(np.fft.rfft(samples) * .03 ** ((freqs / 800) ** 2), n=len(samples))
    frames = pm.Sound(filtered, sampling_frequency=16000).to_pitch_ac(
        time_step=.01, pitch_floor=60, pitch_ceiling=550, voicing_threshold=.60,
        octave_cost=.055, very_accurate=True).selected_array
    voiced = frames['frequency'][(frames['strength'] >= .75) & (frames['frequency'] > 0)]
    if len(voiced) < max(50, .32 * len(frames)):
        return ''
    lo, middle, hi = np.percentile(voiced, [10, 50, 90])
    if lo < 65 or hi > 500 or hi / lo > 2.25:
        return ''
    return f'Estimated solo speech pitch · median {middle:.0f} Hz, middle 80% {lo:.0f}–{hi:.0f} Hz. No emotion inference.'


def _classify_worker():
    """One isolated CPU process per turn. No media files or weights are copied."""
    root = _classifier()
    if not root:
        raise ValueError('Missing local AudioSet files.')
    for name, (_, expected) in _AST_FILES.items():
        digest = hashlib.sha256()
        with (root / name).open('rb') as data:
            for block in iter(lambda: data.read(1024 * 1024), b''):
                digest.update(block)
        if digest.hexdigest() != expected:
            raise ValueError('AudioSet file verification failed.')
    import numpy as np
    import torch
    from transformers import ASTFeatureExtractor, ASTForAudioClassification

    pm = None
    if os.environ.get('STUDIO_SOLO_VOICE') == '1':
        spec = _voice_module()
        if spec and spec.loader:
            pm = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(pm)
    torch.set_num_threads(min(4, os.cpu_count() or 1))
    torch.set_num_interop_threads(1)
    extractor = ASTFeatureExtractor.from_pretrained(str(root), local_files_only=True)
    model = ASTForAudioClassification.from_pretrained(str(root), use_safetensors=True, local_files_only=True)
    model.cpu().eval()
    results = []
    with torch.inference_mode():
        for uri in json.load(sys.stdin):
            raw = _decode_media(uri, 'audio/wav', 44 + 30 * 32000)
            pcm = np.frombuffer(raw, dtype='<i2', offset=44).astype(np.float32) / 32768
            lines, speech = [], False
            for start, end in _windows(len(pcm)):
                samples = pcm[start:end]
                if len(samples) < 1600 or np.mean(samples ** 2) < (32 / 32768) ** 2:
                    description = 'too short or near silence'
                else:
                    # The pinned extractor applies AudioSet filter-bank normalization.
                    inputs = extractor(samples, sampling_rate=16000, return_tensors='pt')
                    scores = model(**inputs).logits[0].sigmoid().tolist()
                    description, found = _sound_labels(scores, model.config.id2label)
                    speech |= found
                    if pm:
                        estimate = _intonation(samples, pm, np) if _isolated_speech(scores) else ''
                        description += ' · ' + (estimate or 'Pitch withheld · insufficient clear solo speech.')
                lines.append(f'{start / 16000:.1f}–{end / 16000:.1f} s · {description}')
            results.append(dict(speech=speech, text='Approximate AudioSet labels (model scores)\n' + '\n'.join(lines)))
    print(json.dumps(results))


async def _release(proc):
    if proc.poll() is not None:
        return
    proc.kill()
    # A Stop can arrive in the gap between an ordinary reply and process exit.
    # Keep the chat lock until the OS has finished releasing the process.
    exited = asyncio.create_task(asyncio.to_thread(proc.wait, timeout=5))
    try:
        await asyncio.shield(exited)
    except asyncio.CancelledError:
        await exited
        raise


async def _audio_process(args, raw, name, env=None):
    proc = subprocess.Popen(args, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, env=env,
                            creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))
    try:
        output, _ = await asyncio.to_thread(proc.communicate, input=raw, timeout=120)
        if proc.returncode or len(output) > 32768:
            raise ValueError(f'{name} failed. Check the local runtime and model files.')
        return output.decode('utf-8', 'replace').strip()
    except subprocess.TimeoutExpired as exc:
        raise ValueError(f'{name} timed out. Try a shorter sample.') from exc
    finally:
        await _release(proc)


async def _classify(uris, solo=False):
    if not _classifier():
        raise ValueError('Install the AudioSet files and dependencies or disable sound labels.')
    command = [sys.executable, '-I', '-B', '-X', 'utf8', str(Path(__file__).resolve()), '--studio-classify']
    env = dict(os.environ, STUDIO_SOLO_VOICE='1' if solo else '0', HF_HUB_OFFLINE='1', TRANSFORMERS_OFFLINE='1', HF_HUB_DISABLE_TELEMETRY='1',
               CUDA_VISIBLE_DEVICES='-1', HIP_VISIBLE_DEVICES='-1', OMP_NUM_THREADS='4',
               MKL_NUM_THREADS='4', OPENBLAS_NUM_THREADS='1', TOKENIZERS_PARALLELISM='false')
    output = await _audio_process(command, json.dumps(uris).encode(), 'Sound analysis', env)
    results = json.loads(output)
    if not isinstance(results, list) or len(results) != len(uris):
        raise ValueError('Incomplete sound labels.')
    return results


async def _transcribe(uri):
    pair = _whisper()
    if not pair:
        raise ValueError('Install whisper-cli and a multilingual GGML model in the Studio whisper folder.')
    executable, model = pair
    raw = _decode_media(uri, 'audio/wav', 44 + 30 * 32000)
    args = [str(executable), '--model', str(model), '--language', 'auto', '--no-gpu',
            '--threads', str(min(4, os.cpu_count() or 1)), '--no-prints', '--no-timestamps',
            '--no-speech-thold', '0.5', '--suppress-nst', '--file', '-']
    if await asyncio.to_thread(_quiet, raw):
        return ''
    text = await _audio_process(args, raw, 'Speech transcription')
    return '' if text.upper() in ('[BLANK_AUDIO]', '[MUSIC]', '[SILENCE]') else text


async def chat(executable, args, payload, *, open_ended=False):
    # Finish CPU speech recognition before loading the language model. Replace
    # each private marker in place so the selected frame and tag stay together.
    transcripts = []
    last = payload['messages'][-1]
    parts = last['content']
    if isinstance(parts, list):
        samples = [part['audio'] for part in parts if part['type'] == 'studio_audio' and part['classify']]
        solo = any(part.get('solo') for part in parts)
        if samples:
            results = await _classify(samples, True) if solo else await _classify(samples)
        else:
            results = []
        labels = iter(results)
        for i, part in enumerate(parts):
            if part['type'] == 'studio_audio':
                sounds = next(labels) if part['classify'] else None
                lines = [sounds['text']] if sounds else []
                if part['transcribe']:
                    speech = await _transcribe(part['audio']) if not sounds or sounds['speech'] else ''
                    lines.append('Speech transcript · ' + (speech or 'No clear speech detected.'))
                text = '\n'.join(lines)
                transcripts.append(dict(tag=part['tag'], text=text))
                label = 'Local audio analysis (may contain errors, no direct audio input)'
                parts[i] = dict(type='text', text=f'\n{label} {json.dumps(text, ensure_ascii=False)}\n')
        if all(part['type'] == 'text' for part in parts):
            last['content'] = ''.join(part['text'] for part in parts)
    if isinstance(executable, _lm.Model):
        try:
            async with _lm.session(executable, int(args[1]), payload) as (client, url):
                reply = await _turn_reply(client, url, args, payload, open_ended)
        except (ClientError, OSError, subprocess.SubprocessError, asyncio.TimeoutError) as exc:
            raise ValueError('LM Studio did not respond. Check its local server, available memory and model settings.') from exc
    else:
        reply = await complete(executable, args, payload, open_ended=open_ended)
    if isinstance(reply, _PartialReply):
        return dict(reply=str(reply), incomplete=True, transcripts=transcripts)
    return dict(reply=reply, transcripts=transcripts)


async def _verify_modalities(client, url, payload):
    content = payload['messages'][-1]['content']
    if isinstance(content, str):
        return
    if any(item['type'] not in ('text', 'image_url', 'input_audio') for item in content):
        raise ValueError('Unprocessed media attachment. No media was sent.')
    async with client.get(url + '/props', allow_redirects=False, timeout=5) as response:
        if response.status != 200:
            raise ValueError('Cannot verify media support. Update llama-server or send text only.')
        props = await response.json()
    modes = props.get('modalities') if isinstance(props, dict) else None
    for part, mode in [('image_url', 'vision'), ('input_audio', 'audio')]:
        if (any(item['type'] == part for item in content)
                and (not isinstance(modes, dict) or modes.get(mode) is not True)):
            raise ValueError(f'The loaded runtime did not confirm {mode} input. No media was sent.')


class _PartialReply(str):
    """Keep a readable answer that must not be acted on as a finished reply."""


async def _completion(client, url, payload):
    async with client.post(url + '/v1/chat/completions', json=payload, allow_redirects=False) as response:
        if response.status != 200:
            raise ValueError('The model rejected this conversation. Check the template or shorten the context.')
        data = await response.json()
    choice = data['choices'][0]
    content = choice['message']['content']
    if isinstance(content, str) and content.lstrip().startswith('<think>'):
        # Some Qwen templates return the reasoning block inline.
        content = content.partition('</think>')[2]
    if not isinstance(content, str) or not content.strip():
        raise ValueError('Empty reply. Try a larger context or a shorter request.')
    # Keep whitespace intact at the join, including a token split inside a word.
    return content, choice.get('finish_reason'), data.get('usage')


def _continuation_budget(args, payload, usage):
    if '--ctx-size' not in args or not isinstance(usage, dict):
        return 0
    used = usage.get('total_tokens')
    if used is None:
        prompt, generated = usage.get('prompt_tokens'), usage.get('completion_tokens')
        if not all(type(n) is int and n > 0 for n in (prompt, generated)):
            return 0
        used = prompt + generated
    if type(used) is not int or used <= 0:
        return 0
    context = int(args[args.index('--ctx-size') + 1])
    # Allow for template changes when the assistant message becomes a prefix.
    return min(payload['max_tokens'], context - used - 64)


async def _finish_reply(client, url, args, payload):
    first, reason, usage = await _completion(client, url, payload)
    if reason != 'length':
        return first.strip()
    if payload.get('model', 'studio') != 'studio':
        # llama.cpp's assistant-prefix continuation fields are not portable.
        return _PartialReply(first.strip())
    budget = _continuation_budget(args, payload, usage)
    partial = _PartialReply(first.strip())
    if budget < 64:
        return partial
    # Continue the visible assistant text once, in this same llama-server.
    # Reuse the original profile and media. Never pass reasoning or tool calls.
    followup = dict(payload, messages=[*payload['messages'], dict(role='assistant', content=first)],
                    max_tokens=budget, continue_final_message=True, add_generation_prompt=False)
    try:
        tail, reason, _ = await _completion(client, url, followup)
    except (ClientError, OSError, asyncio.TimeoutError, ValueError, TypeError, KeyError, IndexError):
        return partial
    # Some templates echo the entire prefix. Don't repeat it or treat an
    # unchanged answer as a successful continuation.
    if tail.startswith(first):
        tail = tail[len(first):]
    if not tail.strip():
        return partial
    joined = (first + tail).strip()
    return joined if reason == 'stop' else _PartialReply(joined)


async def _turn_reply(client, url, args, payload, open_ended):
    reply = await _finish_reply(client, url, args, payload)
    if (not open_ended or isinstance(reply, _PartialReply)
            or not reply.rstrip(' \t\r\n*_').endswith(('?', '？'))):
        return reply
    # A bare media command leaves optional creative choices to the assistant.
    # Give it one retry in this process, keeping the same prefix, samples and
    # transcripts so neither model startup nor audio analysis runs twice.
    last = payload['messages'][-1]
    content = last['content']
    hint = ('\n\nFor this open-ended request, choose a subject and all optional details. '
            'Return the finished media prompt only.')
    content = content + hint if isinstance(content, str) else [*content, dict(type='text', text=hint)]
    retry = dict(payload, messages=[*payload['messages'][:-1], dict(last, content=content)])
    try:
        return await _finish_reply(client, url, args, retry)
    except (ClientError, OSError, asyncio.TimeoutError, ValueError, TypeError, KeyError, IndexError):
        return reply


async def complete(executable, args, payload, *, open_ended=False):
    key = secrets.token_urlsafe(32)
    env = {k: v for k, v in os.environ.items() if not k.startswith(('LLAMA_', 'HF_'))}
    env.update(LLAMA_API_KEY=key, HF_HUB_OFFLINE='1')
    installed = _lm_cuda_backend()
    if installed and Path(executable) == installed[0].resolve():
        env['PATH'] = str(installed[1]) + os.pathsep + env.get('PATH', '')
    with socket.socket() as sock:
        sock.bind(('127.0.0.1', 0))
        port = sock.getsockname()[1]
    url = f'http://127.0.0.1:{port}'
    proc = subprocess.Popen(
        [executable, *args, '--port', str(port)], stdin=subprocess.DEVNULL,
        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, env=env,
        creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))
    try:
        async with ClientSession(headers={'Authorization': 'Bearer ' + key},
                                 timeout=ClientTimeout(total=600), trust_env=False) as client:
            deadline = time.monotonic() + 180
            # On Windows a refused loopback connection can take two seconds
            # even if the server becomes ready immediately after that attempt.
            probe = ClientTimeout(total=3, sock_connect=.12)
            while time.monotonic() < deadline:
                if proc.poll() is not None:
                    raise ValueError('Model failed to load. Check llama-server version, GGUF compatibility, adapters and memory.')
                try:
                    async with client.get(url + '/health', allow_redirects=False, timeout=probe) as response:
                        if response.status == 200:
                            break
                except (ClientError, OSError, asyncio.TimeoutError):
                    pass
                await asyncio.sleep(.1)
            else:
                raise ValueError('Loading timed out. Try a smaller GGUF or context.')
            if proc.poll() is not None:
                raise ValueError('The runtime exited.')
            await _verify_modalities(client, url, payload)
            return await _turn_reply(client, url, args, payload, open_ended)
    finally:
        await _release(proc)


def _local_request(request):
    try:
        host = request.host
        name = host.split(']')[0].lstrip('[') if host.startswith('[') else host.partition(':')[0]
        return (name in ('localhost', '127.0.0.1', '::1')
                and ipaddress.ip_address(request.remote).is_loopback
                and request.headers.get('Origin', f'http://{host}') in (f'http://{host}', f'https://{host}')
                and request.content_type == 'application/json'
                and request.headers.get('X-Studio-Assistant') == '1')
    except (TypeError, ValueError):
        return False


def _models_loaded():
    """Probe the idle ComfyUI cache without returning or changing any models."""
    try:
        from comfy import model_management
        models = model_management.loaded_models()
        return isinstance(models, (list, tuple)) and bool(models)
    except (ImportError, AttributeError, RuntimeError, TypeError):
        # Older builds may lack this optional API. Avoid requesting evictions
        # if we cannot confirm that the engine is retaining model weights.
        return False


def register():
    from server import PromptServer
    server = PromptServer.instance
    catalog = Catalog()
    job = None
    lock = asyncio.Lock()

    async def handle(request):
        nonlocal catalog, job
        if not _local_request(request):
            raise web.HTTPForbidden()
        action = request.match_info['action']
        try:
            limit = 10 * 1024**2 if action == 'chat' else 262144
            if request.content_length is None or request.content_length > limit or request.headers.get('Content-Encoding'):
                raise ValueError('Request too large. Shorten the conversation or folder list.')
            data = await request.json()
            if action == 'info':
                    return web.json_response(dict(folders=folders(), runtime=bool(runtime()), lmStudio=bool(_lm.executable()),
                                                   preferredCheckpoint=_preferred_checkpoint(), **_speech_info()))
            if action == 'locate':
                locate(catalog.resolve(data['model'], data['location']))
                return web.json_response({})
            if action == 'cancel':
                if job and hmac.compare_digest(data['id'], job[0]):
                    await job[1]()
                return web.json_response({})
            if lock.locked() or server.prompt_queue.get_tasks_remaining():
                raise ValueError('Wait for generation and other assistant tasks to finish.')
            async with lock:
                if action == 'capacity':
                    return web.json_response(dict(loaded=_models_loaded()))
                if action == 'scan':
                    result = await asyncio.to_thread(Catalog(catalog.digests).scan, data['roots'], data.get('verify') is True)
                    catalog = result
                    return web.json_response(dict(models=result.models, profiles=result.profiles, presets=result.presets,
                                                  issues=result.issues, runtime=bool(runtime()), lmStudio=bool(result.managed), **_speech_info()))
                if action != 'chat':
                    raise web.HTTPNotFound()
                executable = catalog.managed.get(data.get('model')) or runtime(data.get('device'))
                if not executable:
                    raise ValueError('Install llama-server, then restart the local engine.')
                args, payload = await asyncio.to_thread(prepare, catalog, data)
                if server.prompt_queue.get_tasks_remaining():
                    raise ValueError('Wait for generation to finish.')
                if not isinstance(data.get('id'), str):
                    raise ValueError('Missing chat ID.')
                task = asyncio.create_task(chat(executable, args, payload, open_ended=data.get('openEnded') is True))
                stopping = False

                async def stop():
                    nonlocal stopping
                    if not stopping:
                        stopping = True
                        task.cancel()
                    # asyncio.wait does not propagate a disconnected client's
                    # cancellation to a task already releasing GPU resources.
                    await asyncio.wait({task})

                job = data['id'], stop
                try:
                    while not task.done():
                        await asyncio.wait({task}, timeout=.25)
                        if task.done():
                            break
                        if request.transport is None or request.transport.is_closing() or server.prompt_queue.get_tasks_remaining():
                            await stop()
                    return web.json_response(await task)
                except asyncio.CancelledError:
                    if not task.done():
                        await stop()
                    return web.json_response(dict(error='Stopped.'), status=409)
                finally:
                    job = None
        except ValueError as exc:
            return web.json_response(dict(error=str(exc) or 'Invalid request.'), status=400)
        except (TypeError, KeyError, AttributeError, IndexError, OverflowError):
            return web.json_response(dict(error='Check your profile, messages and folder paths.'), status=400)
        except (ClientError, OSError, subprocess.SubprocessError, asyncio.TimeoutError):
            return web.json_response(dict(error='Local runtime or file unavailable. Check the path and rescan.'), status=503)

    server.routes.post('/generation-studio/assistant/{action}')(handle)


if __name__ == '__main__' and sys.argv[1:] == ['--studio-classify']:
    _classify_worker()
