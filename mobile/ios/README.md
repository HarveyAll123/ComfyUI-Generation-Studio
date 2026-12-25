# Studio Remote for iPhone and iPad

Studio Remote 1.0.0 (build 13) runs on iOS and iPadOS 17 or later. Open it from the Home Screen. The app includes a native computer list, certificate verification, a separate WebKit profile for each computer, and native export controls. Generation Studio on your computer provides the workspace and runs the models. Keep Studio open and your computer awake.

With the matching desktop update, Chat includes **Draft** for editing or copying a prompt. **Open in Create** lets you review it. A direct generation request runs on the PC. Send “make it” after a complete media draft to start a job. Build 13 adds searchable **Send to Chat** destinations, an **Audio** filter and prompt-based Auto settings with the matching PC update. Reopen the saved computer to refresh the workspace.

## Run on an Apple device

1. On a Mac, open **StudioRemote.xcodeproj** with Xcode 16 or later and an iOS SDK compatible with your device. Choose the **StudioRemote** scheme and your connected iPhone or iPad.
2. In the StudioRemote target under **Signing & Capabilities**, select your Apple development team. Choose a unique bundle identifier if required. Keep it consistent for future updates. The project uses automatic signing and includes no certificates or private keys.
3. Click **Run**. Follow Apple's instructions for [installing a development build on your device](https://developer.apple.com/documentation/xcode/running-your-app-in-simulator-or-on-a-device). Once installed, launch Studio Remote directly. Safari has a separate login.
4. For distribution, choose a device destination, use **Product → Archive**, then validate and distribute the archive through Organizer. This is an Xcode source project. It contains no signed IPA.

For a compile check on a Mac with the iOS simulator SDK installed, run the following in the directory containing this file.

```sh
xcodebuild -project StudioRemote.xcodeproj -scheme StudioRemote -configuration Debug \
  -destination 'generic/platform=iOS Simulator' CODE_SIGNING_ALLOWED=NO build
```

### Optional simulator build on GitHub

The full repository includes a manual workflow in `.github/workflows/studio-remote-ios.yml`. Once that file is on the default branch, choose **Actions → Build Studio Remote for iOS Simulator → Run workflow**. It uses a hosted Mac, which may consume GitHub Actions minutes. The artifact contains a simulator app and cannot be installed on a physical iPhone. The workflow has no signing keys or automatic triggers. See [GitHub's manual workflow guide](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/manually-run-a-workflow).

## Connect

Tap **How to connect** on the Studio Remote home screen. Choose **Same Wi-Fi / router** for a local connection. For mobile data or another Wi-Fi network, choose **Different networks**. Tap **Open App Store** for [Tailscale on iPhone and iPad](https://apps.apple.com/app/tailscale/id1470499037). On your computer, use the [Tailscale download page](https://tailscale.com/download).

Sign in to Tailscale with the same account on both devices. Allow VPN setup, connect both devices and check that your computer appears online in the Tailscale app. In Studio, use the computer’s Tailscale address starting with 100. The guide inside the connected workspace asks before opening the store. Installation is your choice.

1. On your computer, open **Phone**, select a private network address, then enable remote access. For access beyond your Wi-Fi, use a private VPN on both devices. Keep the computer and ComfyUI off the public internet.
2. In the app, enter the private IPv4 address or the full HTTPS address displayed by Studio. The app uses port 8643. Choose a nickname and tap **Connect**. Grant local network access if prompted.
3. Compare all 32 pairs of the SHA-256 fingerprint with **Verify certificate** on the computer before accepting. A change blocks reconnection. Check the computer's identity before removing a saved entry and verifying a replacement.
4. Use **Pair a phone** on the desktop. Enter its one-time eight-digit code on the phone, compare the confirmation numbers and approve the matching device on the computer.
5. Select the saved computer next time. If your session expires, pair again. A saved address by itself does not grant access.
6. Tap **+** and choose a source. If WebKit asks, select **Photo Library** for pictures and videos. Use compatible JPEG, PNG, WebP, H.264 MP4 or PCM WAV files. The available references depend on the model and input mode. To manage chats, projects, the queue and Library, open **Phone → Trusted devices** on your computer and select **Enable workspace** beside the intended phone. Reconnect to the saved computer to load the latest interface.

## Save results

Choose **Download** to keep the original, including its embedded metadata. **Phone copy** requests a smaller file from the computer when available. Leave the app open until the transfer finishes. Studio checks the received byte count against the server's response before presenting a destination.

- **Save to Photos** appears for JPEG, PNG, WebP, MP4, MOV and M4V files. The app requests [add-only permission](https://developer.apple.com/documentation/photos/phaccesslevel/addonly) when you choose this option. It [passes the downloaded file directly to Photos](https://developer.apple.com/documentation/photos/phassetcreationrequest/addresource(with:fileurl:options:)). If access is denied or Photos cannot import a particular format or codec, choose **Save to Files** using the same download.
- **Save to Files** supports all downloads, including audio. Choose **On My iPhone** or **On My iPad** to keep the file in local storage. A cloud storage destination can upload the file.
- **Cancel** discards the temporary download when you dismiss the export sheet. A canceled Files picker returns to the destination choices.

**Privacy matters after saving.** Your Studio privacy cover only applies inside the app. Originals can include prompts or other metadata. Photos and cloud folders can sync the saved media to other devices.

With **Privacy on**, Studio Remote covers its workspace during detected screen recording or mirroring. It also covers the app when inactive. iOS reports an ordinary screenshot after capture, so a screenshot can still include visible prompts, filenames, your computer address and anything you explicitly revealed. Keep previews covered when you need them private.

**Forget this computer** inside the connected workspace revokes that login on the computer and removes its local profile. The trash icon on the native computer list removes the local connection only. On the desktop, remove any unneeded phone using **Trusted devices**. Removing an entry leaves existing downloads in place.

The app covers its workspace when inactive. It only contacts the selected private address and verifies its saved certificate before loading the workspace. Turn on notifications in the workspace and grant permission for local alerts. Studio uses separate sounds for completed jobs, failed requests and Chat replies. The notices omit prompts and filenames. Keep Studio Remote active for prompt delivery. iOS can suspend a background app, and the app has no push service.

## Verification

From this folder, run `python -B tests/check_project.py` for offline Swift syntax, Xcode project, plist, sounds, export source and icon checks. The script uses `tree-sitter`, `tree-sitter-swift` and `openstep-parser` from your Python environment or a local `.qa` directory.

These checks do not compile an Apple binary. On an Apple device, verify pairing, background preview protection, Photos access allowed and denied, Files cancellation, audio export, interrupted downloads, and original file size. For an exact comparison, export the original to Files and compare its SHA-256 checksum with the desktop output.
