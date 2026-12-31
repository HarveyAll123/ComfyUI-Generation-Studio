"""Exercise local planning and runtime controls without loading real weights."""

import asyncio
import base64
import io
import importlib.util
import json
import os
from pathlib import Path
import struct
import sys
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import unittest
from unittest.mock import AsyncMock, MagicMock, patch

source = Path(__file__).resolve().parents[1] / 'local_generation_studio' / 'assistant_runtime.py'
spec = importlib.util.spec_from_file_location('studio_assistant', source)
runtime = importlib.util.module_from_spec(spec)
spec.loader.exec_module(runtime)


def gguf(name='Test', role='model', architecture='test', **extra):
    def string(value):
        return struct.pack('<Q', len(value)) + value.encode()
    metadata = {'general.name': name, 'general.type': role, 'general.architecture': architecture}
    def value(v):
        if isinstance(v, list):
            return struct.pack('<IIQ', 9, 8, len(v)) + b''.join(map(string, v))
        if type(v) is bool:
            return struct.pack('<I?', 7, v)
        if isinstance(v, int):
            return struct.pack('<II', 4, v)
        return struct.pack('<I', 8) + string(v)
    metadata.update(extra)
    return struct.pack('<4sIQQ', b'GGUF', 3, 1, len(metadata)) + b''.join(
        string(k) + value(v) for k, v in metadata.items())


def snapshot(width=4):
    from PIL import Image
    buf = io.BytesIO()
    Image.new('RGB', (width, 4)).save(buf, format='JPEG')
    return 'data:image/jpeg;base64,' + base64.b64encode(buf.getvalue()).decode()


def wav(size=32):
    header = struct.pack('<4sI8sIHHIIHH4sI', b'RIFF', 36 + size, b'WAVEfmt ', 16, 1, 1,
                         16000, 32000, 2, 16, b'data', size)
    return 'data:audio/wav;base64,' + base64.b64encode(header + bytes(size)).decode()


def projector(width=2048, audio=False):
    return gguf('Projector', 'mmproj', 'clip', **{
        'general.tags': ['vision', 'test'], 'clip.has_vision_encoder': True,
        'clip.vision.projection_dim': width, 'clip.has_audio_encoder': audio,
        'clip.audio.projection_dim': width})


def request(entry, **kwargs):
    return dict(model=entry['id'], location=entry['locations'][0]['path'], device='cpu', adapters=[],
                messages=[dict(role='system', content='brief'), dict(role='user', content='hello')],
                settings=dict(context=2048, temperature=.6, topP=.9), **kwargs)


