"""Pure CPU checks for Apple worker contracts, independent of MLX installation."""
import importlib.util
import os
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

engine = Path(__file__).resolve().parents[1] / 'mac' / 'engines' / 'fastmetal' / 'run.py'


@unittest.skipUnless(engine.is_file(), 'Mac worker source unavailable')
class FastMetalSequenceTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        spec = importlib.util.spec_from_file_location('studio_mac_video', engine)
        cls.worker = importlib.util.module_from_spec(spec)
        with patch.dict(os.environ), patch.object(sys, 'path', sys.path[:]):
            spec.loader.exec_module(cls.worker)

    def test_shot_count(self):
        self.assertEqual(self.worker.shot_prompts('waves', True), ['waves'] * 5)
        prompts = ['waves','sea','sky','grass','sun']
        self.assertEqual(self.worker.shot_prompts('\r\n---\r\n'.join(prompts), True), prompts)
        self.assertEqual(self.worker.shot_prompts('one\n---\ntwo', False), ['one\n---\ntwo'])
        with self.assertRaises(ValueError):
            self.worker.shot_prompts('waves\n---\nsea', True)

    def test_decoder_spans(self):
        for total in (7, 13, 19, 25, 31):
            indices = []
            for start, stop, trim in self.worker.decode_spans(total):
                self.assertLessEqual(stop-start, 16)
                self.assertLessEqual(stop, total)
                indices.extend(range(4*start+trim,4*stop-3))
            self.assertEqual(indices, list(range(4*total-3)))
