"""Exercise local planning and runtime controls without loading real weights."""

import asyncio
import base64
import io
import importlib.util
import json
import os
from pathlib import Path
import struct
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
