"""Exercises the companion without opening sockets, reading user files, or running ComfyUI."""
import importlib.util
import json
import asyncio
import sys
from unittest.mock import patch
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import unittest
from unittest.mock import AsyncMock

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("gs_remote", ROOT / "local_generation_studio" / "remote.py")
remote = importlib.util.module_from_spec(spec)
try:
    spec.loader.exec_module(remote)
except ModuleNotFoundError as exc:
    if exc.name != "aiohttp":
        raise
    raise unittest.SkipTest("Run in the ComfyUI Python environment with aiohttp") from exc

IMAGE = {"kind": "image", "name": "Test", "id": "i", "modes": ["text", "edit"], "maxRefs": 2}
VIDEO = {"kind": "video", "name": "Video", "id": "v", "modes": ["frames","omni"], "seconds": [5, 6]}
DRAFT = dict(prompt="test prompt", kind="image", model="i", mode="text", ratio="1:1")
CODE = "12345678"
HOST = "192.168.1.40"


class TestRemote(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.remote = remote.Remote(self.root)
        self.remote.models = [IMAGE, VIDEO]

    def approve(self, name="Device"):
        service = self.remote
        service.code = CODE
        service.until = float("inf")
        token, check = service.pair(CODE, name, HOST)
        self.assertIsNone(service.identify(token))
        self.assertEqual(service.status()["pending"]["check"], check)
        self.assertFalse(service.code)
        service.decide(service.pending["id"], True)
        return token, service.identify(token)

    def test_audio_submission_uses_local_duration_and_text_only(self):
        _, owner = self.approve()
        self.remote.models.append(dict(kind="audio", id="a", name="Sound", modes=["text"], seconds=[4, 8]))
        audio = dict(DRAFT, model="a", kind="audio", seconds=8, ratio="auto")
        ticket = self.remote.submit(owner, audio)
        spec = self.remote.queue[ticket]["spec"]
        self.assertEqual((spec["seconds"], spec["refs"]), (8, []))
        for bad in (dict(audio, seconds=12), dict(audio, mode="edit")):
            with self.assertRaises(remote.web.HTTPException):
                self.remote.submit(owner, bad)

    def test_remote_hyperflow_image_references(self):
        _, owner = self.approve()
        self.remote.models.append(dict(VIDEO, id="hyperflow", maxRefs=9, videoRefs=False, audioRefs=False))
        images = {str(i): {"type": "image", "path": "H3_Studio/ref-%d.png" % i} for i in range(10)}
        self.remote.refs[owner] = {**images, "clip": {"type": "video", "duration": 5}}
        spec = dict(DRAFT, kind="video", model="hyperflow", mode="omni")
        for bad in (["clip"], ["0", "clip"], list(images)):
            with self.assertRaises(remote.web.HTTPException):
                self.remote.submit(owner, dict(spec, refs=bad))
        key = self.remote.submit(owner, dict(spec, refs=list(images)[:9], audio=True))
        self.assertEqual(len(self.remote.queue[key]["spec"]["refs"]), 9)

    def test_trust_persists_as_digest_until_revoked(self):
        token, key = self.approve()
        self.assertNotIn(token, (self.root / "devices.json").read_text())
        restarted = remote.Remote(self.root)
        self.assertEqual(restarted.identify(token), key)
        restarted.revoke(key)
        self.assertIsNone(remote.Remote(self.root).identify(token))
        with self.assertRaises(remote.web.HTTPException):
            self.remote.pair(CODE, "other", HOST)

    def test_expired_codes_and_devices(self):
        token, key = self.approve()
        self.remote.devices[key]["expires"] = 1
        self.remote.expire()
        self.assertIsNone(self.remote.identify(token))
        self.remote.code = CODE
        self.remote.until = 0
        with self.assertRaises(remote.web.HTTPException):
            self.remote.pair(CODE,"name",HOST)

    def test_private_interfaces_and_local_control(self):
        self.assertTrue(remote._allowed(HOST))
        self.assertTrue(remote._allowed("100.122.1.1"))
        for host in ("0.0.0.0", "127.0.0.1", "::", "192.0.2.1","100.128.0.1"):
            self.assertFalse(remote._allowed(host))
        req = SimpleNamespace(host="127.0.0.1:8188", remote="127.0.0.1",
                              headers={"Origin": "http://127.0.0.1:8188","X-Studio-Remote": "1"})
        self.assertTrue(remote._local(req))
        req.headers["Origin"] = "https://example.invalid"
        self.assertFalse(remote._local(req))
        self.assertFalse(self.remote.runner)
        self.assertFalse(self.remote.settings["auto"])
        app = self.remote.app(HOST)
        self.assertEqual({r.canonical for r in app.router.resources()},
                         {"/","/remote.css","/remote.mjs","/notify.js","/manifest.webmanifest","/icon-192.png","/icon-512.png","/phone","/upload","/result/{ticket}"})

    async def test_mesh_gate_and_wrong_origin(self):
        gate = self.remote.app("100.100.1.2").middlewares[0]
        req = SimpleNamespace(scheme="https",host="100.100.1.2:8643",remote="100.100.1.3",method="POST",
                              path="/phone",headers={"Origin":"https://100.100.1.2:8643"})
        handle = AsyncMock(return_value="paired")
        self.assertEqual(await gate(req,handle),"paired")
        req.remote = "192.168.10.4"
        with self.assertRaises(remote.web.HTTPForbidden):
            await gate(req,handle)
        req.remote = "100.100.1.3"
        req.headers["Origin"] = "https://other.invalid"
        with self.assertRaises(remote.web.HTTPForbidden):
            await gate(req,handle)
        handle.assert_awaited_once()

    async def test_phone_cookie_and_separate_job_views(self):
        service = self.remote
        service.code = CODE
        service.until = float("inf")
        async def request(token, **body):
            req = SimpleNamespace(content_type="application/json", content_length=100, remote=HOST,
                                  cookies={remote.COOKIE:token},json=AsyncMock(return_value=body))
            return await service.phone(req)
        pair = await request("",op="pair",name="Phone",code=CODE)
        cookie = pair.cookies[remote.COOKIE]
        self.assertTrue(cookie["httponly"] and cookie["secure"])
        self.assertEqual(cookie["samesite"],"Strict")
        token = cookie.value
        with self.assertRaises(remote.web.HTTPUnauthorized):
            await request(token,op="submit",**DRAFT)
        service.decide(service.pending["id"],True)
        other, _ = self.approve()
        await request(token, op="submit", **DRAFT)
        mine = json.loads((await request(token,op="state")).text)
        self.assertEqual(len(mine["jobs"]),1)
        self.assertNotIn("prompt",mine["jobs"][0])
        self.assertFalse(json.loads((await request(other,op="state")).text)["jobs"])
        await request(token,op="forget")
        self.assertIsNone(service.identify(token))

    def test_recover_dropped_acknowledgement(self):
        _, owner = self.approve()
        ticket = self.remote.submit(owner,DRAFT)
        self.remote.sync({})
        resumed = remote.Remote(self.root)
        cmds = resumed.sync({"jobs":[{"id":"job-1","sourceId":"phone:"+ticket,
                                    "status":"running","progress":34}]})
        self.assertFalse(cmds)
        job = resumed.devices[owner]["jobs"][ticket]
        self.assertEqual((job["jobId"],job["progress"]),("job-1",34))

    def test_cert_persistence(self):
        if importlib.util.find_spec("cryptography") is None:
            self.skipTest("cryptography is optional when remote is disabled")
        fingerprint = remote._tls(self.root,HOST)[1]
        self.assertEqual(fingerprint,remote._tls(self.root,HOST)[1])
        self.assertNotEqual(fingerprint,remote._tls(self.root,"10.0.1.5")[1])

    def test_bridge(self):
        _, owner = self.approve()
        _, other = self.approve("Other")
        s = self.remote
        ticket = s.submit(owner,dict(DRAFT,filename="ignored",graph={"ignored":True}))
        cmd, = s.sync({"models":[IMAGE]})
        self.assertNotIn("graph", cmd["spec"])
        self.assertNotIn("filename", cmd["spec"])
        self.assertEqual(cmd["ticket"],ticket)
        self.assertFalse(s.sync({"acks":{ticket:{"id":"job-1"}}}))
        with self.assertRaises(remote.web.HTTPNotFound):
            s.cancel(other,ticket)
        s.cancel(owner,ticket)
        self.assertEqual(s.sync({})[0]["jobId"], "job-1")
        s.sync({"jobs":[{"id":"job-1","status":"completed","progress":100,
                         "file":{"filename":"test_00001_.png","subfolder":"H3_Studio"}}]})
        state = remote.Remote(self.root)
        self.assertTrue(state.devices[owner]["jobs"][ticket]["file"])
        self.assertNotIn(ticket,state.devices[other]["jobs"])
        self.assertNotIn(DRAFT["prompt"],json.dumps(state.settings))

    async def test_revoke_mid_prepare(self):
        _, owner = self.approve()
        s = self.remote
        ticket = s.submit(owner,DRAFT)
        s.sync({})
        s.owner = "test-session-12345"
        s.runner = True
        check = dict(op="verify",client=s.owner,device=owner,ticket=ticket)
        self.assertTrue((await s.desktop(check))["valid"])
        s.revoke(owner)
        with self.assertRaises(remote.web.HTTPForbidden):
            await s.desktop(check)

    def test_uploads(self):
        _, owner = self.approve()
        _, other = self.approve()
        draft = dict(DRAFT,mode="edit",refs=["ref"])
        self.remote.refs[owner]={"ref":{"type":"image","path":"H3_Studio/input.jpg"}}
        with self.assertRaises(remote.web.HTTPBadRequest):
            self.remote.submit(other,draft)
        with self.assertRaises(remote.web.HTTPBadRequest):
            self.remote.submit(owner,dict(draft,refs=["H3_Studio/input.jpg"]))
        self.remote.submit(owner,draft)
        self.remote.submit(owner,dict(draft,mode="frames",kind="video",model="v",seconds=5))
        with self.assertRaises(remote.web.HTTPBadRequest):
            self.remote.submit(owner,dict(draft,mode="frames",kind="video",model="v",seconds=25))
        if importlib.util.find_spec("PIL") is None:
            self.skipTest("Needs Pillow")
        import base64
        raw = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=")
        ref = remote._save_upload(self.root,raw,"image/png")
        self.assertEqual(ref["width"],1)
        self.assertTrue((self.root / ref["path"]).is_file())

    def test_output_constraints(self):
        path=self.root / "H3_Studio" / "h3-text_00001_.png"
        path.parent.mkdir()
        path.touch()
        self.assertEqual(remote._output(self.root,dict(filename=path.name,subfolder="H3_Studio")),path)
        for extension in ("opus","wav","flac","mp3","mp4"):
            other=path.with_suffix("."+extension)
            other.touch()
            self.assertEqual(remote._output(self.root,dict(filename=other.name,subfolder="H3_Studio")),other)
        for filename in ("../other.png","other.txt",r"C:\other.mp4","other/file.jpg"):
            with self.assertRaises(remote.web.HTTPNotFound):
                remote._output(self.root,dict(filename=filename,subfolder="H3_Studio"))

    async def test_workspace_scope_library_and_invalidation(self):
        s=self.remote
        token, owner=self.approve()
        _, other=self.approve("Second")
        s.runner=True
        s.owner="desktop-connection"
        async def desktop(op,**kv):
            return await s.desktop(dict(op=op,client=s.owner,device=owner,**kv))
        media=self.root/"H3_Studio"
        media.mkdir()
        for name in ("video.mp4","picture.png","song.flac","private.txt"):
            (media/name).write_bytes(b"test output")
        with patch.dict(sys.modules,folder_paths=SimpleNamespace(get_output_directory=lambda:str(self.root))):
            with self.assertRaises(remote.web.HTTPForbidden):
                await s.library(owner,{})
            await desktop("access",allow=True)
            items=json.loads((await s.library(owner,{"sort":"az"})).text)["items"]
            self.assertEqual([item["name"] for item in items],["picture.png","song.flac","video.mp4"])
            self.assertNotIn("file",items[0])
            req=SimpleNamespace(match_info={"ticket":items[0]["id"]},query={"download":"1"},cookies={remote.COOKIE:token})
            response=await s.result(req)
            self.assertIn('filename="picture.png"',response.headers["Content-Disposition"])
            outputs=[dict(kind="video",status="completed",filename="video.mp4")]
            s.chat_results(owner,dict(messages=[dict(outputs=outputs)]))
            self.assertNotIn("filename",outputs[0])
            self.assertIn(outputs[0]["id"],s.shared[owner])
            with self.assertRaises(remote.web.HTTPForbidden):
                await s.library(other,{})
            self.assertEqual(json.loads((await s.library(owner,dict(kind="audio"))).text)["total"],1)
            request=asyncio.create_task(s.relay(owner,"recipe",dict(id=items[0]["id"])))
            await asyncio.sleep(0)
            cmd,=s.sync({})
            self.assertEqual(cmd["spec"]["file"]["filename"],"picture.png")
            self.assertFalse(s.sync({}))
            await desktop("reply",revision=cmd["revision"],ticket=cmd["ticket"],reply={"prompt":"test"})
            self.assertEqual(json.loads((await request).text),{"prompt":"test"})
            pending=asyncio.create_task(s.relay(owner,"chat",{"request":{"action":"state","thread":""}}))
            await asyncio.sleep(0)
            await desktop("access",allow=False)
            with self.assertRaises(remote.web.HTTPForbidden):
                await pending
            with self.assertRaises(remote.web.HTTPForbidden):
                await s.result(req)
            await desktop("access",allow=True)
            with self.assertRaises(remote.web.HTTPForbidden):
                await desktop("workspace-check",revision=cmd["revision"])
            with self.assertRaises(remote.web.HTTPNotFound):
                await s.result(req)
            self.assertFalse(s.requests)

    async def test_phone_copy_rechecks_access_after_conversion(self):
        s = self.remote
        token, owner = self.approve()
        s.grant(owner, True)
        s.busy = False
        media = self.root / "H3_Studio"
        media.mkdir()
        (media / "picture.png").write_bytes(b"test output")
        def convert(*args, **kwargs):
            s.grant(owner, False)
            return b"preview", "image/jpeg", ".jpg"
        with patch.dict(sys.modules, folder_paths=SimpleNamespace(get_output_directory=lambda: str(self.root))):
            item, = json.loads((await s.library(owner, {})).text)["items"]
            req = SimpleNamespace(match_info={"ticket": item["id"]}, query={"small":"1"},
                                  method="GET", cookies={remote.COOKIE: token})
            with patch.object(asyncio, "to_thread", AsyncMock(side_effect=convert)) as worker:
                with self.assertRaises(remote.web.HTTPForbidden):
                    await s.result(req)
                worker.assert_awaited_once()

    def test_mobile_requests_and_advanced_settings(self):
        self.assertTrue(remote._mobile_script().count(b'function mountPhoneChat(')>=2)
        ref={"type":"image","name":"test.jpg"}
        req=remote._workspace_request("chat",dict(action="send",thread="",text="hi",refs=["a"]),{"a":ref})
        self.assertEqual(req["refs"],[ref])
        self.assertNotIn("refs",remote._workspace_request("director",dict(action="edit",shot="shot1",revision="rev"),{}))
        with self.assertRaises(remote.web.HTTPBadRequest):
            remote._workspace_request("chat",dict(action="send",text="hi",refs=["b"]),{"a":ref})
        with self.assertRaises(remote.web.HTTPBadRequest):
            remote._workspace_request("director",dict(action="add",path="other"),{})
        _,device=self.approve()
        self.remote.models.append(dict(VIDEO,id="hyperflow",modes=["text"]))
        spec=dict(DRAFT,model="hyperflow",kind="video",seconds="auto",options={"steps":6,"seed":0})
        ticket=self.remote.submit(device,spec)
        self.assertEqual(self.remote.queue[ticket]["spec"]["options"],spec["options"])
        with self.assertRaises(remote.web.HTTPBadRequest):
            self.remote.submit(device,dict(spec,options={"steps":24}))


if __name__ == "__main__":
    unittest.main()

