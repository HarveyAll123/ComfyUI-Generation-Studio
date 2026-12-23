"""Offline tests for the Studio library route, without a ComfyUI process."""
import importlib.util
import json
import os
from pathlib import Path
import stat
import struct
import sys
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import unittest
from unittest.mock import MagicMock, patch
import zlib

from aiohttp import web

source = Path(__file__).resolve().parents[1] / "local_generation_studio" / "creations.py"
spec = importlib.util.spec_from_file_location("studio_creations", source)
creations = importlib.util.module_from_spec(spec)
spec.loader.exec_module(creations)


class LibraryFolder(unittest.IsolatedAsyncioTestCase):
    async def test_local_read_only_path_agrees_with_library(self):
        routes = web.RouteTableDef()
        server = SimpleNamespace(PromptServer=SimpleNamespace(instance=SimpleNamespace(routes=routes)))
        with TemporaryDirectory() as temp:
            root = Path(temp) / "Custom Output"
            paths = SimpleNamespace(get_output_directory=lambda: str(root))
            with patch.dict(sys.modules, {"server": server, "folder_paths": paths}):
                creations.register()
                handler = next(r.handler for r in routes if r.path == "/generation-studio/library-folder")
                response = await handler(SimpleNamespace(remote="127.0.0.1"))
                folder = Path(json.loads(response.text)["directory"])
                self.assertEqual(folder, root / "H3_Studio")
                self.assertFalse(folder.exists())
                self.assertEqual(response.headers["Cache-Control"], "no-store")
                with self.assertRaises(web.HTTPForbidden):
                    await handler(SimpleNamespace(remote="192.0.2.10"))
                folder.mkdir(parents=True)
                (folder / "example.png").touch()
                self.assertEqual(creations._recent()["items"][0]["filename"], "example.png")
                root = Path(temp) / "Other build"
                response = await handler(SimpleNamespace(remote="::1"))
                self.assertEqual(Path(json.loads(response.text)["directory"]), root / "H3_Studio")


class LibraryMetadata(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name) / "Output"
        self.folder = self.root / "H3_Studio"
        self.folder.mkdir(parents=True)
        paths = SimpleNamespace(get_output_directory=lambda: str(self.root))
        routes = web.RouteTableDef()
        server = SimpleNamespace(PromptServer=SimpleNamespace(instance=SimpleNamespace(routes=routes)))
        self.enterContext(patch.dict(sys.modules, {"server": server, "folder_paths": paths}))
        creations.register()
        self.handler = next(r.handler for r in routes if r.path == "/generation-studio/library-metadata")
        self.graph = {"9": {"class_type": "SaveImage", "inputs": {"filename_prefix": "H3_Studio/h3-edit"}}}
        self.name = "h3-edit_00001_.png"

    async def metadata(self, name, remote="127.0.0.1"):
        response = await self.handler(SimpleNamespace(remote=remote, query={"filename": name}))
        self.assertEqual(response.headers["Cache-Control"], "no-store")
        return json.loads(response.text)

    async def test_png_header_only_and_loopback(self):
        # Fabricate only PNG headers with an empty IDAT. A pixel decode would fail.
        def chunk(kind, data):
            return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))
        for name, save in [(self.name, "SaveImage"), ("h3-edit_00002.png", "SaveImageAdvanced")]:
            self.graph["9"]["class_type"] = save
            prompt = json.dumps(self.graph).encode()
            header = chunk(b"IHDR", struct.pack(">IIBBBBB", 1, 1, 8, 2, 0, 0, 0))
            (self.folder / name).write_bytes(b"\x89PNG\r\n\x1a\n" + header +
                                             chunk(b"tEXt", b"prompt\0" + prompt) + chunk(b"IDAT", b""))
            self.assertEqual(await self.metadata(name, "::1"), {"graph": self.graph, "saveNodeId": "9"})
        with self.assertRaises(web.HTTPForbidden):
            await self.metadata(self.name, "203.0.113.1")

    async def test_video_header_handle_format_and_prompt_case(self):
        self.graph["9"] = {"class_type": "SaveVideo", "inputs": {"filename_prefix": "H3_Studio/pika-omni"}}
        for ext, key in [("mp4", "prompt"), ("mov", "prompt"), ("webm", "PROMPT")]:
            name = f"pika-omni_00003_.{ext}"
            (self.folder / name).write_bytes(b"fixture")
            av = MagicMock()
            video = av.open.return_value.__enter__.return_value
            video.metadata = {key: json.dumps(self.graph), "workflow": "extra metadata"}
            with patch.dict(sys.modules, {"av": av}):
                self.assertEqual(await self.metadata(name), {"graph": self.graph, "saveNodeId": "9"})
            stream = av.open.call_args.args[0]
            self.assertTrue(stream.closed)
            self.assertEqual(Path(stream.name), self.folder / name)
            av.open.assert_called_once_with(stream, mode="r", format=ext)
            video.decode.assert_not_called()
            video.demux.assert_not_called()

    async def test_invalid_locations_do_not_read_metadata(self):
        (self.folder / self.name).touch()
        with patch.object(creations, "_embedded_prompt") as read:
            for name in [None, "../" + self.name, "a/" + self.name, "a\\" + self.name,
                         "/other/" + self.name, self.name + ":stream", self.name + "\0", self.name + "\n",
                         "h3-edit.png", "h3-edit_00001_.svg", "other_00002_.png"]:
                self.assertEqual(await self.metadata(name), {})
            lstat = os.lstat
            for blocked in (self.root, self.folder, self.folder / self.name):
                def linked(path):
                    if Path(path) == blocked:
                        return SimpleNamespace(st_mode=stat.S_IFLNK)
                    return lstat(path)
                with patch.object(creations.os, "lstat", linked):
                    self.assertEqual(creations._library_metadata(self.name), {})
            read.assert_not_called()

    async def test_bad_metadata_and_ambiguous_or_wrong_save_node(self):
        (self.folder / self.name).write_bytes(b"incomplete")
        self.assertEqual(await self.metadata(self.name), {})
        with patch.object(creations, "_embedded_prompt") as read:
            for raw in [None, "invalid", "null", "[]", "{}", " " * creations.MAX_PROMPT,
                        json.dumps({"9": self.graph["9"], "10": self.graph["9"]}),
                        json.dumps({"x": self.graph["9"]})]:
                read.return_value = raw
                self.assertEqual(await self.metadata(self.name), {})
            for cls, prefix in [("SaveVideo", "H3_Studio/h3-edit"), ("Other", "H3_Studio/h3-edit"),
                                ("SaveImage", "h3-edit"), ("SaveImage", "H3_Studio/h3"),
                                ("SaveImage", "H3_Studio/qwen-edit")]:
                read.return_value = json.dumps({"9": {"class_type": cls, "inputs": {"filename_prefix": prefix}}})
                self.assertEqual(await self.metadata(self.name), {})


if __name__ == "__main__":
    unittest.main()
