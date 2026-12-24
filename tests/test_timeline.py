"""CPU-only editor checks with temporary, silent fixtures and no ComfyUI process."""

import importlib.util
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
from types import ModuleType, SimpleNamespace
import unittest
from unittest.mock import AsyncMock, patch

from aiohttp import web

try:
    import av
    import numpy  # Load once before patching sys.modules for the mock folders.
    from PIL import Image
except ImportError:
    av = None


ROOT = Path(__file__).resolve().parents[1] / 'local_generation_studio'


def load(name):
    key = '_studio_timeline_test.' + name
    spec = importlib.util.spec_from_file_location(key, ROOT / (name + '.py'))
    module = importlib.util.module_from_spec(spec)
    sys.modules[key] = module
    spec.loader.exec_module(module)
    return module


with patch.dict(sys.modules, {'_studio_timeline_test': ModuleType('_studio_timeline_test')}):
    creations = load('creations')
    timeline = load('timeline')


class Timeline(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.library = self.root / 'output' / creations.FOLDER
        self.library.mkdir(parents=True)
        self.inputs = self.root / 'input'
        self.inputs.mkdir()
        folders = SimpleNamespace(get_input_directory=lambda: str(self.inputs),
                                  get_output_directory=lambda: str(self.library.parent))
        mock = patch.dict(sys.modules, {'folder_paths': folders})
        mock.start()
        self.addCleanup(mock.stop)
        # Placeholders for file-selection tests only. No audio samples are created.
        for name in ('first.png', 'last.png', 'clip.mp4', 'track.wav'):
            (self.library / name).touch()
        self.first = dict(filename='first.png', kind='image', duration=.25)
        self.last = dict(filename='last.png', kind='image', duration=.25, fade=.125)
        self.audio = dict(filename='track.wav', kind='audio', duration=.5, position=.125, volume=.3)

    def test_sequential_picture_and_independent_audio_positions(self):
        clips, frames = timeline.timeline([{**self.first, 'fade': .25}, self.audio, self.last])
        self.assertEqual(9, frames)
        self.assertEqual([(0, 6, 0, 0, 1), (3, 12, 0, 0, .3), (3, 6, 0, 3, 1)],
                         [c[2:] for c in clips])
        self.assertEqual(9, timeline.timeline([self.audio, self.first, self.last])[1])

    def test_limits_and_invalid_combinations(self):
        for plan in [[], [self.audio], [self.first, {**self.audio, 'position': .25}],
                     [self.first, {**self.last, 'fade': .25}],
                     [self.first, self.last, self.last],
                     [{**self.first, 'duration': 600}, self.first], [self.first] * 121]:
            with self.subTest(planSize=len(plan)), self.assertRaises(ValueError):
                timeline.timeline(plan)
        for key, value in [('trim', -1), ('duration', 0), ('volume', 3), ('duration', True),
                           ('volume', float('nan')), ('fade', float('inf'))]:
            with self.subTest(key=key, value=value), self.assertRaises(ValueError):
                timeline.timeline([{**self.first, key:value}])

    def test_requires_regular_library_files_with_matching_kind(self):
        for name in ('../first.png', str(self.library / 'first.png'), 'missing.png', 'track.wav', 'clip.mp4'):
            with self.subTest(name=name), self.assertRaises((ValueError, OSError)):
                timeline.source(name, 'image')
        (self.library / 'folder.png').mkdir()
        with self.assertRaises(ValueError):
            timeline.source('folder.png', 'image')
        self.assertEqual(self.library / 'first.png', timeline.source('first.png', 'image'))

    def stills(self):
        for name, color in (('first.png', (240, 0, 0)), ('last.png', (0, 0, 240))):
            Image.new('RGB', (32, 18), color).save(self.library / name)

    @unittest.skipUnless(av, 'Requires PyAV and Pillow')
    def test_continuation_stills_are_unique_and_saved_under_inputs(self):
        self.stills()
        a = timeline.extract(self.first)
        b = timeline.extract(self.first)
        self.assertNotEqual(a['name'], b['name'])
        self.assertEqual('image', a['type'])
        self.assertEqual(creations.FOLDER + '/' + a['name'], a['path'])
        self.assertTrue((self.inputs / a['path']).is_file())
        self.assertFalse((self.library / a['name']).exists())

    @unittest.skipUnless(av, 'Requires PyAV and Pillow')
    def test_dissolve_preserves_exact_frame_count_and_endpoints(self):
        self.stills()
        clips, expected = timeline.timeline([self.first, self.last])
        frames = list(timeline.joined(clips, (32, 18)))
        self.assertEqual(expected, len(frames))
        pixels = [f.getpixel((5, 5)) for f in frames]
        self.assertEqual([(240,0,0)] * 3 + [(180,0,60), (120,0,120), (60,0,180)] + [(0,0,240)] * 3,
                         pixels)

    @unittest.skipUnless(av and 'libx264' in av.codecs_available, 'Requires PyAV with libx264 and Pillow')
    def test_preview_export_trim_and_continuation_use_saved_frames(self):
        self.stills()
        originals = {p:p.read_bytes() for p in self.library.glob('*.png')}
        output = timeline.export(dict(clips=[self.first, self.last], preview=True, ratio='16:9'))
        self.assertEqual(.375, output['seconds'])
        self.assertEqual(creations.FOLDER, output['subfolder'])
        movie = self.library / output['filename']
        with av.open(str(movie)) as stream:
            self.assertEqual(0, len(stream.streams.audio))
            self.assertEqual(9, len(list(stream.decode(video=0))))
        for end, dominant in [(.125, 0), (.375, 2)]:
            saved = timeline.extract(dict(filename=movie.name, kind='video', end=end))
            self.assertEqual((640, 360), (saved['width'], saved['height']))
            with Image.open(self.inputs / saved['path']) as frame:
                self.assertGreater(frame.getpixel((320, 180))[dominant], 215)
        with self.assertRaises(ValueError):
            list(timeline.visual_frames(movie, 'video', 2, 1, (32, 18)))
        for path, content in originals.items():
            self.assertEqual(content, path.read_bytes())
        self.assertFalse(list(self.library.glob('*.part')))

    @unittest.skipUnless(av and 'libx264' in av.codecs_available, 'Requires PyAV with libx264 and Pillow')
    def test_failed_export_removes_only_its_temporary_file(self):
        self.stills()
        before = set(self.library.iterdir())
        with patch.object(timeline, 'joined', side_effect=ValueError('Bad frame')):
            with self.assertRaisesRegex(ValueError, 'Bad frame'):
                timeline.export(dict(clips=[self.first], preview=True))
        self.assertEqual(before, set(self.library.iterdir()))


class DirectorRoute(unittest.IsolatedAsyncioTestCase):
    async def test_export_route_accepts_local_editor_and_propagates_validation_errors(self):
        routes = web.RouteTableDef()
        server = SimpleNamespace(PromptServer=SimpleNamespace(instance=SimpleNamespace(routes=routes)))
        with patch.dict(sys.modules, {'server': server}):
            timeline.register()
        handler = routes[0].handler
        req = SimpleNamespace(host='127.0.0.1:8188', remote='127.0.0.1', content_type='application/json',
                              headers={'Origin': 'http://127.0.0.1:8188', 'X-Studio-Director': '1'},
                              content_length=15, match_info={'action': 'export'},
                              json=AsyncMock(return_value={'clips': []}))
        with patch.object(timeline, 'export', side_effect=ValueError('Check clips')) as mock:
            response = await handler(req)
            self.assertEqual(400, response.status)
            self.assertIn('Check clips', response.text)
            mock.assert_called_once_with({'clips': []})
            req.remote = '192.168.0.4'
            with self.assertRaises(web.HTTPForbidden):
                await handler(req)
            mock.assert_called_once()


if __name__ == '__main__':
    unittest.main()
