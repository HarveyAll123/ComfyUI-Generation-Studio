# Studio Remote for Android

This companion runs on Android 10 and later with a current Android System WebView. Install the test APK on the phone. Leave Generation Studio and its backend running on the computer. The phone loads its generation controls from that computer each time it connects.

## Connect

1. Put both devices on the same trusted Wi-Fi or private VPN. In Generation Studio open **Phone** and start the remote. Use the displayed private IPv4 address on port 8643. Public addresses and DNS names are unsupported.
2. In Studio Remote, enter the address and tap **Connect**. Compare the **entire SHA-256 fingerprint** with the one shown on the computer. Tap **Matches** only when they agree. A changed certificate blocks reconnecting. Verify the change on the computer before removing and re-adding the address.
3. Enter the eight-digit pairing code, compare the second number on both screens, then approve the phone on the computer. Next time tap the computer under **Your computers**. The computer can expire or revoke access. A new pairing is required after 90 days.
4. Use **Jobs** to check progress. In build 8, **Download** saves an original to **Gallery** for images and videos, **Music** for audio, or **Files**. **Phone copy** requests a smaller JPEG or MP4 from an idle computer. Keep the app open until saving finishes. If interrupted, check the file before retrying.
5. Use **Computers → Remove** to forget an address and request revocation. If the computer is offline, also remove this phone in the desktop **Phone** panel.

The file picker supports JPEG, PNG and WebP, plus MP4 and WAV for compatible workflows. Camera capture requires a camera app. Each attachment is limited to 24 MiB. Rotation preserves the active screen. Switching away pauses playback and invokes the mobile privacy cover. The window blocks screenshots and recent-app snapshots. Saved files, originals and other apps are outside this protection. Leaving the computer screen clears unsent drafts and attachments. Check jobs while connected. Background alerts are not guaranteed.

For Chat, Director, the PC queue and Library, open **Phone → Trusted devices** in Studio on your computer. Choose **Enable workspace** next to the intended phone. Tap the saved computer again in the app. The [remote guide](../../docs/remote.md) covers access and privacy. Build 7 can use the new tabs and native saving with the updated computer. Build 8 adds connection guidance on the saved computer screen.

## Implementation and local builds

The app checks certificate dates, the IP subject alternative name and the exact certificate fingerprint before making Studio requests. Pairing credentials are encrypted using Android Keystore. The WebView receives a restricted set of resources through the pinned native HTTPS client and passes requests through the bundled bridge. It receives no session cookie. The compact download probes the original filename with HEAD and uses a single GET for the actual conversion.

From the repository root on Windows with Android SDK platform 36, build-tools 36.0.0 and Android Studio's JDK installed, run

```powershell
.\mobile\android\build.ps1
```

Use `-Sdk`, `-Jdk` or `-Output` to override paths. The script builds without downloading dependencies and verifies APK signing and alignment. The default output is `mobile/android/build/Generation-Studio-Remote-Android.apk`. The test signing key is stored outside the repository in `~/.generation-studio/android/studio-test.jks`. Keep it private. Reuse the same key for local updates. Distribution requires a separate release signing process.

Run offline checks with a JDK and Node.js 20+ on PATH

```powershell
javac -d mobile/android/build/checks mobile/android/src/Endpoint.java mobile/android/src/MediaDownload.java mobile/android/tests/EndpointTest.java mobile/android/tests/MediaDownloadTest.java
java -ea -cp mobile/android/build/checks studio.generation.remote.EndpointTest
java -ea -cp mobile/android/build/checks studio.generation.remote.MediaDownloadTest
node mobile/android/tests/bridge.cjs
```

If playwright-core and its Chromium browser are available, run `node mobile/android/tests/webview.cjs` to exercise the real mobile screen and bridge together using simulated Android callbacks and offline requests.

These checks cover allowed addresses, resource paths, bounded reads, bridge requests, chunked uploads and routing for both download buttons. A physical device is still needed to verify pairing, the camera, file picker, privacy cover, rotating the screen and saving output with an actual desktop.

