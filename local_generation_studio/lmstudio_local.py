"""Local macOS LM Studio bridge. Catalog reads never start a daemon or load weights."""

import asyncio
import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import subprocess
import sys
from contextlib import asynccontextmanager

from aiohttp import ClientError, ClientSession, ClientTimeout


def executable():
    exe = Path.home() / '.lmstudio/bin/lms'
    if sys.platform == 'darwin' and exe.is_file() and os.access(exe, os.X_OK):
        return str(exe)


def _read(path, limit=262144):
    if path.is_symlink() or not path.is_file() or path.stat().st_size > limit:
        raise ValueError('Invalid LM Studio metadata.')
    return json.loads(path.read_bytes())


def _fingerprint(files):
    stats = []
    for path in files:
        if path.resolve() != path or not path.is_file():
            raise ValueError('Local model files have moved. Rescan in Language models.')
        stat = path.stat()
        stats.append((str(path), stat.st_dev, stat.st_ino, stat.st_size, stat.st_mtime_ns))
    return hashlib.sha256(repr(stats).encode()).hexdigest()


def _profile(path):
    # Expose only supported scalar settings, never arbitrary app metadata,
    # template code, paths, tool definitions or server settings.
    config = _read(path)
    raw = {v['key']: v['value'] for section in ('load', 'operation')
           for v in config.get(section, {}).get('fields', [])}
    settings = {}
    for name, key, low, high in (
        ('context', 'llm.load.contextLength', 1024, 65536),
        ('temperature', 'llm.prediction.temperature', 0, 2),
        ('topP', 'llm.prediction.topPSampling', 0, 1),
        ('topK', 'llm.prediction.topKSampling', 1, 100000),
    ):
        val = raw.get(key)
        if isinstance(val, dict):
            val = val.get('value') if val.get('checked') else None
        if type(val) in (float, int) and low <= val <= high:
            settings[name] = int(val) if name in ('context', 'topK') else val
    system = raw.get('llm.prediction.systemPrompt')
    if isinstance(system, str) and len(system) <= 16384:
        settings['system'] = system
    return settings


class Model:
    """Only created from the installed local index, never from client-supplied identifiers."""
    def __init__(self, root, item):
        key, rel = item['defaultIdentifier'], item['indexedModelIdentifier']
        if not re.fullmatch(r'[A-Za-z0-9_][A-Za-z0-9._/-]{0,255}', key):
            raise ValueError('Unsupported model key.')
        self.path = root / rel
        if not self.path.is_relative_to(root) or self.path.resolve() != self.path or self.path == root:
            raise ValueError('Invalid LM Studio model location.')
        self.format = 'MLX' if item['format'] == 'safetensors' else 'GGUF'
        folder = self.path if self.format == 'MLX' else self.path.parent
        files = item['selfFiles']
        if not 0 < len(files) <= 1024:
            raise ValueError('Incomplete LM Studio file list.')
        self.files = tuple(root / f['relPath'] for f in files)
        if any(p.parent != folder or p.stat().st_size != f['sizeBytes'] for p, f in zip(self.files, files)):
            raise ValueError('Local files changed. Refresh the LM Studio library and rescan.')
        if self.format == 'MLX':
            if folder / 'config.json' not in self.files or not any(p.suffix == '.safetensors' for p in self.files):
                raise ValueError('Missing MLX weights or config.')
        elif self.path not in self.files or self.path.suffix.lower() != '.gguf':
            raise ValueError('Missing GGUF entry point.')
        self.fingerprint = _fingerprint(self.files)
        self.key, self.rel = key, rel
        self.name = str(item.get('displayName') or key)[:200]
        self.size = sum(p.stat().st_size for p in self.files)
        self.vision = bool(item.get('visionAdapter'))
        self.arch = str(item.get('arch') or '')
        self.quant = str((item.get('quant') or {}).get('name', ''))

    def validate(self):
        if _fingerprint(self.files) != self.fingerprint:
            raise ValueError('LM Studio model changed. Rescan and select it again.')

    def profiles(self, sources):
        real = Path.home() / '.lmstudio'
        found = []
        for source, app in [('LM Studio', real), ('Bionic', real / 'apps/bionic')]:
            if source not in sources:
                continue
            path = app / '.internal/user-concrete-model-default-config' / (self.rel + '.json')
            try:
                if path.resolve() == path:
                    settings = _profile(path)
                    if settings:
                        found.append((source, settings, path))
            except (OSError, ValueError, KeyError, AttributeError, TypeError, RecursionError):
                continue
        if len(found) == 2 and found[0][1] == found[1][1]:
            return [('LM Studio / Bionic', *found[0][1:])]
        return found


