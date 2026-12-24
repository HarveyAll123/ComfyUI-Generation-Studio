# Studio Remote for iPhone and iPad

The iOS app connects to Generation Studio Beta 6 on a computer you control. It includes a native computer list, certificate verification, a per-computer WebKit profile and a Save to Files dialog. The computer serves the mobile interface and runs the models. Keep Studio open. iOS 17 or later is required.

## Run on an Apple device

1. On a Mac, open **StudioRemote.xcodeproj** with Xcode 16 or later. Choose **StudioRemote** and your connected iPhone or iPad.
2. In **Signing & Capabilities**, select your Apple development team. Choose a unique bundle identifier if required. The project uses automatic signing and includes no certificates or private keys.
3. Click **Run**. Follow Apple's instructions for [installing a development build on your device](https://developer.apple.com/documentation/xcode/running-your-app-in-simulator-or-on-a-device). To distribute a signed build, archive the Release scheme and use Apple's distribution tools. This source package contains no signed IPA.
4. For an alternative without Xcode, use the browser link in the desktop Phone workspace. Safari and the iOS app have separate logins.

For a compile check on a Mac with the iOS simulator SDK installed, run the following in the directory containing this file.

```sh
xcodebuild -project StudioRemote.xcodeproj -scheme StudioRemote -configuration Debug \
  -destination 'generic/platform=iOS Simulator' CODE_SIGNING_ALLOWED=NO build
```

## Connect

1. On your computer, open **Phone**, select a private network address, then enable remote access. For access beyond your Wi-Fi, use a private VPN on both devices. Keep the computer and ComfyUI off the public internet.
2. In the app, enter the private IPv4 address or the full HTTPS address displayed by Studio. The app uses port 8643. Choose a nickname and tap **Connect**. Grant local network access if prompted.
3. Compare all 32 pairs of the SHA-256 fingerprint with **Verify certificate** on the computer before accepting. A change blocks reconnection. Check the computer's identity before removing a saved entry and verifying a replacement.
4. Use **Pair a phone** on the desktop. Enter its one-time eight-digit code on the phone, compare the confirmation numbers and approve the matching device on the computer.
5. Select the saved computer next time. If your session expires, pair again. A saved address by itself does not grant access.
6. Use the reference picker to add supported files from Photos or Files. For unsupported HEIC or MOV media, select compatible JPEG or H.264 MP4 files from Files. **Download** and **Phone copy** present the Files picker. The operating system may suspend downloads when you leave the app.

**Forget this computer** inside the connected workspace revokes that login on the computer and removes its local profile. The trash icon on the native computer list removes the local connection only. On the desktop, remove any unneeded phone using **Trusted devices**. Removing an entry leaves existing downloads in place.

The app covers its workspace when inactive. It only contacts the selected private address and verifies its saved certificate before loading the workspace. It provides no background push service. Keep the app active to monitor jobs.

## Verification

The project and source were checked on Windows using Swift syntax parsing, OpenStep project validation, plist parsing and icon inspection. Xcode compilation, Apple signing, physical pairing, file pickers, task-switcher behavior and downloads require testing on Apple hardware.
