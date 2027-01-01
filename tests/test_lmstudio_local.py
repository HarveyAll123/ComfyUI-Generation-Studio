"""No model imports, no listening sockets and no inference."""
import asyncio
import importlib.util
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import IsolatedAsyncioTestCase
from unittest.mock import AsyncMock, MagicMock, patch

source = Path(__file__).resolve().parents[1] / 'local_generation_studio' / 'assistant_runtime.py'
spec = importlib.util.spec_from_file_location('test_local_assistant', source)
runtime = importlib.util.module_from_spec(spec)
spec.loader.exec_module(runtime)
lm = runtime._lm


class LocalSession(IsolatedAsyncioTestCase):
    def setUp(self):
        self.home = Path(self.enterContext(TemporaryDirectory())).resolve()
        self.enterContext(patch.object(Path, 'home', return_value=self.home))
        self.enterContext(patch.object(lm, 'executable', return_value='/test/lms'))
        self.root = self.home / '.lmstudio/models'
        self.internal = self.root.parent / '.internal'
        self.internal.mkdir(parents=True)
        self.records = []
        self.add('tiny', ['config.json', 'model.safetensors'], 'safetensors')
        self.add('large', ['part-00001-of-00002.gguf', 'part-00002-of-00002.gguf',
                           'mmproj.gguf'], 'gguf')
        self.add('helper-DFlash2', ['config.json', 'model.safetensors'], 'safetensors', 'drafter')
        self.add('offsite', ['config.json', 'model.safetensors'], 'safetensors', device='remote')
        (self.internal / 'model-index-cache.json').write_text(json.dumps({'models': self.records}))
        for app in [self.root.parent, self.root.parent / 'apps/bionic']:
            p = app / '.internal/user-concrete-model-default-config/vendor/tiny.json'
            p.parent.mkdir(parents=True)
            p.write_text(json.dumps({'operation': {'fields': [
                {'key': 'llm.prediction.temperature', 'value': 0.4},
                {'key': 'llm.prediction.topKSampling', 'value': 64},
                {'key': 'llm.prediction.topPSampling', 'value': {'checked': True, 'value': 0.8}},
                {'key': 'llm.prediction.systemPrompt', 'value': 'Be concise.'},
                {'key': 'llm.prediction.promptTemplate', 'value': 'DO NOT EXPOSE TEMPLATE'},
            ]}, 'load': {'fields': [{'key': 'llm.load.contextLength', 'value': 8192}]}}))
        self.catalog = runtime.Catalog().scan([{'source': s, 'path': str(self.root)} for s in ('LM Studio', 'Bionic')])
        self.entry = next(m for m in self.catalog.models if m['name'] == 'tiny')
        self.model = self.catalog.managed[self.entry['id']]
        self.profile = self.catalog.profiles[0]
        self.data = dict(model=self.entry['id'], location=str(self.model.path), profile=self.profile['id'],
                         device='auto', adapters=[], settings=self.profile['settings'],
                         messages=[dict(role='system', content='Studio'), dict(role='user', content='hello')])
        self.info = dict(type='llm', modelKey='tiny', path='vendor/tiny', deviceIdentifier=None,
                         vision=True, status='idle', queued=0)
        self.running, self.alias = False, None
        self.calls = []
        self.enterContext(patch.object(lm, '_listener', return_value='server'))
        self.enterContext(patch.object(lm, '_run', side_effect=self.run_lms))
        self.new_client = self.enterContext(patch.object(lm, 'ClientSession'))
        self.client = self.new_client.return_value.__aenter__.return_value
        self.client.get = MagicMock()
        self.client.post = MagicMock()
        self.probe = self.client.get.return_value.__aenter__.return_value
        self.probe.status = 200
        self.probe.json = AsyncMock(side_effect=lambda: {'models': [{
            'loaded_instances': [{'id': self.alias}], 'capabilities': {'vision': True}}]})
        self.response = self.client.post.return_value.__aenter__.return_value
        self.response.status = 200
        self.response.json = AsyncMock(return_value={'choices': [
            {'finish_reason': 'stop', 'message': {'content': 'ok', 'reasoning_content': 'hidden'}}]})

    def add(self, key, names, kind, domain='llm', device=None):
        directory = self.root / 'vendor' / key
        directory.mkdir(parents=True)
        files = []
        for name in names:
            p = directory / name
            p.write_bytes(b'{}')
            files.append(dict(relPath=str(p.relative_to(self.root)), sizeBytes=2))
        self.records.append(dict(defaultIdentifier=key, displayName=key, domain=domain, deviceIdentifier=device,
                                 format=kind, selfFiles=files, visionAdapter=files[-1],
                                 indexedModelIdentifier=files[0]['relPath'] if kind == 'gguf' else f'vendor/{key}'))

    def run_lms(self, *args, **kwargs):
        self.calls.append(args)
        if args[0] == 'ls':
            return [self.info]
        if args[0] == 'ps':
            return [dict(self.info, identifier=self.alias)] if self.alias else []
        if args[0] == 'load':
            self.alias = args[args.index('--identifier') + 1]
            return
        if args[0] == 'unload':
            self.assertEqual(args, ('unload', self.alias))
            self.alias = None
            return
        if args[:2] == ('server', 'status'):
            return dict(running=self.running, port=1234)
        if args[:2] == ('server', 'start'):
            self.assertEqual(args[2:], ('--bind', '127.0.0.1', '--port', '1234'))
            self.running = True
            return
        if args == ('server', 'stop'):
            self.running = False
            return
        self.fail('Unexpected command')

    def test_read_only_shared_metadata(self):
        self.assertEqual(len(self.catalog.models), 2)
        self.assertTrue(all(m['vision'] and len(m['locations']) == 1 for m in self.catalog.models))
        self.assertEqual(len(self.catalog.profiles), 1)
        self.assertEqual(self.profile['settings']['topK'], 64)
        self.assertNotIn('DO NOT EXPOSE', json.dumps(self.catalog.profiles))
        self.assertFalse(self.calls)
        (self.model.path / 'model.safetensors').write_bytes(b'changed')
        with self.assertRaisesRegex(ValueError, 'changed'):
            runtime.prepare(self.catalog, self.data)

    async def test_start_stop_and_vision(self):
        args, payload = runtime.prepare(self.catalog, self.data)
        self.assertEqual(payload['top_k'], 64)
        self.assertEqual(payload['messages'][0]['content'], 'Be concise.\n\nStudio')
        payload['messages'][-1]['content'] = [{'type': 'image_url', 'image_url': {'url': 'data:image/jpeg;base64,AA=='}}]
        result = await runtime.chat(self.model, args, payload)
        self.assertEqual(result, {'reply': 'ok', 'transcripts': []})
        self.assertFalse(self.running or self.alias)
        self.assertTrue(payload['model'].startswith('generation-studio-'))
        self.client.post.assert_called_once_with('http://127.0.0.1:1234/v1/chat/completions', json=payload,
                                                allow_redirects=False)
        self.assertFalse(self.new_client.call_args.kwargs['trust_env'])

    async def test_preserves_existing_model_and_server(self):
        self.alias, self.running = 'existing', True
        await runtime.chat(self.model, *runtime.prepare(self.catalog, self.data))
        self.assertEqual(self.alias, 'existing')
        self.assertTrue(self.running)
        self.assertFalse(any(a[0] in ('unload', 'load') or a[:2] in [('server','start'),('server','stop')] for a in self.calls))

    async def test_in_use_and_remote_models_refused(self):
        self.info['status'] = 'generating'
        self.alias = 'existing'
        with self.assertRaisesRegex(ValueError, 'in use'):
            await runtime.chat(self.model, *runtime.prepare(self.catalog, self.data))
        self.info['deviceIdentifier'] = 'remote'
        with self.assertRaisesRegex(ValueError, 'local'):
            await runtime.chat(self.model, *runtime.prepare(self.catalog, self.data))
        self.client.post.assert_not_called()

    async def test_refuse_if_vision_is_not_reconfirmed(self):
        self.probe.json.side_effect = lambda: {'models': [{'loaded_instances': [{'id': self.alias}],
                                                           'capabilities': {'vision': False}}]}
        args, payload = runtime.prepare(self.catalog, self.data)
        payload['messages'][-1]['content'] = [{'type': 'image_url', 'image_url': {'url': 'data:image/jpeg;base64,AA=='}}]
        with self.assertRaisesRegex(ValueError, 'input support'):
            await runtime.chat(self.model, args, payload)
        self.client.post.assert_not_called()
        self.assertFalse(self.running or self.alias)

    async def test_auth_denial_does_not_send(self):
        self.probe.status = 401
        with self.assertRaisesRegex(ValueError, 'authentication'):
            await runtime.chat(self.model, *runtime.prepare(self.catalog, self.data))
        self.assertFalse(self.running or self.alias)
        self.client.post.assert_not_called()

    async def test_stop_during_chat_releases_only_its_lease(self):
        started = asyncio.Event()
        async def wait():
            started.set()
            await asyncio.Future()
        self.response.json.side_effect = wait
        job = asyncio.create_task(runtime.chat(self.model, *runtime.prepare(self.catalog, self.data)))
        await asyncio.wait_for(started.wait(), 2)
        job.cancel()
        with self.assertRaises(asyncio.CancelledError):
            await job
        self.assertFalse(self.running or self.alias)

    async def test_local_qwen_preserves_user_role_and_hides_inline_reasoning(self):
        item = next(m for m in self.catalog.models if m['format'] == 'GGUF')
        self.model = self.catalog.managed[item['id']]
        self.info.update(modelKey=self.model.key, path=self.model.rel)
        data = dict(self.data, model=item['id'], location=str(self.model.path), profile='base',
                    messages=[dict(role='user', content='Hello')])
        args, payload = runtime.prepare(self.catalog, data)
        self.assertEqual(payload['messages'][-1], data['messages'][0])
        self.response.json.return_value = {'choices': [{'finish_reason': 'stop', 'message': {
            'content': '<think>internal</think>\nVisible'}}]}
        result = await runtime.chat(self.model, args, payload)
        self.assertEqual(result['reply'], 'Visible')
        self.assertFalse(self.running or self.alias)
