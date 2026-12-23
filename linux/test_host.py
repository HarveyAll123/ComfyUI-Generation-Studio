#!/usr/bin/python3
"""Offline desktop-host checks. No GUI, running backend or installed models are needed."""
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
import threading
import unittest
from unittest.mock import MagicMock, patch

import studio


class TestHost(unittest.TestCase):
    def test_corrupt_config(self):
        with patch.object(studio, "CONFIG") as config:
            for data in ("[1]", "", "null", "{"):
                config.read_text.return_value = data
                self.assertEqual(studio.read_config(), {})
            config.read_text.return_value = '{"port":"8765", "launcher":"bad\\u0000name","root":[]}'
            self.assertEqual(studio.read_config(), {"port": "8765"})

    def test_ports(self):
        self.assertEqual(studio.ports({"port": "9000"}), (9000,))
        self.assertEqual(studio.ports({"port": "8188"}), (8188,))
        for invalid in ("65536", "0", "8.1", "localhost", "-10"):
            self.assertEqual(studio.ports({"port": invalid}), (8000, 8188))

    def test_navigation(self):
        local = "http://127.0.0.1:8000"
        studio_url = local + studio.STUDIO + "?desktop=1"
        self.assertTrue(studio.local_url(studio_url, 8000))
        for uri in (studio_url, local + "/api/view?filename=demo.png"):
            self.assertFalse(studio.local_url(uri, 8188))
        for url in (local, local + "/", local + "/api/view", local + "/other.html",
                    local + ".example" + studio.STUDIO, "file:///tmp/local-file",
                    "https://example.org" + studio.STUDIO, None):
            self.assertFalse(studio.local_url(url, 8000))
        self.assertTrue(studio.local_url(local + "/api/view?filename=demo.png", 8000, ("/api/view",)))

    def test_startup_stages(self):
        pages = {}
        def probe(port, url, **kw):
            return pages.get((port, url))
        config = {"port": "7654"}
        self.assertEqual(studio.discover(config, probe), ("waiting", None))
        pages[7654, "/api/system_stats"] = {"system": {"comfyui_version": "local"}, "devices": []}
        self.assertEqual(studio.discover(config, probe), ("core", 7654))
        pages[7654, "/api/object_info/UNETLoader"] = {"UNETLoader": {}}
        pages[7654, "/api/models/diffusion_models"] = []
        pages[7654, studio.STUDIO] = "<html>another app</html>"
        self.assertEqual(studio.discover(config, probe), ("extension", 7654))
        pages[7654, studio.STUDIO] = '<button id="generate"></button><script src="./studio.mjs">'
        pages[7654, "/extensions/local_generation_studio/studio.mjs"] = "test"
        self.assertEqual(studio.discover(config, probe), ("ready", 7654))

    def test_loopback_redirect(self):
        seen = []
        class TestHandler(BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def do_GET(self):
                seen.append(self.path)
                if self.path == "/redirect":
                    self.send_response(302)
                    self.send_header("Location", "/unwanted")
                    self.end_headers()
                else:
                    self.send_response(200)
                    self.end_headers()
                    self.wfile.write(b'{"ok":true}')

        with HTTPServer(("127.0.0.1", 0), TestHandler) as server:
            worker = threading.Thread(target=server.serve_forever, daemon=True)
            worker.start()
            try:
                port = server.server_port
                self.assertEqual(studio.fetch(port, "/probe"), {"ok": True})
                self.assertIsNone(studio.fetch(port, "/redirect"))
                self.assertEqual(seen, ["/probe", "/redirect"])
            finally:
                server.shutdown()
                worker.join()

    def test_launcher(self):
        for bad in (Path("relative/path"), studio.HERE, studio.HERE / "studio.py"):
            self.assertFalse(studio.valid_launcher(bad))
        with self.assertRaises(ValueError):
            studio.find_launcher({"launcher": "/missing/file --bad"})
        with patch.object(studio, "valid_launcher", return_value=True), patch.object(studio.subprocess, "Popen") as start:
            path = Path("/home/studio user/Launch ComfyUI.AppImage")
            studio.launch_comfy(path)
            self.assertEqual(start.call_args[0], ([str(path)],))

    def test_desktop_bridge(self):
        host = MagicMock(closed=False, online=True, port=8000)
        event = MagicMock()
        event.get_js_value.return_value.to_string.return_value = "studio:models"
        host.web.get_uri.return_value = "https://example.org/"
        studio.Studio.bridge(host, None, event)
        host.show_models.assert_not_called()
        host.web.get_uri.return_value = "http://127.0.0.1:8000" + studio.STUDIO + "?desktop=1"
        studio.Studio.bridge(host, None, event)
        host.show_models.assert_called_once()
        event.get_js_value.return_value.to_string.return_value = "studio:guide"
        studio.Studio.bridge(host, None, event)
        host.open_uri.assert_called_once_with(studio.GUIDE)
        event.get_js_value.return_value.to_string.return_value = "studio:setup"
        studio.Studio.bridge(host, None, event)
        host.setup.assert_called_once()


if __name__ == "__main__":
    unittest.main()
