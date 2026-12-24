# Phone remote

Use a recent Android or iPhone browser, the [Android app](../mobile/android/README.md), or the [iOS app project](../mobile/ios/README.md). In the apps, enter the address from Studio and match the certificate fingerprint first. Browser installation options depend on HTTPS trust and operating system support. The computer runs Studio, ComfyUI and the models. The phone can request image, video and audio jobs, send references, follow progress, cancel its own jobs and save its own results. Leave Studio open on the computer. Losing the phone connection does not cancel a submitted job.

## Pair once

1. In desktop Studio, open **Phone remote**. On a trusted home network, choose the computer’s Wi-Fi or Ethernet IPv4 address. If you plan to use the phone away from home, use a private VPN address from the beginning, as described below.
2. Select **Enable remote**. Studio listens for HTTPS on that specific address and TCP port 8643. Keep ComfyUI on loopback. Do not expose either port publicly.
3. Select **Pair a phone**. Scan the QR code or open the displayed HTTPS address in the phone browser and enter the eight-digit code. The invitation expires in two minutes and works once.
4. The computer generates a local, self-signed certificate. Compare the SHA-256 fingerprint under **Verify certificate** on the desktop with the certificate details on your phone before trusting it. Stop if it differs, or if your browser cannot verify the identity. Some mobile browsers or managed devices may block self-signed certificates. Do not disable browser security or install a certificate from an unverified source.
5. Enter a nickname and select **Request access**. Compare the six digits on both screens. Approve the matching request on the computer within two minutes. Decline any unexpected request.
6. Bookmark the address without the pairing code. Enable **Reconnect when Studio opens** on the computer if you want automatic startup. For manual startup select **Enable remote** again on the same address.

Each trusted browser profile uses a secure, HTTP-only cookie valid for 90 days. A different IP address, a private window, deleting site data, or using another browser may require pairing again. A home router’s DHCP reservation can keep the address stable. The desktop retains the local certificate per address for one year. Verify a replacement after expiry.

## Share your workspace with one phone

New phones start with **Basic access**. They can use **Create** and **My jobs**. In Studio on your computer, go to **Phone → Trusted devices** and choose **Enable workspace** beside the intended phone. Only approve a phone you trust with your saved work and generation queue. Reopen the saved computer in Studio Remote to pick up a new interface. No new pairing is needed while the current one is valid.

| Tab | What becomes available |
| --- | --- |
| Chat | Open visible conversations, create, rename or hide a chat, select the desktop language model, attach references and insert @ tags. Ask for a draft to plan first. A request to generate can start a real job on your computer. |
| Director | Create or edit projects and shots, add references, review plans, run shots, build a preview and export MP4 on the computer. Changes affect the desktop project. |
| Library | Search and sort supported media in the Studio output folder, filter by type and download originals. When a prompt is available, use **Prompt → Copy prompt** or **Use as draft**. Reattach any required files. The draft waits for **Generate**. |
| Jobs | See the computer's active queue. **My jobs** retains the controls for this phone's own Create requests. |

Hidden conversations and unsent desktop editor drafts stay on the computer. Use the desktop to restore hidden chats, install models, edit timeline guides or import project files. Switching off workspace access removes the extra tabs and stops new workspace requests. Existing jobs can finish. Media already downloaded to the phone stays there. **Privacy on** covers previews locally. An authorized user can still read prompts and download the originals.

## Away from home

