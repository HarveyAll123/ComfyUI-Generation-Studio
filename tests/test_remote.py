"""Exercises the companion without opening sockets, reading user files, or running ComfyUI."""
import importlib.util
import json
import asyncio
import os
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

    def test_only_static_assets_are_encoded_and_only_by_request(self):
        import gzip
        source = remote._mobile_script()
        for accepted in ("gzip, deflate", "br, gzip;q=0.5", "gzip"):
            asset = remote._asset(SimpleNamespace(headers={"Accept-Encoding":accepted}), source, "text/javascript")
            self.assertEqual(asset.headers["Content-Encoding"], "gzip")
            self.assertEqual(gzip.decompress(asset.body), source)
            self.assertLess(len(asset.body), len(source)//2)
        for refused in ("identity", "gzip;q=0", "br, gzip; q=0.00", ""):
            asset = remote._asset(SimpleNamespace(headers={"Accept-Encoding":refused}), source, "text/javascript")
            self.assertNotIn("Content-Encoding", asset.headers)
            self.assertEqual(asset.body, source)
        self.assertNotIn("Content-Encoding", remote._json({"messages":["private"]}).headers)

    async def test_watch_sends_only_changes_and_wakes_on_authorized_updates(self):
        s=self.remote
        token,device=self.approve()
        s.runner=True
        s.grant(device, True)
        async def read(**kwargs):
            q = SimpleNamespace(cookies={remote.COOKIE:token},content_type="application/json",content_length=64,
                                json=AsyncMock(return_value={"op":"state",**kwargs}))
            return json.loads((await s.phone(q)).text)
        self.assertNotIn("versions",await read())
        initial=await read(known={})
        known=initial["versions"]
        self.assertEqual(initial["models"],[IMAGE,VIDEO])
        unchanged=await read(known=known)
        self.assertNotIn("models",unchanged)
        self.assertNotIn("jobs",unchanged)
        pending=asyncio.create_task(read(known=known,watch=True,since=0))
        await asyncio.sleep(0)
        self.assertFalse(pending.done())
        s.emit("chat","completed")
        notice=await asyncio.wait_for(pending,1)
        self.assertEqual(notice["alerts"]["events"][0]["kind"],"chat")
        pending=asyncio.create_task(read(known=known,watch=True))
        await asyncio.sleep(0)
        ticket=s.submit(device,DRAFT)
        changed=await asyncio.wait_for(pending,1)
        self.assertNotIn("models",changed)
        self.assertEqual(changed["jobs"][0]["id"],ticket)
        pending=asyncio.create_task(read(known=changed["versions"],watch=True))
        await asyncio.sleep(0)
        s.grant(device,False)
        reduced=await asyncio.wait_for(pending,1)
        self.assertFalse(reduced["workspace"])
        pending=asyncio.create_task(read(known=reduced["versions"],watch=True))
        await asyncio.sleep(0)
        s.revoke(device)
        self.assertEqual(await asyncio.wait_for(pending,1),{"check":""})
        self.assertFalse(s.waiters)

    async def test_pending_desktop_sync_delivers_command_without_second_round_trip(self):
        s=self.remote
        _,device=self.approve()
        s.runner=True
        s.owner="desktop-connection"
        pending=asyncio.create_task(s.desktop(dict(client=s.owner,op="sync",models=[IMAGE,VIDEO])))
        await asyncio.sleep(0)
        ticket=s.submit(device,DRAFT)
        command,=(await asyncio.wait_for(pending,1))["commands"]
        self.assertEqual(command["ticket"],ticket)
        self.assertFalse(s.sync({}))
        s.grant(device,True)
        pending=asyncio.create_task(s.desktop(dict(client=s.owner,op="sync",models=[IMAGE,VIDEO])))
        await asyncio.sleep(0)
        query=asyncio.create_task(s.relay(device,"chat",dict(request=dict(action="state"))))
        command,=(await asyncio.wait_for(pending,1))["commands"]
        self.assertEqual(command["task"],"chat")
        self.assertFalse(s.sync({}))
        await s.desktop(dict(client=s.owner,op="reply",device=device,ticket=command["ticket"],
                             revision=command["revision"],reply={"threads":[]}))
        self.assertEqual(json.loads((await query).text)["threads"],[])

    def test_known_chat_sections_do_not_retransmit_history(self):
        page=dict(threads=[{"id":"abc"}],messages=[dict(text="test "*1000)],busy=True,stage="Writing")
        first=json.loads(remote._snapshot(page,{"known":{}}).text)
        delta=json.loads(remote._snapshot(dict(page,stage="Done"),{"known":first["versions"]}).text)
        self.assertNotIn("threads",delta)
        self.assertNotIn("messages",delta)
        self.assertEqual(delta["stage"],"Done")
        self.assertLess(len(json.dumps(delta)),len(json.dumps(first))//10)
        changed=json.loads(remote._snapshot(dict(page,messages=[]),{"known":first["versions"]}).text)
        self.assertEqual(changed["messages"],[])
        self.assertNotIn("threads",changed)

    async def test_thumbnail_is_small_scoped_and_stripped_without_touching_original(self):
        if not importlib.util.find_spec("PIL"):
            self.skipTest("Needs Pillow")
        from PIL import Image, PngImagePlugin
        from io import BytesIO
        s=self.remote
        token,device=self.approve()
        s.grant(device,True)
        media=self.root/"H3_Studio"
        media.mkdir()
        image=media/"large.png"
        meta=PngImagePlugin.PngInfo()
        meta.add_text("prompt","sample private prompt")
        Image.new("RGB",(960,720),"green").save(image,pnginfo=meta)
        before=image.read_bytes()
        with patch.dict(sys.modules,folder_paths=SimpleNamespace(get_output_directory=lambda:str(self.root))):
            item=json.loads((await s.library(device,{})).text)["items"][0]
            request=SimpleNamespace(match_info={"ticket":item["id"]},query={"preview":"1"},
                                    cookies={remote.COOKIE:token},method="GET")
            data=await s.result(request)
            self.assertEqual(data.content_type,"image/jpeg")
            self.assertNotIn(b"sample private prompt",data.body)
            with Image.open(BytesIO(data.body)) as thumb:
                self.assertEqual(thumb.size,(480,360))
            self.assertEqual(image.read_bytes(),before)
            request.query["download"]="1"
            with self.assertRaises(remote.web.HTTPBadRequest):
                await s.result(request)
            request.query.pop("download")
            def revoke(*_):
                s.grant(device,False)
                return b"ignored"
            with patch.object(asyncio,"to_thread",AsyncMock(side_effect=revoke)):
                with self.assertRaises(remote.web.HTTPForbidden):
                    await s.result(request)

    def test_video_preview_decodes_one_frame_without_upsampling(self):
        if not importlib.util.find_spec("PIL") or not importlib.util.find_spec("av"):
            self.skipTest("Needs Pillow and PyAV")
        import base64
        from PIL import Image
        from io import BytesIO
        video=self.root/"small.webm"
        text=(ROOT/"tests/fixtures/preview-clip.cjs").read_text(encoding="utf8")
        video.write_bytes(base64.b64decode(text.split("Buffer.from(")[1].split("'")[1]))
        info=video.stat()
        data=remote._thumbnail(video,"video",(info.st_size,info.st_mtime_ns))
        with Image.open(BytesIO(data)) as frame:
            self.assertEqual(frame.size,(32,32))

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

    async def test_chat_draft_handles_are_per_phone_and_expire(self):
        s = self.remote
        _, device = self.approve()
        s.grant(device, True)
        upload, library, expired = "a" * 24, "b" * 24, "c" * 24
        s.refs[device] = {upload: {"type": "image", "name": "phone.png"}}
        s.shared[device] = {library: {"size": 128}}
        body = dict(request=dict(action="send", text="Edit this image", refs=[upload]))
        request = asyncio.create_task(s.relay(device, "chat", body))
        await asyncio.sleep(0)
        cmd, = s.sync({})
        self.assertEqual(cmd["spec"]["phoneInputs"], [upload])
        self.assertNotIn("phoneInputs", body["request"])
        refs = [dict(source=dict(inputId=h, size=128)) for h in (upload, library, expired)]
        s.requests[cmd["ticket"]][1].set_result(dict(threads=[], references=refs,
            messages=[dict(draft=dict(inputs=[dict(source=dict(inputId=expired, size=128))]))]))
        page = json.loads((await request).text)
        self.assertEqual(page["references"][0]["source"]["inputId"], upload)
        self.assertEqual(page["references"][1]["source"]["libraryId"], library)
        self.assertNotIn(expired, json.dumps(page))
        with self.assertRaises(remote.web.HTTPBadRequest):
            remote._workspace_request("chat", dict(body["request"], phoneInputs=[expired]), s.refs[device])

    def test_saved_chat_sources_survive_upload_expiry(self):
        service = self.remote
        _, device = self.approve()
        service.grant(device, True)
        source = dict(savedId="f" * 24, size=100)
        refs = [dict(tag="@Image-3", source=dict(source, name="private.png"))]
        for invalid in (dict(source, savedId="G" * 24), dict(source, size=0),
                        dict(source, size=24 * 1024 * 1024 + 1), dict(source, size=True)):
            refs.append(dict(source=invalid))
        reply = dict(references=refs,
                     messages=[dict(draft=dict(inputs=[dict(tag="@Image-3", source=source.copy())]))])
        service.chat_results(device, reply)
        self.assertEqual(reply["references"][0]["source"], source)
        self.assertEqual(reply["messages"][0]["draft"]["inputs"][0]["source"], source)
        self.assertTrue(all("source" not in ref for ref in reply["references"][1:]))
        self.assertNotIn(source["savedId"], service.refs.get(device, {}))
        # When Remote alone restarts, a running desktop may still remember
        # the expired upload. Prefer the live handle only while valid.
        upload = "a" * 24
        service.refs.setdefault(device, {})[upload] = dict(type="image")
        for live in (True, False):
            if not live:
                service.refs[device].clear()
            ref = dict(source=dict(source, inputId=upload))
            service.chat_results(device, dict(references=[ref], messages=[]))
            self.assertEqual(ref["source"], dict(inputId=upload, size=100) if live else source)

    async def test_recover_saved_input_only_for_requesting_workspace(self):
        service = self.remote
        _, device = self.approve()
        _, other = self.approve("Second")
        service.grant(device, True)
        service.grant(other, True)
        body = dict(op="attachSaved", id="f" * 24)
        for invalid in (dict(body, id="F" * 24), dict(body, id="short"), dict(body, name="private.png")):
            with self.assertRaises(remote.web.HTTPBadRequest):
                await service.relay(device, "attachSaved", invalid)
        task = asyncio.create_task(service.relay(device, "attachSaved", body))
        await asyncio.sleep(0)
        command, = service.sync({"models": [IMAGE]})
        self.assertEqual(command["owner"], device)
        self.assertEqual(command["task"], "attachSaved")
        self.assertEqual(command["spec"], {"id": body["id"]})
        service.requests[command["ticket"]][1].set_result(dict(type="image"))
        reply = json.loads((await task).text)
        self.assertEqual(set(reply), {"id"})
        key = reply["id"]
        self.assertNotEqual(key, body["id"])
        draft = dict(DRAFT, mode="edit", refs=[key])
        with self.assertRaises(remote.web.HTTPBadRequest):
            service.submit(other, draft)
        with self.assertRaises(remote.web.HTTPBadRequest):
            service.submit(device, dict(draft, refs=[body["id"]]))
        with self.assertRaises(remote.web.HTTPBadRequest):
            service.submit(device, dict(draft, mode="text"))
        ticket = service.submit(device, draft)
        self.assertEqual(service.queue[ticket]["spec"]["refs"][0]["type"], "image")
        service.runner = True
        service.owner = "desktop-connection"
        service.sync({"models": [IMAGE]})
        verify = dict(op="verify", client=service.owner, ticket=ticket, device=device)
        self.assertTrue((await service.desktop(verify))["valid"])

        # Withdrawing workspace access also invalidates an in-flight recovery.
        lookup = asyncio.create_task(service.relay(device, "attachSaved", body))
        await asyncio.sleep(0)
        service.grant(device, False)
        with self.assertRaises(remote.web.HTTPForbidden):
            await lookup
        with self.assertRaises(remote.web.HTTPForbidden):
            await service.desktop(verify)
        with self.assertRaises(remote.web.HTTPForbidden):
            await service.relay(device, "attachSaved", body)
        with self.assertRaises(remote.web.HTTPBadRequest):
            service.submit(device, draft)
        service.grant(device, True)
        with self.assertRaises(remote.web.HTTPForbidden):
            await service.desktop(verify)
        with self.assertRaises(remote.web.HTTPBadRequest):
            service.submit(device, draft)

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

    def test_library_excludes_linked_files(self):
        source = self.root / "outside.png"
        source.write_bytes(b"not a studio output")
        folder = self.root / "H3_Studio"
        folder.mkdir()
        try:
            os.link(source, folder / "linked.png")
        except OSError:
            self.skipTest("Hard links unavailable on the temporary volume")
        self.assertEqual(remote._library_page(self.root, {}), ([], 0))
        with self.assertRaises(remote.web.HTTPNotFound):
            remote._output(self.root, dict(filename="linked.png", subfolder="H3_Studio"))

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
            for area, key in (("chat", "threads"), ("director", "shots")):
                request = asyncio.create_task(s.relay(owner, area, {"request": {"action": "state"}}))
                await asyncio.sleep(0)
                cmd, = s.sync({})
                await desktop("reply", revision=cmd["revision"], ticket=cmd["ticket"], reply={key: []})
                self.assertTrue(json.loads((await request).text)["acceptsLabels"])
            with self.assertRaises(remote.web.HTTPForbidden):
                await s.relay(other, "director", {"request": dict(action="previewTag", project="p",
                               revision="r", shot="s", tag="@Image-1")})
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

    async def test_library_attachments_stay_local_and_scoped(self):
        if importlib.util.find_spec("PIL") is None:
            self.skipTest("Needs Pillow")
        from PIL import Image
        service = self.remote
        token, device = self.approve()
        second, other = self.approve("Second")
        media = self.root / "H3_Studio"
        media.mkdir()
        source = media / "picture.png"
        Image.new("RGB", (2, 3)).save(source)
        input_dir = self.root / "input"
        input_dir.mkdir()
        folders = SimpleNamespace(get_output_directory=lambda: self.root, get_input_directory=lambda: input_dir)

        async def attach(cookie, key, **extra):
            req = SimpleNamespace(cookies={remote.COOKIE: cookie}, content_type="application/json", content_length=100,
                                  json=AsyncMock(return_value=dict(op="attach", id=key, **extra)))
            return json.loads((await service.phone(req)).text)

        with patch.dict(sys.modules, folder_paths=folders):
            with self.assertRaises(remote.web.HTTPUnauthorized):
                await attach("", "picture.png")
            with self.assertRaises(remote.web.HTTPForbidden):
                await attach(token, "picture.png")
            service.grant(device, True)
            service.grant(other, True)
            row, = json.loads((await service.library(device, {})).text)["items"]
            key = row["id"]
            with self.assertRaises(remote.web.HTTPNotFound):
                await attach(second, key)
            with self.assertRaises(remote.web.HTTPNotFound):
                await attach(token, "picture.png")
            with self.assertRaises(remote.web.HTTPBadRequest):
                await attach(token, key, path="picture.png")
            response = await attach(token, key)
            self.assertEqual(set(response), {"id"})
            upload = response["id"]
            self.assertNotEqual(upload, key)
            ref = service.refs[device][upload]
            self.assertEqual((ref["type"], ref["width"], ref["height"]), ("image", 2, 3))
            self.assertRegex(ref["path"], r"^H3_Studio/phone-[a-f0-9]{32}\.png$")
            self.assertEqual((input_dir / ref["path"]).read_bytes(), source.read_bytes())
            spec = remote._workspace_request("chat", dict(action="send", text="Describe it", refs=[upload]),
                                             service.refs[device])
            self.assertEqual(spec["refs"], [ref])
            self.assertEqual(await attach(token, key), response)
            self.assertEqual(len(list((input_dir / "H3_Studio").iterdir())), 1)
            source.write_bytes(b"updated output")
            with self.assertRaises(remote.web.HTTPNotFound):
                await attach(token, key)
            service.refs[device]["basic"] = {"type": "image"}
            service.grant(device, False)
            self.assertEqual(set(service.refs[device]), {"basic"})
            with self.assertRaises(remote.web.HTTPBadRequest):
                service.submit(device, dict(DRAFT, mode="edit", refs=[upload]))
            service.grant(device, True)
            with self.assertRaises(remote.web.HTTPNotFound):
                await attach(token, key)

    async def test_library_attachment_validates_media_limits_and_grants(self):
        service = self.remote
        _, device = self.approve()
        service.grant(device, True)
        media = self.root / "H3_Studio"
        media.mkdir()
        for name in ("unsupported.mp3", "broken.wav", "large.png", "changed.png"):
            (media / name).write_bytes(b"test file")
        folders = SimpleNamespace(get_output_directory=lambda: self.root, get_input_directory=lambda: self.root)

        def revoke(*args):
            service.grant(device, False)
            service.grant(device, True)
            return {"type": "image"}

        with patch.dict(sys.modules, folder_paths=folders):
            items = json.loads((await service.library(device, {})).text)["items"]
            keys = {item["name"]: dict(op="attach", id=item["id"]) for item in items}
            for name in ("unsupported.mp3", "broken.wav"):
                with self.assertRaises(remote.web.HTTPUnsupportedMediaType):
                    await service.attach(device, keys[name])
            with patch.object(remote, "MAX_UPLOAD", 8):
                with self.assertRaises(remote.web.HTTPUnsupportedMediaType):
                    await service.attach(device, keys["large.png"])
            changed = media / "changed.png"
            stamp = changed.stat().st_mtime_ns - 2_000_000_000
            os.utime(changed, ns=(stamp, stamp))
            with self.assertRaises(remote.web.HTTPNotFound):
                await service.attach(device, keys["changed.png"])
            service.refs[device] = {str(i): {} for i in range(64)}
            with self.assertRaises(remote.web.HTTPTooManyRequests):
                await service.attach(device, keys["large.png"])
            service.refs[device].clear()
            with patch.object(asyncio, "to_thread", AsyncMock(side_effect=revoke)):
                with self.assertRaises(remote.web.HTTPForbidden):
                    await service.attach(device, keys["large.png"])
            self.assertFalse(service.refs[device])

    def test_remote_conversation_actions_need_specific_thread_and_confirmation(self):
        valid = [
            dict(action="preview", thread="one", hidden=False, tag="@Image-1"),
            dict(action="preview", thread="two", hidden=True, tag="@Audio-7"),
            dict(action="state", hidden=True), dict(action="rename", thread="x", title="Title", hidden=True),
            dict(action="autoTitle", thread="x"),
            dict(action="hide", thread="x"), dict(action="restore", thread="x", hidden=True),
            dict(action="delete", thread="x", confirmDelete=True),
            dict(action="delete", thread="x", hidden=True, confirmDelete=True),
        ]
        for request in valid:
            self.assertEqual(remote._workspace_request("chat", request, {}), request)
        invalid = [
            dict(action="preview", tag="@Image-1"),
            dict(action="preview", thread="one", tag="@Image-1", title="other"),
            dict(action="preview", thread="one", tag="file.png"),
            dict(action="state", thread="one", tag="@Video-1"),
            dict(action="send", text="test", refs=[], labels=["one.jpg"]),
            dict(action="send", text="test", refs=[], labels="test"),
            dict(action="rename", title="Title"), dict(action="hide", thread=""),
            dict(action="autoTitle", thread=""),
            dict(action="restore", hidden=True), dict(action="delete", confirmDelete=True),
            dict(action="delete", thread=" ", confirmDelete=True), dict(action="delete", thread="x"),
            dict(action="delete", thread="x", confirmDelete=False), dict(action="delete", thread="x", confirmDelete=1),
            dict(action="hide", thread="x", hidden=True), dict(action="restore", thread="x"),
            dict(action="restore", thread="x", hidden="true"), dict(action="state", confirmDelete=True),
        ]
        for request in invalid:
            with self.subTest(request=request), self.assertRaises(remote.web.HTTPBadRequest):
                remote._workspace_request("chat", request, {})

    def test_chat_revision_requires_specific_thread_and_opaque_turn(self):
        turn = "turn-d3e9a8ec-7170-45db-abbc-a66c3e87a11b"
        edit = dict(action="edit", thread="abc", hidden=False, turn=turn, text="Review @Image-1")
        redo = dict(action="regenerate", thread="abc", hidden=True, turn=turn)
        preview = dict(action="preview", thread="abc", hidden=True, turn=turn, tag="@Image-1")
        self.assertEqual(remote._workspace_request("chat", preview, {}), preview)
        with self.assertRaises(remote.web.HTTPBadRequest):
            remote._workspace_request("chat", dict(preview, turn="0"), {})
        uploads = {"tmp": {"type": "image", "name": "mobile.png"}}
        for request in (edit, redo):
            self.assertEqual(remote._workspace_request("chat", request, uploads), request)
            invalid = [
                {name: value for name, value in request.items() if name != key}
                for key in ("thread", "turn")
            ] + [
                dict(request, thread=""), dict(request, thread="../other"), dict(request, hidden=1),
                dict(request, turn=1), dict(request, turn="1"), dict(request, turn=""),
                dict(request, turn="turn-1"), dict(request, turn=turn + "/other"),
                dict(request, turn="turn-" + "z" * 36),
                dict(request, refs=["tmp"]), dict(request, refs=["tmp"], labels=["mobile.png"]),
                dict(request, model="other"), dict(request, confirmDelete=True), dict(request, title="Other"),
            ]
            for item in invalid:
                with self.subTest(item=item), self.assertRaises(remote.web.HTTPBadRequest):
                    remote._workspace_request("chat", item, uploads)
        for item in (dict(action="edit", thread="abc", hidden=False, turn=turn),
                     dict(edit, text="  "), dict(edit, text="a" * 4001), dict(redo, text="replacement"),
                     dict(edit, action="send"), dict(redo, action="state")):
            with self.subTest(item=item), self.assertRaises(remote.web.HTTPBadRequest):
                remote._workspace_request("chat", item, uploads)

    def test_director_reference_preview_and_labels(self):
        request = dict(action="previewTag", shot="shot-1", revision="r", project="p", tag="@Image-1")
        self.assertEqual(remote._workspace_request("director", request, {}), request)
        for invalid in [
            {k: v for k, v in request.items() if k != key} for key in request
        ] + [dict(request, tag="@Image-0"), dict(request, tag="cover.png"), dict(request, title="other"),
             dict(request, path="test.png"), dict(request, project=""), dict(request, action="preview"),
             dict(action="add", refs=[], labels=["extra.png"]),
             dict(action="edit", refs=["r"], labels=["folder/ref.png"])]:
            with self.subTest(request=invalid), self.assertRaises(remote.web.HTTPBadRequest):
                remote._workspace_request("director", invalid, {"r": {"name": "safe.png"}})
        edit = dict(action="edit", refs=["r"], labels=["mountains.png"])
        self.assertEqual(remote._workspace_request("director", edit, {"r": {"name": "safe.png"}}),
                         dict(edit, refs=[{"name": "safe.png"}]))

    async def test_notification_events_are_scoped_and_deduplicated(self):
        service = self.remote
        phone, device = self.approve("Basic")
        second, _ = self.approve("Other")
        remote_token, workspace = self.approve("Workspace")
        service.grant(workspace, True)

        async def events(token, **kwargs):
            request = SimpleNamespace(cookies={remote.COOKIE: token}, content_type="application/json", content_length=60,
                                      json=AsyncMock(return_value=dict(op="events", **kwargs)))
            return json.loads((await service.phone(request)).text)

        with self.assertRaises(remote.web.HTTPUnauthorized):
            await events("")
        with self.assertRaises(remote.web.HTTPBadRequest):
            await events(phone, since=True)
        since = {token: (await events(token))["cursor"] for token in (phone, second, remote_token)}
        ticket = service.submit(device, DRAFT)
        service.sync({})
        service.sync({"acks": {ticket: {"id": "job-1"}}})
        body = dict(models=[IMAGE], jobs=[dict(id="job-1", status="completed", file={"filename": "sensitive.png"})],
                    events=[dict(id="0"*36, kind="chat", status="completed", text="secret prompt"),
                            dict(id="1"*36, kind="audio", status="failed", error="stamp"),
                            dict(id="2"*36, kind="video", status="completed")])
        service.sync(body)
        service.sync(body)
        for token in (phone, second, remote_token):
            self.assertEqual((await events(token))["events"], [])
        basic = (await events(phone, since=since[phone]))["events"]
        self.assertEqual([(e["kind"], e["status"]) for e in basic], [("image", "completed")])
        self.assertEqual(await events(second, since=since[second]), dict(cursor=since[second], events=[]))
        page = await events(remote_token, since=since[remote_token])
        self.assertEqual([(e["kind"], e["status"]) for e in page["events"]],
                         [("chat", "completed"), ("audio", "failed"), ("video", "completed"), ("image", "completed")])
        self.assertTrue(all(set(e) == {"id", "kind", "status"} for e in page["events"]))
        self.assertTrue(all(since[remote_token] < e["id"] <= page["cursor"] for e in page["events"]))
        self.assertFalse((await events(remote_token, since=page["cursor"]))["events"])
        ticket = service.submit(device, DRAFT)
        service.sync({})
        service.sync({"acks": {ticket: {"failed": True}}})
        self.assertEqual((await events(phone, since=basic[0]["id"]))["events"][0]["status"], "failed")
        service.grant(workspace, False)
        self.assertEqual((await events(remote_token, since=since[remote_token]))["events"], [])
        service.revoke(device)
        self.assertNotIn(device, service.events)
        with self.assertRaises(remote.web.HTTPUnauthorized):
            await events(phone, since=since[phone])

    def test_event_history_is_bounded_and_ignores_cancellations(self):
        _, device = self.approve()
        self.remote.grant(device, True)
        for _ in range(70):
            self.remote.emit("chat", "completed")
        self.remote.emit("image", "canceled")
        page = json.loads(self.remote.read_events(device, {"since": 0}).text)
        self.assertEqual(len(page["events"]), 64)
        self.assertEqual(len({item["id"] for item in page["events"]}), 64)
        self.assertTrue(all(item["kind"] == "chat" for item in page["events"]))

    def test_chat_can_attach_only_current_outputs_shared_with_this_phone(self):
        directory = self.root / "H3_Studio"
        directory.mkdir()
        path = directory / "sample_00001_.flac"
        path.write_bytes(b"test file")
        record = remote._library_page(self.root, {})[0][0]
        body = dict(action="send", thread="", text="Describe it", refs=["file-id"])
        with patch.dict(sys.modules, folder_paths=SimpleNamespace(get_output_directory=lambda: self.root)):
            with self.assertRaises(remote.web.HTTPBadRequest):
                remote._workspace_request("chat", body, {}, {})
            with self.assertRaises(remote.web.HTTPBadRequest):
                remote._workspace_request("director", dict(body, action="add"), {}, {"file-id": record})
            ref = remote._workspace_request("chat", body, {}, {"file-id": record})["refs"][0]
            self.assertTrue(ref["library"])
            self.assertEqual(ref["type"], "audio")
            self.assertEqual(remote._read_chat_output(self.root, ref), b"test file")
            path.write_bytes(b"replacement")
            with self.assertRaises(remote.web.HTTPNotFound):
                remote._read_chat_output(self.root, ref)
            with self.assertRaises(remote.web.HTTPNotFound):
                remote._workspace_request("chat", body, {}, {"file-id": record})

    def test_mobile_requests_and_advanced_settings(self):
        bundle = remote._mobile_script()
        for component in (b"mountPhoneChat", b"mountPhoneDirector", b"mountPhoneControls"):
            self.assertGreaterEqual(bundle.count(b"function " + component + b"("), 2)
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

