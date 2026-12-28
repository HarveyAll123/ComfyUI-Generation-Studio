# Phone remote

Use a recent Android or iPhone browser, the [Android app](../mobile/android/README.md), or the [iOS app project](../mobile/ios/README.md). In the apps, enter the address from Studio and match the certificate fingerprint first. Browser installation options depend on HTTPS trust and operating system support. The computer runs Studio, ComfyUI and the models. The phone can request image, video and audio jobs, send references, follow progress, cancel its own jobs and save its own results. Leave Studio open on the computer. Losing the phone connection does not cancel a submitted job.

## Choose your connection

Open **Phone → How to connect** on the computer. In the Android or iOS app use **How to connect** on the computer list, or open **Device settings → How to connect** when already connected. Switching guide tabs only changes the instructions.

| Connection | Computer | Phone |
| --- | --- | --- |
| Same Wi-Fi / router | Connect by Ethernet or Wi-Fi. Select the local adapter under **Private network**. | Join the same trusted router. Guest Wi-Fi may isolate devices. |
| Different networks | Open Tailscale and choose the computer’s Tailscale IPv4 address in Studio. | Sign in to the same private Tailscale network. Leave it connected on cellular or other Wi-Fi. |

### Where to get Tailscale

Choose **Different networks** in the guide to open the official download for your device. Get [Tailscale for Windows, macOS or Linux](https://tailscale.com/download) on the computer and [Google Play for Android](https://play.google.com/store/apps/details?id=com.tailscale.ipn) or the [App Store for iPhone and iPad](https://apps.apple.com/app/tailscale/id1470499037) on the phone. Sign in with the same account on both devices. Allow the VPN connection, then check whether the computer appears online in the phone’s Tailscale device list.

To use the same saved computer at home and away, pair using its Tailscale address from the start. After switching addresses, check the certificate and pair the new address. Keep the computer awake and leave Studio running.

## Pair once

1. In desktop Studio, open **Phone**. On a trusted home network, choose the computer’s Wi-Fi or Ethernet IPv4 address. If you plan to use the phone away from home, use a private VPN address from the beginning, as described below.
2. Select **Enable remote**. Studio listens for HTTPS on that specific address and TCP port 8643. Keep ComfyUI on loopback. Do not expose either port publicly.
3. Open **Studio Remote** on the phone, tap **Add a computer** if needed, enter the displayed HTTPS address and select **Connect**. In a browser, use the displayed HTTPS address.
4. The computer generates a local, self-signed certificate. Compare the SHA-256 fingerprint under **Verify certificate** on the desktop with the certificate details on your phone before trusting it. Stop if it differs, or if your browser cannot verify the identity. Some mobile browsers or managed devices may block self-signed certificates. Do not disable browser security or install a certificate from an unverified source.
5. On the computer, select **Pair a phone**. On your phone enter the eight-digit code within two minutes. Enter a nickname and select **Request access**. Compare the six digits on both screens. Approve the matching request on the computer within two minutes. Decline any unexpected request.
6. Tap the saved computer next time. In a browser, bookmark the address without the pairing code. Enable **Reconnect when Studio opens** on the computer if you want automatic startup. For manual startup select **Enable remote** again on the same address.

Each trusted browser profile uses a secure, HTTP-only cookie valid for 90 days. A different IP address, a private window, deleting site data, or using another browser may require pairing again. A home router’s DHCP reservation can keep the address stable. The desktop retains the local certificate per address for one year. Verify a replacement after expiry.

## Share your workspace with one phone

New phones start with **Basic access**. They can use **Create** and **My jobs**. In Studio on your computer, go to **Phone → Trusted devices** and choose **Enable workspace** beside the intended phone. Only approve a phone you trust with your saved work and generation queue. Reopen the saved computer in Studio Remote to pick up a new interface. No new pairing is needed while the current one is valid.

| Tab | What becomes available |
| --- | --- |
| Chat | Open Main or Hidden, create conversations, rename, hide, restore or delete a chat, select the desktop language model, attach references and insert @ tags. Ask for a draft to plan first. When several video models fit your request for both speed and quality, compare them on the phone and tap **Generate** beside one. **Cancel** keeps your prompt and attachments. Other generation requests can start a job immediately on your computer. |
| Director | Create or edit projects and shots, add references, review plans, run shots, build a preview and export MP4 on the computer. Changes affect the desktop project. |
| Library | Search and sort supported media in the Studio output folder, filter by **All**, **Videos**, **Images** or **Audio**, and download originals. When a prompt is available, use **Prompt → Copy prompt** or **Use as draft**. Reattach any required files. The draft waits for **Generate**. |
| Jobs | See the computer's active queue. **My jobs** retains the controls for this phone's own Create requests. |

Workspace access includes managing hidden conversations and deleting chats on the PC. This also applies to previously approved workspace devices. Hidden is a separate folder, not a password lock. Unsent desktop editor drafts stay on the computer. Use the desktop to install models, edit timeline guides or import project files. Switching off workspace access removes the extra tabs and stops new workspace requests. Existing jobs can finish. Media already downloaded to the phone stays there. **Privacy on** covers previews locally. An authorized user can still read prompts and download the originals.

## Chat on your phone

Open the top-left menu to search your chats. Tap **⋯** beside **Chats** and choose **Hidden conversations** to open the separate folder. Use **⋯** next to a conversation to rename it, reset a manual title, hide, restore or delete it. Confirming deletion removes the conversation on the PC, including its saved attachment copies. Generated outputs stay in the Library. Tap the chat title to choose a model. The shield controls privacy. The pencil opens a new chat. Starter suggestions fill the message box and wait for you to tap **Send**.

Swipe through messages while the composer stays in reach. When you scroll up, a down arrow takes you back to the latest reply. Swipe across attachments to see more files. Tap **+** to attach media and **@** to insert a reference. Sending a Chat message automatically requests [local attachment analysis](assistant.md#local-media-analysis) on the computer. This applies even with Privacy on. Images and video frames require a vision-capable model. Audio support depends on the installed local tools.

Tap **Send to Chat** on a Library file and choose **New chat** or search for an existing conversation. Use the eye icon to browse Hidden separately. Check the attachment and write a message before sending. A PC Library attachment can be up to 96 MiB. The phone sends a file reference to the computer, so it can use the original without uploading it again. If the file changes or you reconnect, refresh Library and reattach it.

In **Create**, use **Auto** for prompt-based framing, resolution and duration where supported. Try “16:9, minimum resolution, 8 seconds” even with a portrait reference. For audio, request a duration in seconds or minutes. Check the model limits or choose manual settings when a specific preset matters.

Tap **Draft** in the Chat header to review the current message or latest prompt. Tap **Draft** on a specific prompt to review that reply. Edit or copy the text, choose a model and input, and tap **Open in Create**. This leaves generation up to you. Files from the latest phone submission can travel with the draft. For older files, attach the originals in Create when prompted. Multi-part requests run through Chat or Director.

To start a job directly, say “Generate a video of the sunrise” or “Make an image of a forest”. You can also send “generate” or “make it” right after a complete media draft. The PC handles language processing, releases the language model, then runs the selected media workflow. A finished draft can go straight to the queue. Chat shows progress while you wait. Ask for a prompt or say “draft only” to review first.

Beside **Copy**, tap **Edit** on your message or **Regenerate reply** on the answer. Both reuse the original attachments. **Send edit** can start an image, video or audio job when the edited message requests one. **Regenerate reply** rewrites the text only. After you confirm, **Generating reply…** immediately replaces the old reply and all later messages. A successful reply removes those messages from the conversation and the AI’s context. If the reply fails or stops early, they return. Library files stay in place. **Don’t show again** skips the warning on this device.

Recent conversations move to the top of their current list on both devices. Hidden chats stay in the hidden list. To start a render from a finished proposal, send “Generate the image. Skip the draft.” See [Chat controls](assistant.md#creative-assistant).

## Attach from your phone or PC

In Chat, Create and Director shot prompts, green tags match references. Red, underlined tags need a file or a correction. Press and hold a tag, hover with a pointer, or move the text cursor onto it to check the file. **Privacy on** shows only its filename. In **Frames**, the first and last attachments use `@Image-1` and `@Image-2`.

In Chat, tap **+**. In Create or Director, choose a compatible reference workflow and tap **Add references**. **Photos** opens your phone's media picker, which may ask for a source on some systems. Camera, recording, WAV and Files options follow the selected workflow. **Files** browses your phone.

**PC Library** lists supported media directly in `output/H3_Studio`. Studio does not offer a PC file browser. The phone selects an item by ID. When you send, generate or save the shot, the PC validates that file and copies a compatible reference to `input/H3_Studio`. The 24 MiB and format limits below apply. Download-only files can still be saved to the phone. Under Privacy, tap **Show previews** to reveal images.

## Alerts

Tap the phone icon in the header or choose **Chat → menu → Device settings**, then switch on **Notifications**. Allow notifications when prompted. The apps use different sounds for completion, failure and Chat replies. Alerts omit prompts, titles, filenames and previews. Android checks for events while the connection is open, even when minimized, until the system suspends or closes the process. On iOS or a browser, suspended pages may receive updates only after reopening. Browser sound depends on the browser and OS. There is no external push service.

## Away from home

Install a private mesh VPN such as [Tailscale](https://tailscale.com/download) on both devices. Join both to your own private network and restrict connections to your trusted devices. Select the computer’s VPN adapter and its 100.64.0.0/10 IPv4 address in Studio. Keep both VPN clients connected, including at home. This uses one bookmarked address across Wi-Fi and cellular.

Studio does not provision the VPN, open a router port or change firewall rules. If the address is unavailable, check the selected adapter and private network policy. Public addresses and wildcard listeners are rejected. Only select an adapter you recognize. A private IP range alone does not establish trust.

## Create and save

- Choose an available model and input mode. The desktop validates requests and submits them to its regular queue. **Auto** lets Studio choose the aspect ratio. Video duration and generated sound depend on the selected model. **Generation settings** includes a seed and supported resolution, quality or audio format options. Text-to-audio appears when the desktop Audio workspace finds a compatible installation.
- Text needs no files. Image editing uses the first picture as source. Frames uses the first image as the opening frame, with an optional ending image if supported. Omni requires a visual reference and supports up to nine pictures, three videos and three audio clips within twelve files. Tap a tag to insert it in the prompt.
- Each file can be up to 24 MiB. Stills can be JPEG, PNG or WebP up to 16 megapixels. Use H.264 MP4 up to 1080p and 480 frames, or mono/stereo PCM WAV when supported. Clips must be 2–15 seconds, with up to 15 seconds combined per media type. Video references supply visuals. Attach separate WAV audio to guide sound.
- **My jobs** holds the latest 40 Create requests from this phone, up to three outstanding at once. Check it before resubmitting after a disconnection. A job can become unavailable if the desktop queue no longer has its record. Look for Chat and Director outputs in the Library with workspace access.
- **Privacy on** covers files and results. Choose **Show** or **Show previews** to reveal them temporarily. Leaving the app or switching tabs covers them again. **Privacy off** displays previews automatically while browsing. Videos remain paused. **Hide all** in Jobs covers the current results. Desktop Privacy is separate.
- In Android build 11, Privacy on blocks screenshots of the connected workspace and its dialogs. Privacy off permits screenshots in the foreground. Pairing and loading screens stay protected. In iOS build 11, Privacy on covers the workspace during detected recording or mirroring. iOS and browser screenshots can capture visible content, including prompts and names. Privacy does not protect downloaded copies.
- **Download** saves the original with any embedded metadata. **Phone copy** requests a JPEG up to 1440 pixels on the longest edge or an H.264 MP4 up to 960 pixels, with existing AAC audio copied. This is a lossy CPU export and may not reduce the size of an already small file. It is offered when Studio is idle. If the source codec or browser is unsupported, download the original.

In Android build 8 and later, **Download** offers Gallery for pictures and video, Music for audio, or Files for a location you choose. On iPhone or iPad, choose Photos for supported visual media or Files for any download. The privacy cover does not apply to saved copies. Check your chosen destination's cloud backup settings.

## Disconnect and manage trust

**Turn off** stops remote access and automatic startup while retaining trusted browsers. **Remove** on the computer revokes one phone. **Forget this computer** on the connected phone revokes that browser and clears its cookie. If a phone goes missing, remove it from the computer and the private VPN. Up to eight browsers can be trusted. Already queued jobs may finish, and removing access does not erase previously downloaded files.

References upload when you generate, send a Chat message or save a Director shot with new files. They remain in ComfyUI’s `input/H3_Studio` folder, including any files uploaded before an error. There is a limit of 64 uploads per phone while the remote remains enabled. Outputs remain in `output/H3_Studio`. The computer stores certificate keys, token digests, nicknames and recent job identifiers in a per-installation `.generation-studio-remote-*` folder in your home directory. Keep this folder private and out of version control.

## Requirements and checks

Use the Python environment running ComfyUI. Remote connections need aiohttp, psutil and cryptography 42 or newer. QR codes use qrcode or OpenCV’s QR encoder if available. The manual code works without either. Reference and export features use Pillow and PyAV. Compact video export requires a build with libx264 and, for AAC, PyAV’s stream-template API.

Run `python -B tests/test_remote.py` for local protocol and storage tests. With playwright-core and Chromium available, run `node tests/remote-offline.cjs` and `node tests/phone-workspace-offline.cjs`. Set `STUDIO_PYTHON` to the ComfyUI Python executable if it differs from the default. These tests use simulated phone requests and do not submit generation jobs. Test pairing, certificate handling, networking, notifications, media exports and model integration separately on target hardware.