def models(root):
    if not executable() or root != Path.home() / '.lmstudio/models':
        return []
    try:
        index = _read(root.parent / '.internal/model-index-cache.json', 32 * 1024**2)['models']
    except (OSError, ValueError, KeyError, TypeError, RecursionError):
        return []
    result = []
    for item in index if isinstance(index, list) else ():
        try:
            if (item.get('domain') == 'llm' and item.get('deviceIdentifier') is None
                    and item.get('format') in ('gguf', 'safetensors')):
                result.append(Model(root, item))
        except (OSError, ValueError, KeyError, AttributeError, TypeError, RecursionError):
            continue
    return result


def _run(*args, timeout=15):
    exe = executable()
    if not exe:
        raise ValueError('Open LM Studio and enable its lms command, then rescan.')
    # Ignore server overrides and proxies inherited from the ComfyUI process.
    env = {k: v for k, v in os.environ.items()
           if not k.upper().startswith(('LMS_', 'LMSTUDIO_', 'LM_STUDIO_', 'NODE_OPTIONS'))
           and not k.upper().endswith('_PROXY')}
    env.update(NO_PROXY='*', LMS_SERVER_HOST='127.0.0.1')
    result = subprocess.run([exe, *args], stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                            stderr=subprocess.DEVNULL, timeout=timeout, env=env, cwd=Path.home())
    if result.returncode:
        if args[0] == 'load':
            raise ValueError('LM Studio could not load this model. Check its runtime, memory limit and available RAM.')
        raise ValueError('LM Studio did not complete the local operation. Check that LM Studio is running.')
    return json.loads(result.stdout) if '--json' in args else None


async def _cli(*args, **kwargs):
    task = asyncio.create_task(asyncio.to_thread(_run, *args, **kwargs))
    try:
        return await asyncio.shield(task)
    except asyncio.CancelledError:
        # A load/start can still succeed after the user presses Stop.
        # Finish the operation before cleaning up its exact instance.
        await asyncio.gather(task, return_exceptions=True)
        raise


def _listener(port):
    # The lms status command reports the port but not always the bind address.
    result = subprocess.run(['/usr/sbin/lsof', '-nP', f'-iTCP:{port}', '-sTCP:LISTEN', '-Fpn'],
                            stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=5)
    lines = result.stdout.decode().splitlines()
    pids = [line for line in lines if line.startswith('p')]
    addresses = {line[1:] for line in lines if line.startswith('n')}
    if (len(pids) != 1 or f'127.0.0.1:{port}' not in addresses
            or addresses - {f'127.0.0.1:{port}', f'[::1]:{port}'}):
        raise ValueError('LM Studio needs a loopback-only local server. Turn off Serve on Local Network.')
    return pids[0]


def _same(item, model):
    return (item.get('deviceIdentifier') is None and item.get('type') == 'llm'
            and item.get('modelKey') == model.key and item.get('path') == model.rel)


