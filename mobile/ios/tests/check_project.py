"""Offline source and bundle checks. The Apple SDK is still needed to compile."""
import json
import plistlib
import struct
import sys
from pathlib import Path
from xml.etree import ElementTree

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / ".qa"))
from openstep_parser import OpenStepDecoder
from tree_sitter import Language, Parser
import tree_sitter_swift


def main():
    app = ROOT / "App"
    project = ROOT / "StudioRemote.xcodeproj"
    objects = OpenStepDecoder.ParseFromString((project / "project.pbxproj").read_text(encoding="utf8"))["objects"]
    scheme = ElementTree.parse(project / "xcshareddata/xcschemes/StudioRemote.xcscheme")
    for buildable in scheme.iter("BuildableReference"):
        assert objects[buildable.attrib["BlueprintIdentifier"]]["isa"] == "PBXNativeTarget"
    settings = [obj["buildSettings"] for obj in objects.values() if obj.get("isa") == "XCBuildConfiguration"]
    assert [s["CURRENT_PROJECT_VERSION"] for s in settings if "CURRENT_PROJECT_VERSION" in s] == ["13", "13"]
    resources = next(o["files"] for o in objects.values() if o["isa"] == "PBXResourcesBuildPhase")
    files = {objects[objects[key]["fileRef"]]["path"] for key in resources}
    for event in ("chat", "success", "failure"):
        sound = f"Sounds/studio_{event}.wav"
        assert sound in files and (app / sound).read_bytes().startswith(b"RIFF")
    sources = next(o["files"] for o in objects.values() if o["isa"] == "PBXSourcesBuildPhase")
    filenames = {objects[objects[key]["fileRef"]]["path"] for key in sources}
    assert filenames == {file.name for file in app.glob("*.swift")}
    parser = Parser(Language(tree_sitter_swift.language()))
    for name in sorted(filenames):
        source = (app / name).read_bytes()
        assert not parser.parse(source).root_node.has_error, f"Swift syntax error in {name}"
    info = plistlib.loads((app / "Info.plist").read_bytes())
    assert info["NSPhotoLibraryAddUsageDescription"]
    assert info["CFBundleVersion"] == "$(CURRENT_PROJECT_VERSION)"
    assert not info["NSAppTransportSecurity"].get("NSAllowsArbitraryLoads")
    assert plistlib.loads((app / "PrivacyInfo.xcprivacy").read_bytes())["NSPrivacyTracking"] is False
    folder = app / "Assets.xcassets/AppIcon.appiconset"
    entry = json.loads((folder / "Contents.json").read_text(encoding="utf8"))["images"][0]
    icon = (folder / entry["filename"]).read_bytes()
    assert icon.startswith(b"\x89PNG\r\n\x1a\n") and struct.unpack(">II", icon[16:24]) == (1024, 1024)
    screen = (app / "RemoteScreen.swift").read_text(encoding="utf8")
    lifecycle = (app / "StudioRemoteApp.swift").read_text(encoding="utf8")
    assert "if phase != .active" in lifecycle and "window.studioCover" in screen
    assert "https://apps.apple.com/app/tailscale/id1470499037" in lifecycle
    assert "Link(destination: TailscaleListing.appStore)" in lifecycle
    for guard in ('name: "studioTailscale"', 'forName: "studioTailscale"',
                  'message.name == "studioTailscale", action == "open"', 'host.owns(message.frameInfo.request.url)',
                  "message.webView === page", "navigator.userActivation?.isActive === true",
                  "UIApplication.shared.open(TailscaleListing.appStore)"):
        assert guard in screen, f"Check fixed App Store action for {guard}"
    for guard in ("isSceneCaptured", "privacy && captured", "private var privacy = true",
                  'name: "studioPrivacy"', 'forName: "studioPrivacy"', 'parent.privacy = action != "off"',
                  "message.frameInfo.isMainFrame", "host.owns(webView?.url)", "window.studioResume"):
        assert guard in screen, f"Missing capture guard for {guard}"
    for guard in ("fingerprint == host.fingerprint", "Int64(size) == count",
                  "requestAuthorization(for: .addOnly)", "addResource(with: kind, fileURL: source",
                  "UIDocumentPickerViewController(forExporting:", "response.expectedContentLength > 0"):
        assert guard in screen, f"Check transfer contract for {guard}"
    print("Studio Remote iOS build 13 passes Swift syntax, project, plist, sounds, icon and export source checks.")


if __name__ == "__main__":
    main()
