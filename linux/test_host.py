#!/usr/bin/python3
"""Offline desktop-host checks. No GUI, running backend or installed models are needed."""
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
import threading
import unittest
from unittest.mock import MagicMock, patch

import studio


class TestHost(unittest.TestCase):
    def test_fullscreen_bridge_and_system_changes(self):
        host = studio.Studio.__new__(studio.Studio)
        host.web, host.window, host.titlebar = MagicMock(), MagicMock(), MagicMock()
        host.web.get_uri.return_value = "http://127.0.0.1:8000" + studio.STUDIO + "?desktop=1&linux=1&v=123"
        host.closed, host.online, host.port = False, False, 8000
        message = MagicMock()
        def send(command):
            message.get_js_value.return_value.to_string.return_value = command
            host.bridge(None, message)
        def emitted(state):
            script = host.web.evaluate_javascript.call_args[0][0]
            self.assertEqual(script, "window.dispatchEvent(new CustomEvent('studio-fullscreen',{detail:" + state + "}))")
        with patch.object(studio, "Gdk", create=True) as gdk, patch.object(studio, "GLib", create=True):
            gdk.WindowState.FULLSCREEN = 16
            native = host.window.get_window.return_value
            native.get_state.return_value = 4
            send("studio:fullscreen-state")
            emitted("false")
            send("studio:fullscreen")
            host.window.fullscreen.assert_not_called()
            host.online = True
            send("studio:fullscreen")
            host.window.fullscreen.assert_called_once()
            native.get_state.return_value = 20
            host.window_state_changed(None, MagicMock(changed_mask=16, new_window_state=20))
            host.titlebar.set_visible.assert_called_with(False)
            emitted("true")
            send("studio:fullscreen")
            host.window.unfullscreen.assert_called_once()
            native.get_state.return_value = 4
            host.window_state_changed(None, MagicMock(changed_mask=16, new_window_state=4))
            host.titlebar.set_visible.assert_called_with(True)
            emitted("false")
            host.web.get_uri.return_value = "https://example.org/"
            send("studio:fullscreen")
            host.window.fullscreen.assert_called_once()

    def test_url_on_reconnect(self):
        host = MagicMock()
        with patch.object(studio, "GLib", create=True):
            studio.Studio.load_studio(host, 8188)
            studio.Studio.load_studio(host, 8188)
        first, second = [call[0][0] for call in host.web.load_uri.call_args_list]
        self.assertNotEqual(first, second)
        self.assertIn("?desktop=1&linux=1&v=", first)
        self.assertTrue(studio.local_url(second, 8188))

    def test_ready_message(self):
        self.assertEqual(studio.ready_message("studio:ready:job-42:video:"), ("job-42", "video", None))
        self.assertEqual(studio.ready_message("studio:ready:Q7:image:/9j//9k="),
                         ("Q7", "image", b"\xff\xd8\xff\xff\xd9"))
        for invalid in ("studio:ready::image:", "studio:ready:x':image:", "studio:ready:x\n:image:",
                        "studio:ready:é:video:", "studio:ready:" + "a" * 49 + ":image:",
                        "studio:ready:x:other:", "studio:ready:x:video:AAAA",
                        "studio:ready:x:video:/tmp/name", "studio:ready:x:image:/9j//9k=!",
                        "studio:ready:x:image:" + "a" * 180001):
            self.assertIsNone(studio.ready_message(invalid))

    def test_completion_bridge(self):
        host = MagicMock(closed=False, online=False, port=8000)
        host.web.get_uri.return_value = "http://127.0.0.1:8000" + studio.STUDIO + "?desktop=1&linux=1"
        event = MagicMock()
        def receive(text):
            event.get_js_value.return_value.to_string.return_value = text
            studio.Studio.bridge(host, None, event)
        receive("studio:ready-support")
        self.assertIn("studio-ready-supported", host.send_event.call_args[0][0])
        host.online = True
        receive("studio:ready:abc123:image:")
        receive("studio:ready:bad job:image:")
        host.show_ready.assert_called_once_with("abc123", "image", None)
        receive("studio:clear-ready")
        host.clear_ready.assert_called_once()
        host.web.get_uri.return_value = "http://127.0.0.1:8188" + studio.STUDIO
        receive("studio:ready:unexpected:video:")
        host.show_ready.assert_called_once()

    def test_ready_click_clear_and_expiry(self):
        host = studio.Studio.__new__(studio.Studio)
        host.web, host.window = MagicMock(), MagicMock()
        host.web.get_uri.return_value = "http://127.0.0.1:8000" + studio.STUDIO + "?desktop=1&linux=1"
        host.closed, host.online, host.port = False, True, 8000
        popup = MagicMock()
        host.ready_window, host.ready_timer = popup, 123
        with patch.object(studio, "GLib", create=True) as glib:
            host.click_ready(None, popup, "id-42")
            host.click_ready(None, popup, "id-42")
            host.window.deiconify.assert_called_once()
            host.window.present.assert_called_once()
            host.web.evaluate_javascript.assert_called_once()
            script = host.web.evaluate_javascript.call_args[0][0]
            self.assertIn("studio-ready-click", script)
            self.assertIn('"id-42"', script)
            popup.destroy.assert_called_once()
            glib.source_remove.assert_called_once_with(123)
            host.ready_window, host.ready_timer = MagicMock(), 124
            self.assertFalse(host.expire_ready())
            self.assertIsNone(host.ready_window)
            self.assertIsNone(host.ready_timer)
            glib.source_remove.assert_called_once_with(123)
            host.web.evaluate_javascript.assert_called_once()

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