class Fixtures(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.items = [dict(path=str(self.root), source='Folder')]

    def test_shared_split_checkpoint_tracks_every_part_and_vision(self):
        a = self.root / 'Model-00001-of-00002.gguf'
        b = self.root / 'Model-00002-of-00002.gguf'
        a.write_bytes(gguf(**{'test.embedding_length': 2048}))
        b.write_bytes(gguf(**{'split.count': 2, 'split.no': 1}))
        (self.root / 'mmproj.gguf').write_bytes(projector())
        catalog = runtime.Catalog().scan([dict(path=str(self.root), source=s)
                                          for s in ('LM Studio', 'Bionic')])
        self.assertEqual(catalog.issues, [])
        self.assertEqual(len(catalog.models), 1)
        item = catalog.models[0]
        self.assertEqual(item['size'], a.stat().st_size + b.stat().st_size)
        self.assertEqual(item['disk'], item['size'])
        self.assertEqual(len(item['locations']), 1)
        self.assertTrue(item['vision'])
        self.assertEqual(catalog.resolve(item['id'], str(a)), a)
        b.write_bytes(b'incomplete')
        with self.assertRaisesRegex(ValueError, 'changed'):
            catalog.resolve(item['id'], str(a))

    def test_split_checkpoint_missing_or_misnumbered(self):
        a = self.root / 'Model-00001-of-00002.gguf'
        b = self.root / 'Model-00002-of-00002.gguf'
        a.write_bytes(gguf(**{'split.count': 2}))
        self.assertFalse(runtime.Catalog().scan(self.items).models)
        b.write_bytes(gguf(**{'split.count': 3, 'split.no': 1}))
        self.assertFalse(runtime.Catalog().scan(self.items).models)
        b.write_bytes(gguf(**{'split.count': 2, 'split.no': 0}))
        self.assertFalse(runtime.Catalog().scan(self.items).models)

    def test_verification_hashes_subsequent_shards(self):
        for name in ('A', 'B'):
            (self.root / f'{name}-00001-of-00002.gguf').write_bytes(gguf())
            (self.root / f'{name}-00002-of-00002.gguf').write_bytes(
                gguf(name, **{'split.count': 2, 'split.no': 1}))
        catalog = runtime.Catalog().scan(self.items, verify=True)
        self.assertEqual(len(catalog.models), 2)
        self.assertTrue(all(m['id'].startswith('sha256-') for m in catalog.models))

    def test_physical_identity_and_digest(self):
        name = self.root / 'one.gguf'
        name.write_bytes(gguf())
        os.link(name, self.root / 'linked.gguf')
        (self.root / 'other.gguf').write_bytes(gguf())
        (self.root / 'quant.gguf').write_bytes(gguf() + b'Q')
        self.assertEqual(3, len(runtime.Catalog().scan(self.items).models))
        cat = runtime.Catalog().scan(self.items, True)
        self.assertEqual(2, len(cat.models))
        combined = next(m for m in cat.models if m['id'].startswith('sha256-'))
        self.assertEqual(len(gguf()) * 2, combined['disk'])
        self.assertEqual(3, len(combined['locations']))
        self.assertEqual(cat.models, runtime.Catalog(cat.digests).scan(self.items).models)

    def test_auto_prefers_separate_cuda_package_and_honors_explicit_cpu_or_override(self):
        root = self.root / '.generation-studio/runtimes'
        exe = 'llama-server.exe' if os.name == 'nt' else 'llama-server'
        cpu = root / 'llama' / exe
        cuda = root / 'llama-cuda' / exe
        for path in (cpu, cuda):
            path.parent.mkdir(parents=True)
            path.touch(mode=0o755)
        with patch.object(runtime.Path, 'home', return_value=self.root), patch.dict(os.environ, GENERATION_STUDIO_LLAMA_SERVER=''):
            self.assertEqual(runtime.runtime('auto'), str(cpu.resolve()))
            cuda.with_name('ggml-cuda.dll' if os.name == 'nt' else 'libggml-cuda.so').touch()
            self.assertEqual(runtime.runtime('auto'), str(cuda.resolve()))
            self.assertEqual(runtime.runtime('cpu'), str(cpu.resolve()))
            os.environ['GENERATION_STUDIO_LLAMA_SERVER'] = str(cpu)
            self.assertEqual(runtime.runtime('auto'), str(cpu.resolve()))

    def test_auto_memory_margin_includes_attached_projector_and_adapters(self):
        adapter = self.root / 'adapter.gguf'
        catalog, model = self.pair()
        args, body = runtime.prepare(catalog, dict(request(model), device='auto'))
        self.assertEqual(args[args.index('--fit-target') + 1], '2048')
        self.assertEqual(args[args.index('--gpu-layers') + 1], 'auto')
        self.assertNotIn('--device', args)
        self.assertNotIn('--threads', args)
        adapter.write_bytes(gguf('Delta', 'adapter', 'qwen4exp') + bytes(2**20))
        catalog = runtime.Catalog().scan(self.items)
        delta = next(m for m in catalog.models if m['adapter'])
        image = dict(type='image', tag='@Image-1', name='still.jpg', images=[snapshot()])
        data = request(model, attachments=[image])
        data['adapters'] = [dict(id=delta['id'], location=str(adapter.resolve()), strength=.7)]
        args, gpu_payload = runtime.prepare(catalog, dict(data, device='auto'))
        self.assertEqual(args[args.index('--fit-target') + 1], '2050')
        self.assertIn('--mmproj', args)
        self.assertNotIn('--no-mmproj-offload', args)
        args, cpu_payload = runtime.prepare(catalog, data)
        self.assertNotIn('--fit-target', args)
        self.assertEqual(args[args.index('--gpu-layers') + 1], '0')
        self.assertEqual(args[args.index('--device') + 1], 'none')
        self.assertEqual(cpu_payload, gpu_payload)
        self.assertEqual(cpu_payload['max_tokens'], body['max_tokens'])

    def test_profile_isolation_and_adapter_removal(self):
        model = self.root / 'model.gguf'
        adapter = self.root / 'delta.gguf'
        model.write_bytes(gguf())
        adapter.write_bytes(gguf('Delta', 'adapter'))
        cat = runtime.Catalog().scan(self.items)
        base = next(m for m in cat.models if not m['adapter'])
        delta = next(m for m in cat.models if m['adapter'])
        data = request(base)
        data['adapters'] = [dict(id=delta['id'], location=str(adapter.resolve()), strength=.7)]
        data['settings'].update(system='Director')
        args, body = runtime.prepare(cat, data)
        self.assertIn('--offline', args)
        self.assertIn(str(adapter.resolve()) + ':0.7', args)
        self.assertTrue(body['messages'][0]['content'].startswith('Director'))
        for text in ['Writer', 'Producer']:
            other = request(base)
            other['settings']['system'] = text
            args, body = runtime.prepare(cat, other)
            self.assertNotIn('--lora-scaled', args)
            self.assertEqual(text + '\n\nbrief', body['messages'][0]['content'])
        adapter.unlink()
        with self.assertRaises(ValueError):
            runtime.prepare(cat, data)
        model.write_bytes(gguf('Changed'))
        with self.assertRaises(ValueError):
            runtime.prepare(cat, request(base))

    def pair(self, width=2048, audio=False):
        (self.root / 'chat.gguf').write_bytes(gguf(architecture='qwen4exp', **{
            'general.tags': ['chat'], 'qwen4exp.embedding_length': 2048}))
        (self.root / 'mmproj.gguf').write_bytes(projector(width, audio))
        catalog = runtime.Catalog().scan(self.items)
        self.assertEqual(1, len(catalog.models))
        return catalog, catalog.models[0]

    def test_projector_is_opt_in_and_scoped_to_last_turn(self):
        catalog, model = self.pair()
        self.assertTrue(model['vision'])
        self.assertFalse(model['audio'])
        self.assertEqual(model['projectorSize'], len(projector()))
        args, _ = runtime.prepare(catalog, request(model))
        self.assertIn('--no-mmproj', args)
        self.assertNotIn('--mmproj', args)
        image = snapshot()
        req = request(model, attachments=[
            dict(type='image', name='still.jpg', tag='@Image-1', images=[image]),
            dict(type='video', name='clip.mp4', tag='@Video-1', images=[image] * 3)])
        args, body = runtime.prepare(catalog, req)
        self.assertIn('--no-mmproj-offload', args)
        self.assertNotIn('--no-mmproj', args)
        self.assertEqual(str((self.root / 'mmproj.gguf').resolve()), args[args.index('--mmproj')+1])
        self.assertEqual('hello', req['messages'][-1]['content'])
        self.assertEqual('brief', body['messages'][0]['content'])
        parts = body['messages'][-1]['content']
        self.assertIn('@Image-1', parts[0]['text'])
        self.assertIn('@Video-1', parts[2]['text'])
        self.assertEqual([image] * 4, [part['image_url']['url'] for part in parts if part['type'] == 'image_url'])
        self.assertIn('hello', parts[-1]['text'])
        (self.root / 'mmproj.gguf').write_bytes(b'changed')
        with self.assertRaisesRegex(ValueError, 'changed'):
            runtime.prepare(catalog, req)

    def test_incompatible_and_ambiguous_projectors(self):
        _, model = self.pair(1024)
        self.assertFalse(model['vision'])
        (self.root / 'second-mmproj.gguf').write_bytes(projector())
        catalog, model = self.pair()
        self.assertFalse(model['vision'])
        self.assertTrue(catalog.issues)
        with self.assertRaisesRegex(ValueError, 'matched vision'):
            runtime.prepare(catalog, request(model, attachments=[
                dict(type='image', tag='@Image-1', name='frame.jpg', images=[snapshot()])]))

    def test_unlabelled_projector_cannot_guess_between_equal_width_models(self):
        self.pair()
        (self.root / 'other.gguf').write_bytes(gguf('Different', architecture='other', **{
            'other.embedding_length': 2048}))
        catalog = runtime.Catalog().scan(self.items)
        self.assertEqual(2, len(catalog.models))
        self.assertFalse(any(model['vision'] for model in catalog.models))

    def test_wav_requires_encoder_and_valid_header(self):
        catalog, model = self.pair()
        sample = dict(type='audio', name='sound.wav', tag='@Audio-1', audio=wav())
        with self.assertRaisesRegex(ValueError, 'audio encoder'):
            runtime.prepare(catalog, request(model, attachments=[sample]))
        catalog, model = self.pair(audio=True)
        self.assertTrue(model['audio'])
        args, body = runtime.prepare(catalog, request(model, attachments=[sample]))
        self.assertIn('--mmproj', args)
        audio = body['messages'][-1]['content'][1]
        self.assertEqual(dict(type='input_audio', input_audio=dict(
            format='wav', data=sample['audio'].split(',')[1])), audio)
        with self.assertRaisesRegex(ValueError, '30 seconds'):
            runtime.prepare(catalog, request(model, attachments=[dict(sample, audio=wav(500000))] * 2))
        with self.assertRaisesRegex(ValueError, 'PCM WAV'):
            runtime.prepare(catalog, request(model, attachments=[dict(sample, audio='data:audio/wav;base64,AAAA')]))

    def test_reject_bad_media(self):
        catalog, model = self.pair()
        item = dict(type='image', tag='@Image-1', name='still.jpg', images=[snapshot()])
        for image in ['https://example.com', 'file:///etc', 'data:image/jpeg;base64,AAAA',
                      'data:image/jpeg;base64,*', snapshot(1025)]:
            with self.assertRaises(ValueError):
                runtime.prepare(catalog, request(model, attachments=[dict(item, images=[image])]))
        nine = [dict(item, tag=f'@Image-{i}') for i in range(1, 10)]
        _, payload = runtime.prepare(catalog, request(model, attachments=nine))
        self.assertEqual(9, sum(p['type'] == 'image_url' for p in payload['messages'][-1]['content']))
        for items in [nine + [item], nine[:8] + [dict(item, type='video')],
                      [dict(item, type='video', images=item['images'] * 3)] * 5,
                      [dict(item, images=[])], [dict(item, images=item['images'] * 2)],
                      [dict(item, url='https://example.com')]]:
            with self.assertRaises(ValueError):
                runtime.prepare(catalog, request(model, attachments=items))

    def test_ollama_manifest(self):
        manifests = self.root / 'manifests/registry/library/test'
        manifests.mkdir(parents=True)
        (self.root / 'blobs').mkdir()
        layers = []
        for n, (role, blob) in enumerate([('model', gguf()), ('adapter', gguf('Delta', 'adapter')),
                                           ('system', b'Director'), ('params', b'{"top_p":0.8}'), ('projector', projector())]):
            digest = str(n) * 64
            (self.root / 'blobs' / ('sha256-' + digest)).write_bytes(blob)
            layers.append(dict(mediaType='application/vnd.ollama.image.' + role,
                               digest='sha256:' + digest, size=len(blob)))
        manifest = manifests / 'latest'
        manifest.write_text(json.dumps(dict(layers=layers)), encoding='utf-8')
        roots = [dict(source='Ollama', path=str(self.root))]
        cat = runtime.Catalog().scan(roots)
        p = cat.profiles[0]
        self.assertEqual(1, len(p['adapters']))
        self.assertTrue(cat.by_id[p['model']]['vision'])
        self.assertEqual(dict(topP=.8, system='Director'), p['settings'])
        manifest.write_bytes(b'{}')
        with self.assertRaisesRegex(ValueError, 'changed'):
            runtime.prepare(cat, request(cat.by_id[p['model']], profile=p['id']))
        self.assertTrue(runtime.Catalog().scan(roots).issues)

    def test_presets_are_settings_only(self):
        (self.root / 'models').mkdir()
        (self.root / 'config-presets').mkdir()
        preset = self.root / 'config-presets' / 'Director.json'
        preset.write_bytes(b'{"temperature":0.45}')
        result = runtime.Catalog().scan([dict(source='LM Studio', path=str(self.root / 'models'))])
        self.assertEqual(result.presets[0]['data'], {'temperature': .45})
        self.assertFalse(result.models)

    def test_local_origin(self):
        req = SimpleNamespace(host='127.0.0.1:8188', remote='127.0.0.1', content_type='application/json',
                              headers={'Origin': 'http://127.0.0.1:8188', 'X-Studio-Assistant': '1'})
        self.assertTrue(runtime._local_request(req))
        req.headers['Origin'] = 'https://example.com'
        self.assertFalse(runtime._local_request(req))
        req.remote = '192.168.0.4'
        req.headers.pop('Origin')
        self.assertFalse(runtime._local_request(req))


class Routes(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        routes = runtime.web.RouteTableDef()
        self.queue = MagicMock()
        self.queue.get_tasks_remaining.return_value = 0
        server = SimpleNamespace(routes=routes, prompt_queue=self.queue)
        self.models = MagicMock()
        self.enterContext(patch.dict(sys.modules, {
            'server': SimpleNamespace(PromptServer=SimpleNamespace(instance=server)),
            'comfy': SimpleNamespace(model_management=self.models)
        }))
        runtime.register()
        self.handle = next(iter(routes)).handler

    def req(self, action, **data):
        return SimpleNamespace(match_info={'action': action}, host='localhost:8188', remote='127.0.0.1',
                               content_type='application/json', headers={'X-Studio-Assistant': '1'},
                               content_length=32, json=AsyncMock(return_value=data),
                               transport=SimpleNamespace(is_closing=lambda: False))

    async def test_capacity_is_a_read_only_idle_local_boolean(self):
        for models, expected in [([object()], True), ([], False), (None, False)]:
            self.models.loaded_models.return_value = models
            response = await self.handle(self.req('capacity'))
            self.assertEqual(json.loads(response.body), dict(loaded=expected))
        self.models.loaded_models.side_effect = AttributeError
        self.assertEqual(json.loads((await self.handle(self.req('capacity'))).body), dict(loaded=False))
        self.models.loaded_models.reset_mock()
        self.queue.get_tasks_remaining.return_value = 1
        self.assertEqual((await self.handle(self.req('capacity'))).status, 400)
        self.queue.get_tasks_remaining.return_value = 0
        remote = self.req('capacity')
        remote.remote = '192.168.0.2'
        with self.assertRaises(runtime.web.HTTPForbidden):
            await self.handle(remote)
        self.models.loaded_models.assert_not_called()
        self.models.unload_all_models.assert_not_called()

    async def test_duplicate_stops_and_chat_wait_for_release(self):
        started, releasing, released = asyncio.Event(), asyncio.Event(), asyncio.Event()

        async def fake_chat(*args, **kwargs):
            started.set()
            try:
                await asyncio.Future()
            finally:
                releasing.set()
                await released.wait()

        with patch.object(runtime, 'runtime', return_value='mock') as choose, \
                patch.object(runtime, 'prepare', return_value=([], {})), \
                patch.object(runtime, 'chat', new=AsyncMock(side_effect=fake_chat)) as chat:
            active = asyncio.create_task(self.handle(self.req('chat', id='test', device='auto', openEnded=True)))
            await asyncio.wait_for(started.wait(), timeout=3)
            choose.assert_called_once_with('auto')
            chat.assert_awaited_once_with('mock', [], {}, open_ended=True)
            self.assertEqual((await self.handle(self.req('capacity'))).status, 400)
            await self.handle(self.req('cancel', id='unrelated'))
            self.assertFalse(releasing.is_set())
            first = asyncio.create_task(self.handle(self.req('cancel', id='test')))
            await asyncio.wait_for(releasing.wait(), timeout=3)
            second = asyncio.create_task(self.handle(self.req('cancel', id='test')))
            await asyncio.sleep(0)
            self.assertFalse(first.done() or second.done() or active.done())
            released.set()
            self.assertEqual([r.status for r in await asyncio.gather(first, second, active)], [200, 200, 409])
            self.assertEqual((await self.handle(self.req('capacity'))).status, 200)


class Continuation(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.args = ['--ctx-size', '4096']
        self.payload = dict(messages=[dict(role='system', content='Use the selected profile.'),
                                      dict(role='user', content='Tell me a story.')],
                            max_tokens=2048, temperature=.6, top_p=.9, stop=['END'], stream=False)
        self.spawn = self.enterContext(patch.object(runtime.subprocess, 'Popen'))
        self.spawn.return_value.poll.return_value = None
        client = self.enterContext(patch.object(runtime, 'ClientSession'))
        self.session = client.return_value.__aenter__.return_value
        self.session.get = MagicMock()
        check = self.session.get.return_value.__aenter__.return_value
        check.status = 200
        check.json = AsyncMock(return_value={'modalities': {'vision': True}})
        self.session.post = MagicMock()
        self.response = self.session.post.return_value.__aenter__.return_value
        self.response.status = 200

    def answer(self, text, reason='stop', used=3000):
        return dict(choices=[dict(message=dict(content=text, reasoning_content='private'),
                                  finish_reason=reason)], usage=dict(total_tokens=used))

    async def simulate(self, *responses, open_ended=False):
        self.response.json = AsyncMock(side_effect=responses)
        return await runtime.chat('mock', self.args, self.payload, open_ended=open_ended)

    async def test_open_ended_retry_reuses_one_llm_and_one_audio_analysis(self):
        image = dict(type='image_url', image_url={'url': snapshot()})
        self.payload['messages'][-1]['content'] = [
            image, dict(type='studio_audio', audio=wav(), tag='@Audio-1', transcribe=True, classify=False),
            dict(type='text', text='Make a video')]
        with patch.object(runtime, '_transcribe', return_value='A spoken line.') as transcribe:
            result = await self.simulate(self.answer('**What style?**'), self.answer('A long dolly shot.'), open_ended=True)
        self.assertEqual(result['reply'], 'A long dolly shot.')
        self.assertIn('A spoken line.', result['transcripts'][0]['text'])
        transcribe.assert_awaited_once()
        self.spawn.assert_called_once()
        self.spawn.return_value.kill.assert_called_once()
        self.spawn.return_value.wait.assert_called_once()
        first, second = (call.kwargs['json'] for call in self.session.post.call_args_list)
        self.assertEqual(first['messages'][:-1], second['messages'][:-1])
        first_content = first['messages'][-1]['content']
        retry_content = second['messages'][-1]['content']
        self.assertEqual(retry_content[:-1], first_content)
        self.assertEqual(retry_content[0], image)
        self.assertIn('A spoken line.', retry_content[1]['text'])
        self.assertIn('choose a subject', retry_content[-1]['text'])
        self.assertNotIn('openEnded', first)

    async def test_only_bare_requests_retry_once_and_preserve_questions_on_failure(self):
        question = self.answer('What subject？')
        for bare, answers, expected in [
            (False, [question], 'What subject？'),
            (True, [self.answer('A quiet forest.')], 'A quiet forest.'),
            (True, [question, self.answer('What time?')], 'What time?'),
            (True, [question, asyncio.TimeoutError()], 'What subject？'),
            (True, [self.answer('Which one?', 'length', 4096)], 'Which one?'),
        ]:
            with self.subTest(bare=bare, expected=expected):
                self.spawn.reset_mock()
                self.session.post.reset_mock()
                result = await self.simulate(*answers, open_ended=bare)
                self.assertEqual(result['reply'], expected)
                self.assertEqual(self.session.post.call_count, len(answers))
                self.spawn.assert_called_once()
                self.spawn.return_value.wait.assert_called_once()

    async def test_stop_during_open_ended_retry_releases_process(self):
        with self.assertRaises(asyncio.CancelledError):
            await self.simulate(self.answer('Which scene?'), asyncio.CancelledError(), open_ended=True)
        self.spawn.assert_called_once()
        self.spawn.return_value.kill.assert_called_once()
        self.spawn.return_value.wait.assert_called_once()

    async def test_continues_in_place_with_original_profile_and_media(self):
        self.payload['messages'][-1]['content'] = [dict(type='image_url'), dict(type='text', text='Describe')]
        result = await self.simulate(self.answer('The sun over the moun', 'length'), self.answer('tains.'))
        self.assertEqual(result, dict(reply='The sun over the mountains.', transcripts=[]))
        self.spawn.assert_called_once()
        self.spawn.return_value.kill.assert_called_once()
        first, following = self.session.post.call_args_list
        self.assertEqual(first.args, following.args)
        self.assertEqual(first.kwargs['json'], self.payload)
        self.assertEqual(len(self.payload['messages']), 2)
        self.assertEqual(following.kwargs['json'], dict(
            self.payload, max_tokens=1032, continue_final_message=True, add_generation_prompt=False,
            messages=[*self.payload['messages'], dict(role='assistant', content='The sun over the moun')]))

    async def test_no_budget_or_unknown_usage_returns_partial_without_retry(self):
        for used in (4050, 4096, 0, None, 'unknown'):
            with self.subTest(used=used):
                self.session.post.reset_mock()
                result = await self.simulate(self.answer('First part', 'length', used))
                self.assertEqual(result, dict(reply='First part', transcripts=[], incomplete=True))
                self.session.post.assert_called_once()

    async def test_second_cutoff_is_visible_and_never_retried(self):
        first = self.answer('Chapter 1\n', 'length')
        first['usage'] = dict(prompt_tokens=256, completion_tokens=2048)
        result = await self.simulate(first, self.answer('The lake', 'length'))
        self.assertEqual(result, dict(reply='Chapter 1\nThe lake', transcripts=[], incomplete=True))
        self.assertEqual(self.session.post.call_count, 2)

    async def test_failed_or_empty_continuation_preserves_partial(self):
        for tail in (asyncio.TimeoutError(), self.answer(''), {}, self.answer('Chapter 1')):
            with self.subTest(tail=type(tail)):
                result = await self.simulate(self.answer('Chapter 1', 'length'), tail)
                self.assertEqual(result, dict(reply='Chapter 1', transcripts=[], incomplete=True))

    async def test_normal_stop_does_not_continue(self):
        result = await self.simulate(self.answer('An intentional stop'))
        self.assertEqual(result, dict(reply='An intentional stop', transcripts=[]))
        self.session.post.assert_called_once()

    async def test_stop_while_continuing_unloads_runtime(self):
        with self.assertRaises(asyncio.CancelledError):
            await self.simulate(self.answer('First part', 'length'), asyncio.CancelledError())
        self.spawn.return_value.kill.assert_called_once()
        self.spawn.return_value.wait.assert_called_once()


class Stop(unittest.IsolatedAsyncioTestCase):
    async def test_local_speech_opt_in_and_private_pipes(self):
        with TemporaryDirectory() as tmp, patch.object(runtime.Path, 'home', return_value=Path(tmp)):
            root = Path(tmp)
            (root / 'text.gguf').write_bytes(gguf())
            catalog = runtime.Catalog().scan([dict(path=tmp, source='Folder')])
            item = dict(type='audio', tag='@Audio-1', name='speech.wav', audio=wav())
            with self.assertRaisesRegex(ValueError, 'audio encoder'):
                runtime.prepare(catalog, request(catalog.models[0], attachments=[item], transcribe='yes'))
            args, payload = runtime.prepare(catalog, request(catalog.models[0], attachments=[item], transcribe=True))
            self.assertIn('--no-mmproj', args)
            self.assertFalse(runtime._speech_info()['transcription'])
            with self.assertRaisesRegex(ValueError, 'whisper-cli'):
                await runtime.chat('mock', args, payload)
            folder = root / '.generation-studio/runtimes/whisper'
            folder.mkdir(parents=True)
            cli = folder / ('whisper-cli.exe' if os.name == 'nt' else 'whisper-cli')
            cli.write_bytes(b'placeholder')
            cli.chmod(0o755)
            (folder / 'ggml-large-v3-turbo.bin').write_bytes(b'fixture')
            self.assertEqual(runtime._speech_info(), dict(transcription=True,
                            transcriptionModel='ggml-large-v3-turbo.bin', transcriptionSize=7,
                            classification=False, classificationModel=None, classificationSize=0, soloVoice=False))
            with patch.object(runtime.subprocess, 'Popen') as spawn, patch.object(runtime, 'complete') as reply, \
                    patch.object(runtime, '_quiet', return_value=False):
                proc = spawn.return_value
                proc.communicate.return_value = (b'bonjour', None)
                proc.returncode = 0
                proc.poll.return_value = 0
                reply.return_value = 'ok'
                result = await runtime.chat('mock', args, payload)
                self.assertEqual(result, dict(reply='ok', transcripts=[dict(tag='@Audio-1', text='Speech transcript · bonjour')]))
                cmd = spawn.call_args.args[0]
                self.assertIn('--no-gpu', cmd)
                self.assertEqual(cmd[cmd.index('--language') + 1], 'auto')
                self.assertEqual(cmd[cmd.index('--file') + 1], '-')
                self.assertLessEqual(int(cmd[cmd.index('--threads') + 1]), 4)
                self.assertTrue(proc.communicate.call_args.kwargs['input'].startswith(b'RIFF'))
                text = reply.call_args.args[2]['messages'][-1]['content']
                self.assertIn('bonjour', text)
                self.assertIn('transcript', text)
                self.assertNotIn('base64', text)

    async def test_transcription_cancel_stops_process(self):
        with patch.object(runtime, '_whisper', return_value=('cli', 'model')), patch.object(runtime.subprocess, 'Popen') as spawn:
            proc = spawn.return_value
            proc.poll.return_value = None
            with patch.object(runtime.asyncio, 'to_thread', new=AsyncMock(side_effect=[asyncio.CancelledError, 0])):
                with self.assertRaises(asyncio.CancelledError):
                    await runtime._audio_process(['mock'], b'', 'test')
            proc.kill.assert_called_once()

    def test_audio_windows_overlap_and_threshold(self):
        for count in (10000, 159999, 160001, 199999, 400001, 480000):
            windows = list(runtime._windows(count))
            self.assertEqual(windows[0][0], 0)
            self.assertEqual(windows[-1][-1], count)
            for i, (start, end) in enumerate(windows):
                self.assertGreater(end, start)
                self.assertLessEqual(end - start, 160000)
                if i:
                    self.assertLessEqual(start - windows[i-1][0], 80000)
                    self.assertLess(start, windows[i-1][1])
        self.assertTrue(runtime._quiet(bytes(80000)))
        self.assertEqual(('uncertain', False), runtime._sound_labels([.01, .29], ['Speech', 'Voice']))
        self.assertEqual(('Speech 70%', True), runtime._sound_labels([.70, .18], ['Speech', 'Voice']))

    def test_solo_pitch_gate_rejects_ambiguous_and_mixed_audio(self):
        scores = [0.] * 527
        scores[0] = .95
        self.assertTrue(runtime._isolated_speech(scores))
        for label in (4, 16, 27, 69, 70, 137, 138, 501):
            mixed = scores.copy()
            mixed[label] = .2
            self.assertFalse(runtime._isolated_speech(mixed))
        scores[0] = .5
        self.assertFalse(runtime._isolated_speech(scores))

    async def test_combined_audio_skips_whisper_without_speech(self):
        with TemporaryDirectory() as tmp:
            (Path(tmp) / 'text.gguf').write_bytes(gguf())
            catalog = runtime.Catalog().scan([dict(path=tmp, source='Folder')])
            item = dict(type='audio', tag='@Audio-1', name='sound.wav', audio=wav())
            args, payload = runtime.prepare(catalog, request(catalog.models[0], attachments=[item],
                                                            transcribe=True, classify=True))
            with patch.object(runtime, '_classify') as classify, patch.object(runtime, '_transcribe') as whisper, \
                    patch.object(runtime, 'complete', return_value='ok'):
                classify.return_value = [dict(text='0.0–10.0 s · Bird 88%', speech=False)]
                response = await runtime.chat('mock', args, payload)
                classify.assert_awaited_once_with([item['audio']])
                whisper.assert_not_called()
                self.assertIn('Bird 88%', response['transcripts'][0]['text'])
                self.assertIn('No clear speech', response['transcripts'][0]['text'])
                self.assertNotIn('base64', str(payload))

    async def test_classifier_isolated_offline(self):
        with patch.object(runtime, '_classifier', return_value=True), patch.object(runtime, '_audio_process') as proc:
            proc.return_value = '[{"speech": false, "text": "uncertain"}]'
            results = await runtime._classify([wav()])
            self.assertFalse(results[0]['speech'])
            command, data, _, env = proc.call_args.args
            self.assertIn('-I', command)
            self.assertIn('--studio-classify', command)
            self.assertEqual(env['CUDA_VISIBLE_DEVICES'], '-1')
            self.assertEqual(env['HF_HUB_OFFLINE'], '1')
            self.assertEqual(json.loads(data), [wav()])

    async def test_unconfirmed_runtime_media_is_never_sent(self):
        with patch.object(runtime.subprocess, 'Popen') as spawn, patch.object(runtime,'ClientSession') as client:
            spawn.return_value.poll.return_value = None
            fake = client.return_value.__aenter__.return_value
            fake.get = MagicMock()
            fake.post = MagicMock()
            response = fake.get.return_value.__aenter__.return_value
            response.status = 200
            payload = dict(messages=[dict(content=[dict(type='image_url'), dict(type='input_audio')])])
            for props in [{}, {'modalities': {'vision': True, 'audio': False}}]:
                response.json = AsyncMock(return_value=props)
                with self.assertRaisesRegex(ValueError, 'No media was sent'):
                    await runtime.complete('mock', [], payload)
                fake.post.assert_not_called()
            response.json = AsyncMock(return_value={'modalities': {'vision': True, 'audio': True}})
            reply = fake.post.return_value.__aenter__.return_value
            reply.status = 200
            reply.json = AsyncMock(return_value={'choices': [{'message': {'content': 'OK'}}]})
            self.assertEqual('OK', await runtime.complete('mock', [], payload))
            self.assertTrue(fake.get.call_args.args[0].endswith('/props'))
            fake.post.assert_called_once()

    async def test_stop_unloads_runtime(self):
        with patch.object(runtime.subprocess, 'Popen') as spawn, patch.object(runtime,'ClientSession') as client:
            spawn.return_value.poll.return_value = None
            fake = client.return_value.__aenter__.return_value
            fake.get = MagicMock()
            response = MagicMock()
            response.status = 503
            fake.get.return_value.__aenter__.return_value = response
            task = asyncio.create_task(runtime.complete('mock', [], {}))
            await asyncio.sleep(.03)
            task.cancel()
            with self.assertRaises(asyncio.CancelledError):
                await task
            spawn.return_value.kill.assert_called_once()
            spawn.return_value.wait.assert_called_once()


if __name__ == '__main__':
    unittest.main()