Install a private mesh VPN such as [Tailscale](https://tailscale.com/download) on both devices. Join both to your own private network and restrict connections to your trusted devices. Select the computer’s VPN adapter and its 100.64.0.0/10 IPv4 address in Studio. Keep both VPN clients connected, including at home. This uses one bookmarked address across Wi-Fi and cellular.

Studio does not provision the VPN, open a router port or change firewall rules. If the address is unavailable, check the selected adapter and private network policy. Public addresses and wildcard listeners are rejected. Only select an adapter you recognize. A private IP range alone does not establish trust.

## Create and save

- Choose an available model and input mode. The desktop validates requests and submits them to its regular queue. **Auto** lets Studio choose the aspect ratio. Video duration and generated sound depend on the selected model. **Generation settings** includes a seed and supported resolution, quality or audio format options. Text-to-audio appears when the desktop Audio workspace finds a compatible installation.
- Text needs no files. Image editing uses the first picture as source. Frames uses the first image as the opening frame, with an optional ending image if supported. Omni requires a visual reference and supports up to nine pictures, three videos and three audio clips within twelve files. Tap a tag to insert it in the prompt.
- Each file can be up to 24 MiB. Stills can be JPEG, PNG or WebP up to 16 megapixels. Use H.264 MP4 up to 1080p and 480 frames, or mono/stereo PCM WAV when supported. Clips must be 2–15 seconds, with up to 15 seconds combined per media type. Video references supply visuals. Attach separate WAV audio to guide sound.
- **My jobs** holds the latest 40 Create requests from this phone, up to three outstanding at once. Check it before resubmitting after a disconnection. A job can become unavailable if the desktop queue no longer has its record. Look for Chat and Director outputs in the Library with workspace access.
- The **Privacy on** switch in the header covers attached files and results by default. Use **Show previews** to see attachments. Switching tabs, disconnecting or leaving the app covers them again. **Show** reveals one on the phone and **Hide all** covers them again. Switching away covers previews. Set desktop Privacy separately if others can see the computer. Optional checkmark alerts omit prompts and thumbnails. They need browser permission, a working service worker and an active page. Self-signed certificates, browser suspension, or OS policies can prevent notifications. There is no external push service.
- **Download** saves the original with any embedded metadata. **Phone copy** requests a JPEG up to 1440 pixels on the longest edge or an H.264 MP4 up to 960 pixels, with existing AAC audio copied. This is a lossy CPU export and may not reduce the size of an already small file. It is offered when Studio is idle. If the source codec or browser is unsupported, download the original.

In the Android build 8 app, **Download** offers Gallery for pictures and video, Music for audio, or Files for a location you choose. On iPhone or iPad, choose Photos for supported visual media or Files for any download. The privacy cover does not apply to saved copies. Check your chosen destination's cloud backup settings.

## Disconnect and manage trust

**Turn off** stops remote access and automatic startup while retaining trusted browsers. **Remove** on the computer revokes one phone. **Forget this computer** on the connected phone revokes that browser and clears its cookie. If a phone goes missing, remove it from the computer and the private VPN. Up to eight browsers can be trusted. Already queued jobs may finish, and removing access does not erase previously downloaded files.

References upload when you generate, send a Chat message or save a Director shot with new files. They remain in ComfyUI’s `input/H3_Studio` folder, including any files uploaded before an error. There is a limit of 64 uploads per phone while the remote remains enabled. Outputs remain in `output/H3_Studio`. The computer stores certificate keys, token digests, nicknames and recent job identifiers in a per-installation `.generation-studio-remote-*` folder in your home directory. Keep this folder private and out of version control.

## Requirements and checks

Use the Python environment running ComfyUI. Remote connections need aiohttp, psutil and cryptography 42 or newer. QR codes use qrcode or OpenCV’s QR encoder if available. The manual code works without either. Reference and export features use Pillow and PyAV. Compact video export requires a build with libx264 and, for AAC, PyAV’s stream-template API.

Run `python -B tests/test_remote.py` for local protocol and storage tests. With playwright-core and Chromium available, run `node tests/remote-offline.cjs` and `node tests/phone-workspace-offline.cjs`. Set `STUDIO_PYTHON` to the ComfyUI Python executable if it differs from the default. These tests use simulated phone requests and do not submit generation jobs. Test pairing, certificate handling, networking, notifications, media exports and model integration separately on target hardware.