async def _cleanup(owned, identifier, port, started, initial, pid):
    try:
        if owned:
            current = await _cli('ps', '--json')
            if any(x.get('identifier') == identifier and x.get('deviceIdentifier') is None for x in current):
                await _cli('unload', identifier, timeout=60)
    finally:
        if started:
            status = await _cli('server', 'status', '--json')
            if status.get('running') and status.get('port') == port:
                if not pid or await asyncio.to_thread(_listener, port) == pid:
                    remaining = await _cli('ps', '--json')
                    if all(x.get('identifier') in initial and x.get('status') == 'idle' and not x.get('queued')
                           for x in remaining):
                        await _cli('server', 'stop')


@asynccontextmanager
async def session(model, context, payload):
    """Lease only a local model. Never evict a model or stop an existing server."""
    await asyncio.to_thread(model.validate)
    matching = [x for x in await _cli('ls', '--json') if x.get('modelKey') == model.key]
    if len(matching) != 1 or not _same(matching[0], model):
        raise ValueError('Model location is ambiguous or no longer local. Refresh LM Studio and rescan.')
    active = [x for x in await _cli('ps', '--json') if x.get('deviceIdentifier') is None]
    live = [x for x in active if x.get('type') == 'llm']
    if live and (len(live) != 1 or not _same(live[0], model) or live[0].get('status') != 'idle' or live[0].get('queued')):
        raise ValueError('LM Studio or Bionic has another model in use. Finish the task or unload the other model first.')
    owned = not live
    identifier = 'generation-studio-' + secrets.token_hex(16) if owned else live[0]['identifier']
    initial = {x['identifier'] for x in active}
    status = await _cli('server', 'status', '--json')
    port = status.get('port') or 1234
    if type(port) is not int or not 1 <= port <= 65535 or type(status.get('running')) is not bool:
        raise ValueError('Check LM Studio’s local server settings.')
    started, pid = False, None
    try:
        if owned:
            await _cli('load', model.key, '--identifier', identifier, '--ttl', '120',
                       '--context-length', str(context), '-y', timeout=300)
        ready = [x for x in await _cli('ps', '--json') if x.get('identifier') == identifier]
        if len(ready) != 1 or not _same(ready[0], model):
            raise ValueError('LM Studio did not confirm the selected local model. Rescan and try again.')
        images = isinstance(payload['messages'][-1]['content'], list)
        if images and ready[0].get('vision') is not True:
            raise ValueError('LM Studio did not confirm vision for this model. No media was sent.')
        if not status['running']:
            # Recheck after potentially slow loading. Never take ownership
            # of a server started independently during the load.
            status = await _cli('server', 'status', '--json')
            if not status.get('running'):
                started = True
                await _cli('server', 'start', '--bind', '127.0.0.1', '--port', str(port))
        status = await _cli('server', 'status', '--json')
        if not status.get('running') or status.get('port') != port:
            raise ValueError('LM Studio’s local server changed during startup. Try again.')
        pid = await asyncio.to_thread(_listener, port)
        url = f'http://127.0.0.1:{port}'
        async with ClientSession(timeout=ClientTimeout(total=600), trust_env=False) as client:
            async with client.get(url + '/api/v1/models', allow_redirects=False, timeout=12) as res:
                if res.status in (401, 403):
                    raise ValueError('LM Studio requires API authentication. No credentials or messages were sent.')
                if res.status != 200:
                    raise ValueError('Could not confirm the local LM Studio server. No messages were sent.')
                models_info = (await res.json()).get('models', [])
            matches = [m for m in models_info if any(i.get('id') == identifier for i in m.get('loaded_instances', []))]
            if len(matches) != 1 or images and matches[0].get('capabilities', {}).get('vision') is not True:
                raise ValueError('LM Studio could not verify the loaded model and its input support. No messages were sent.')
            payload['model'] = identifier
            if not payload['stop']:
                del payload['stop']
            yield client, url
    finally:
        cleanup = asyncio.create_task(_cleanup(owned, identifier, port, started, initial, pid))
        try:
            await asyncio.shield(cleanup)
        except asyncio.CancelledError:
            await cleanup
            raise
