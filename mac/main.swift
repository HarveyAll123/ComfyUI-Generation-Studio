import Foundation
import AppKit
import ImageIO
import WebKit

private let studioPath = "/extensions/local_generation_studio/index.html"
private let modelsGuide = "https://docs.comfy.org/installation/system_requirements"
private let downloadPage = "https://www.comfy.org/download"
private let buildsGuide = "https://docs.comfy.org/installation/desktop/usage/instance-management"
private let extensionName = "local_generation_studio"

@MainActor
private final class ReadyButton: NSButton {
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
}

final class DirectRequests: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask,
                    willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest,
                    completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}

@MainActor
final class Studio: NSObject, NSApplicationDelegate, NSWindowDelegate, WKNavigationDelegate, WKUIDelegate,
                    WKScriptMessageHandler, WKDownloadDelegate {
    let fm = FileManager.default
    let prefs = UserDefaults.standard
    let workspace = NSWorkspace.shared
    private let session = URLSession(configuration: .ephemeral, delegate: DirectRequests(), delegateQueue: nil)
    private var window: NSWindow!
    private var view: WKWebView!
    private var cover: NSView!
    private var titleLabel: NSTextField!
    private var detail: NSTextField!
    private var spinner: NSProgressIndicator!
    private var buttons: NSStackView!
    private var selectedPort: Int?
    private var openingLibrary = false
    private var readyPanel: NSPanel?
    private var readyTimer: Timer?
    private var watchTimer: Timer?
    private var readyToken: String?
    private var pendingNotice: String?
    private var attempt = 0
    private var launched = false
    private var offeredHelp = false
    private var inSetup = false
    private var serverPresent = false
    private var lastFailure = ""
    private var payload: URL { Bundle.main.resourceURL!.appendingPathComponent(extensionName) }
    private func sameFiles(_ folder: URL) -> Bool {
        guard let paths = fm.enumerator(atPath: payload.path) else { return false }
        for case let item as String in paths {
            let original = payload.appendingPathComponent(item)
            if !has(original) && !fm.contentsEqual(atPath: original.path, andPath: folder.appendingPathComponent(item).path) { return false }
        }
        return true
    }
    private var root: URL? {
        guard let path = prefs.string(forKey: "comfyRoot"), !path.isEmpty else { return nil }
        return URL(fileURLWithPath: path, isDirectory: true)
    }
    private func label(_ size: CGFloat, bold: Bool = false) -> NSTextField {
        let field = NSTextField(wrappingLabelWithString: "")
        field.font = NSFont.systemFont(ofSize: size, weight: bold ? .semibold : .regular)
        field.textColor = bold ? .white : .secondaryLabelColor
        field.alignment = .center
        field.maximumNumberOfLines = 0
        field.preferredMaxLayoutWidth = 560
        return field
    }
    private func button(_ text: String, action: Selector) -> NSButton {
        let b = NSButton(title: text, target: self, action: action)
        b.bezelStyle = .rounded
        return b
    }
    private func setupMenu() {
        let menu = NSMenu()
        let appMenu = NSMenu()
        let appItem = NSMenuItem()
        menu.addItem(appItem)
        appItem.submenu = appMenu
        func add(_ name: String, _ action: Selector, _ key: String = "") {
            appMenu.addItem(withTitle: name, action: action, keyEquivalent: key).target = self
        }
        add("Reconnect to ComfyUI", #selector(retry))
        add("Choose ComfyUI Folder…", #selector(chooseRoot))
        add("Open Comfy Desktop", #selector(openComfy))
        add("Show Models", #selector(showModels))
        add("ComfyUI Setup Guide", #selector(help))
        appMenu.addItem(.separator())
        appMenu.addItem(withTitle: "Quit Generation Studio", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        let edit = NSMenu(title: "Edit")
        let editItem = NSMenuItem()
        menu.addItem(editItem)
        editItem.submenu = edit
        for (name, action, key) in [("Undo", "undo:", "z"), ("Redo", "redo:", "Z"), ("Cut", "cut:", "x"),
                                    ("Copy", "copy:", "c"), ("Paste", "paste:", "v"), ("Select All", "selectAll:", "a")] {
            edit.addItem(withTitle: name, action: Selector(action), keyEquivalent: key)
        }
        let windowMenu = NSMenu(title: "Window")
        let windowItem = NSMenuItem()
        menu.addItem(windowItem)
        windowItem.submenu = windowMenu
        windowMenu.addItem(withTitle: "Minimize", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
        windowMenu.addItem(withTitle: "Close", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
        NSApp.mainMenu = menu
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        setupMenu()
        let frame = NSScreen.main?.visibleFrame ?? NSRect(x: 0, y: 0, width: 1280, height: 800)
        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: min(1460, frame.width * 0.94),
                                                height: min(940, frame.height * 0.9)),
                          styleMask: [.titled, .closable, .miniaturizable, .resizable],
                          backing: .buffered, defer: false)
        window.title = "Generation Studio"
        window.delegate = self
        window.collectionBehavior.insert(.fullScreenPrimary)
        window.appearance = NSAppearance(named: .darkAqua)
        window.titlebarAppearsTransparent = true
        window.titlebarSeparatorStyle = .none
        window.backgroundColor = NSColor(calibratedWhite: 0.075, alpha: 1)
        window.isReleasedWhenClosed = false
        window.minSize = NSSize(width: 850, height: 590)
        window.center()
        window.setFrameAutosaveName("GenerationStudioMain")
        let config = WKWebViewConfiguration()
        // Permit short local alert clips after background jobs finish.
        config.mediaTypesRequiringUserActionForPlayback = .video
        config.userContentController.add(self, name: "studio")
        let host = window.contentView!
        view = WKWebView(frame: host.bounds, configuration: config)
        view.uiDelegate = self
        view.navigationDelegate = self
        view.autoresizingMask = [.width, .height]
        view.isHidden = true
        host.addSubview(view)
        cover = NSView(frame: host.bounds)
        cover.autoresizingMask = [.width, .height]
        host.addSubview(cover)
        let icon = NSImageView()
        icon.image = NSApp.applicationIconImage
        icon.imageScaling = .scaleProportionallyUpOrDown
        icon.widthAnchor.constraint(equalToConstant: 80).isActive = true
        icon.heightAnchor.constraint(equalToConstant: 80).isActive = true
        titleLabel = label(25, bold: true)
        detail = label(15)
        spinner = NSProgressIndicator()
        spinner.style = .spinning
        spinner.controlSize = .small
        spinner.isDisplayedWhenStopped = false
        buttons = NSStackView()
        buttons.orientation = .horizontal
        buttons.spacing = 10
        let stack = NSStackView(views: [icon, titleLabel, detail, spinner, buttons])
        stack.orientation = .vertical
        stack.alignment = .centerX
        stack.spacing = 17
        stack.translatesAutoresizingMaskIntoConstraints = false
        cover.addSubview(stack)
        NSLayoutConstraint.activate([
            stack.centerXAnchor.constraint(equalTo: cover.centerXAnchor),
            stack.centerYAnchor.constraint(equalTo: cover.centerYAnchor),
            detail.widthAnchor.constraint(equalToConstant: 560)
        ])
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
        retry()
    }
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }
    func applicationWillTerminate(_ notification: Notification) {
        watchReady(false)
        clearReady()
    }

    private func show(_ title: String, _ text: String, waiting: Bool = false, _ actions: [(String, Selector)] = []) {
        watchReady(false)
        clearReady()
        cover.isHidden = false
        view.isHidden = true
        titleLabel.stringValue = title
        detail.stringValue = text
        for b in buttons.arrangedSubviews { buttons.removeArrangedSubview(b); b.removeFromSuperview() }
        for (name, action) in actions { buttons.addArrangedSubview(button(name, action: action)) }
        if waiting { spinner.startAnimation(nil) } else { spinner.stopAnimation(nil) }
    }
    @discardableResult private func alert(_ title: String, _ text: String, _ choices: [String] = ["OK"]) -> Int {
        let panel = NSAlert()
        panel.messageText = title
        panel.informativeText = text
        for choice in choices { panel.addButton(withTitle: choice) }
        return panel.runModal().rawValue - NSApplication.ModalResponse.alertFirstButtonReturn.rawValue
    }
    private func has(_ parent: URL) -> Bool {
        var isDirectory: ObjCBool = false
        return fm.fileExists(atPath: parent.path, isDirectory: &isDirectory) && isDirectory.boolValue
    }
    private func activeDesktop() -> NSRunningApplication? {
        workspace.runningApplications.first { app in
            ["Comfy Desktop.app", "ComfyUI.app", "ComfyUI Desktop.app"].contains(app.bundleURL?.lastPathComponent ?? "")
        }
    }
    private func desktopURL() -> URL? {
        if let running = activeDesktop()?.bundleURL { return running }
        let locations = ["/Applications", fm.homeDirectoryForCurrentUser.path + "/Applications"]
        let candidates = locations.flatMap { path in
            ["Comfy Desktop.app", "ComfyUI.app", "ComfyUI Desktop.app", "ComfyUI/Comfy Desktop.app"].map {
                URL(fileURLWithPath: path, isDirectory: true).appendingPathComponent($0)
            }
        }
        return candidates.first(where: { has($0) && Bundle(url: $0)?.executableURL != nil })
    }
    private func startDesktop(_ activate: Bool) {
        if let process = activeDesktop() {
            if activate { process.activate(options: [.activateIgnoringOtherApps]) }
            return
        }
        guard let url = desktopURL() else {
            showMissingDesktop()
            return
        }
        let config = NSWorkspace.OpenConfiguration()
        config.activates = activate
        config.createsNewApplicationInstance = false
        Task { @MainActor in
            do { _ = try await workspace.openApplication(at: url, configuration: config) }
            catch { lastFailure = error.localizedDescription }
        }
    }
    private func showMissingDesktop() {
        let instructions = "1. Download Comfy Desktop from the official site and move it to Applications.\n2. Open Comfy Desktop and install an Apple silicon build. Turn on Auto start in Builds.\n3. Once the build is ready, choose Check Again."
        show("Set up Comfy Desktop", instructions, waiting: false, [
             ("Download Comfy", #selector(downloadComfy)), ("Setup guide", #selector(help)), ("Check Again", #selector(retry))])
        if !offeredHelp {
            offeredHelp = true
            if alert("Comfy Desktop was not found", instructions, ["Download Comfy", "Go Back"]) == 0 { downloadComfy() }
        }
    }
    @objc private func downloadComfy() { workspace.open(URL(string: downloadPage)!) }
    @objc private func help() { workspace.open(URL(string: buildsGuide)!) }
    @objc private func openComfy() {
        if desktopURL() == nil && !view.isHidden {
            if alert("Comfy Desktop was not found", "This session uses a separately started ComfyUI server. Install Comfy Desktop in Applications to open it from Studio.", ["Download Comfy", "Cancel"]) == 0 { downloadComfy() }
            return
        }
        startDesktop(true)
    }
    @objc private func showModels() {
        if let folder = root?.appendingPathComponent("models"), has(folder) { workspace.open(folder); return }
        if alert("Locate the model library", "Choose the ComfyUI data folder containing models and custom_nodes. Comfy Desktop may also use a shared model library. Find its location under the build's folder settings.", ["Choose folder", "Cancel"]) == 0 { chooseRoot() }
    }
    private func libraryFolder(_ port: Int) async -> URL? {
        let path: String
        if let data = await request(port, "/api/generation-studio/library-folder") {
            guard let info = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let directory = info["directory"] as? String else { return nil }
            path = directory
        } else {
            // An older running extension may still be serving the previous API.
            var base = root?.path
            var output: String?
            if let data = await request(port, "/api/system_stats"),
               let info = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
               let system = info["system"] as? [String: Any], let args = system["argv"] as? [String] {
                for (index, arg) in args.enumerated() {
                    let key = arg.prefix { $0 != "=" }
                    guard key == "--output-directory" || key == "--base-directory" else { continue }
                    let value = arg.contains("=") ? String(arg.dropFirst(key.count + 1)) :
                        (index + 1 < args.count ? args[index + 1] : "")
                    if key == "--output-directory" { output = value } else { base = value }
                }
            }
            guard let directory = output ?? base.map({ $0 + "/output" }), !directory.isEmpty else { return nil }
            path = directory + "/H3_Studio"
        }
        guard path.hasPrefix("/"), !path.hasPrefix("//"), !path.contains("\0"),
              !path.split(separator: "/").contains(".."), path.hasSuffix("/H3_Studio") else { return nil }
        return URL(fileURLWithPath: path, isDirectory: true)
    }
    private func showLibrary() async {
        guard !openingLibrary, !view.isHidden, let port = selectedPort else { return }
        openingLibrary = true
        defer { openingLibrary = false }
        let current = attempt
        let folder = await libraryFolder(port)
        let available = await Task.detached {
            guard let folder = folder else { return false }
            return [folder.deletingLastPathComponent(), folder].allSatisfy { url in
                let info = try? url.resourceValues(forKeys: [.isDirectoryKey, .isSymbolicLinkKey])
                return info?.isDirectory == true && info?.isSymbolicLink == false
            }
        }.value
        guard current == attempt, selectedPort == port, !view.isHidden,
              isLocal(view.url), view.url?.path == studioPath else { return }
        if let folder = folder, available, workspace.open(folder) { return }
        let location = folder.map { "\n\n" + $0.path } ?? ""
        alert("Library folder unavailable", "Studio saves the first image or video in H3_Studio inside your ComfyUI output folder. If you already have creations, check the active build’s output location." + location)
    }
    @objc private func chooseRoot() {
        if inSetup { return }
        inSetup = true
        defer { inSetup = false }
        let picker = NSOpenPanel()
        picker.title = "Select your ComfyUI folder"
        picker.message = "Choose the build or data folder containing custom_nodes. You can also choose custom_nodes directly. In Comfy Desktop, use Builds → Show in Finder."
        picker.canChooseFiles = false
        picker.canChooseDirectories = true
        picker.allowsMultipleSelection = false
        picker.prompt = "Use Folder"
        let standard = fm.homeDirectoryForCurrentUser.appendingPathComponent("Documents/ComfyUI")
        if let url = root, has(url) { picker.directoryURL = url }
        else if has(standard) { picker.directoryURL = standard }
        guard picker.runModal() == .OK, let chosen = picker.url else { return }
        let base = chosen.lastPathComponent == "custom_nodes" ? chosen.deletingLastPathComponent() : chosen
        let nodes = base.appendingPathComponent("custom_nodes", isDirectory: true)
        guard has(nodes) else {
            alert("Choose the ComfyUI build folder", "The folder must already contain custom_nodes. Install and start a local ComfyUI build first. In Comfy Desktop open Builds, select the local build, then use Show in Finder.")
            return
        }
        do {
            try install(in: nodes)
            prefs.set(base.path, forKey: "comfyRoot")
            retry()
        } catch {
            alert("Studio setup could not finish", error.localizedDescription + "\nChoose a writable ComfyUI data folder and try again.")
        }
    }
    private func install(in nodes: URL) throws {
        let target = nodes.appendingPathComponent(extensionName)
        guard fm.fileExists(atPath: payload.appendingPathComponent("web/index.html").path),
              fm.fileExists(atPath: payload.appendingPathComponent("__init__.py").path) else {
            throw NSError(domain: "GenerationStudio", code: 1, userInfo: [NSLocalizedDescriptionKey: "The extension package is missing. Run the installer again with the full archive."])
        }
        var backup: URL?
        if fm.fileExists(atPath: target.path) {
            if sameFiles(target) { return }
            guard alert("Update the Studio extension?", "Your existing Studio extension will be moved to a backup in Library/Application Support/Generation Studio/Backups. Workflows and models stay in their folders.", ["Back Up and Update", "Cancel"]) == 0 else {
                throw NSError(domain: "GenerationStudio", code: 2, userInfo: [NSLocalizedDescriptionKey: "Extension update cancelled."])
            }
            let folder = fm.homeDirectoryForCurrentUser.appendingPathComponent("Library/Application Support/Generation Studio/Backups")
            try fm.createDirectory(at: folder, withIntermediateDirectories: true)
            backup = folder.appendingPathComponent(extensionName + "-" + UUID().uuidString)
        }
        let staging = nodes.appendingPathComponent(".studio-\(UUID().uuidString).disabled")
        try fm.copyItem(at: payload, to: staging)
        defer { if fm.fileExists(atPath: staging.path) { try? fm.removeItem(at: staging) } }
        if let backup = backup { try fm.moveItem(at: target, to: backup) }
        do { try fm.moveItem(at: staging, to: target) }
        catch {
            if let backup = backup, !fm.fileExists(atPath: target.path) {
                try fm.moveItem(at: backup, to: target)
            }
            throw error
        }
        alert("Studio is installed", "If the ComfyUI build is already running, save any unsaved work. When its queue is clear, restart that build in Comfy Desktop to load Studio. Generation Studio checks the connection automatically.")
    }
    private func request(_ port: Int, _ path: String) async -> Data? {
        guard let url = URL(string: "http://127.0.0.1:\(port)" + path) else { return nil }
        var req = URLRequest(url: url)
        req.cachePolicy = .reloadIgnoringLocalCacheData
        req.timeoutInterval = 2.5
        guard let (bytes, response) = try? await session.data(for: req),
              let http = response as? HTTPURLResponse, http.statusCode == 200, bytes.count <= 8_000_000 else { return nil }
        return bytes
    }
    private func serverReady(_ port: Int) async -> Bool {
        guard let data = await request(port, "/api/system_stats"),
              let summary = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let system = summary["system"] as? [String: Any],
              system["comfyui_version"] != nil, summary["devices"] is [Any] else { return false }
        return true
    }
    private func extensionReady(_ port: Int) async -> Bool {
        guard let data = await request(port, studioPath),
              let page = String(data: data, encoding: .utf8),
              page.contains("studio.mjs"), page.contains("id=\"generate\""),
              await request(port, "/extensions/local_generation_studio/studio.mjs") != nil else { return false }
        return true
    }
    private func coreReady(_ port: Int) async -> Bool {
        guard let data = await request(port, "/api/object_info/UNETLoader"),
              let info = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              info["UNETLoader"] != nil,
              let modelData = await request(port, "/api/models/diffusion_models"),
              (try? JSONSerialization.jsonObject(with: modelData)) is [String] else { return false }
        return true
    }
    @objc private func retry() {
        attempt += 1
        launched = false
        serverPresent = false
        lastFailure = ""
        selectedPort = nil
        show("Starting Generation Studio", "Looking for a local ComfyUI build…", waiting: true)
        let current = attempt
        Task { await self.connect(current) }
    }
    private func connect(_ current: Int) async {
        var asked = false
        let start = Date()
        while current == attempt {
            if inSetup {
                try? await Task.sleep(nanoseconds: 1_000_000_000)
                continue
            }
            serverPresent = false
            var missingCore = false
            for port in [8000, 8188] {
                guard await serverReady(port) else { continue }
                serverPresent = true
                guard await coreReady(port) else { missingCore = true; continue }
                guard await extensionReady(port) else { continue }
                guard current == attempt else { return }
                selectedPort = port
                show("Opening Studio", "Connected to ComfyUI on this Mac.", waiting: true)
                let target = URL(string: "http://127.0.0.1:\(port)" + studioPath + "?desktop=1&v=\(UUID().uuidString)")!
                view.load(URLRequest(url: target, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 20))
                return
            }
            guard current == attempt else { return }
            if serverPresent && missingCore {
                show("Check the ComfyUI installation", "Open the active local build in Comfy Desktop. Use Manage to update or repair it, check its logs for missing Python packages, then restart the build. Studio will retry.", waiting: true, [
                    ("Open Comfy", #selector(openComfy)), ("Setup guide", #selector(help)), ("Retry", #selector(retry))])
            } else if serverPresent {
                let installed = root.map { fm.fileExists(atPath: $0.appendingPathComponent("custom_nodes/\(extensionName)/web/index.html").path) } ?? false
                let instruction = installed
                    ? "Save your work. When the queue is clear, restart the local build to load Studio. If you switched builds, select its ComfyUI folder. Studio will retry."
                    : "Select the folder containing custom_nodes. In Comfy Desktop, open Builds and use Show in Finder. Studio will copy its extension into that build."
                show(installed ? "Waiting for the Studio extension" : "Connect this build to Studio", instruction, waiting: true, [
                    ("Choose Folder", #selector(chooseRoot)), ("Open Comfy", #selector(openComfy)), ("Check Again", #selector(retry))])
                if !asked && !installed {
                    asked = true
                    chooseRoot()
                }
            } else {
                guard desktopURL() != nil else { showMissingDesktop(); return }
                if !launched { launched = true; startDesktop(false) }
                let seconds = Int(Date().timeIntervalSince(start))
                let extra = lastFailure.isEmpty ? "" : "\n" + lastFailure
                show("Waiting for ComfyUI", "Open Builds in Comfy Desktop and start your local build. Enable Auto start for next time. Studio checks ports 8000 and 8188 automatically.\n\(seconds) seconds elapsed" + extra, waiting: true, [
                    ("Open Comfy", #selector(openComfy)), ("Setup guide", #selector(help)), ("Retry", #selector(retry))])
                if !asked && (seconds > 65 || !lastFailure.isEmpty) {
                    asked = true
                    if alert("ComfyUI is still starting", "Check that an Apple silicon build is installed and running. If a package is missing, use the build log and repair or update the build in Comfy Desktop. Studio will keep checking.", ["Open Comfy", "Keep Waiting"]) == 0 { openComfy() }
                }
            }
            try? await Task.sleep(nanoseconds: 2_000_000_000)
        }
    }
    private func isLocal(_ url: URL?) -> Bool {
        guard let u = url, let port = selectedPort else { return false }
        return u.scheme == "http" && u.host == "127.0.0.1" && u.port == port && u.user == nil && u.password == nil
    }
    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction) async -> WKNavigationActionPolicy {
        guard let url = navigationAction.request.url, isLocal(url) else { return .cancel }
        if navigationAction.shouldPerformDownload && url.path == "/api/view" { return .download }
        return url.path == studioPath && navigationAction.targetFrame?.isMainFrame == true ? .allow : .cancel
    }
    func webView(_ webView: WKWebView, decidePolicyFor navigationResponse: WKNavigationResponse) async -> WKNavigationResponsePolicy {
        guard let url = navigationResponse.response.url, isLocal(url) else { return .cancel }
        if url.path == "/api/view" { return .download }
        return url.path == studioPath ? .allow : .cancel
    }
    func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
        watchReady(false)
        clearReady()
    }
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard isLocal(webView.url), webView.url?.path == studioPath else { return }
        let current = attempt
        Task {
            for _ in 0..<50 {
                guard current == attempt else { return }
                let check = "Boolean(document.querySelector('#generate') && (document.documentElement.dataset.studioReady === 'true' || document.querySelector('#back')?.onclick))"
                if let value = try? await webView.evaluateJavaScript(check), value as? Bool == true {
                    guard current == attempt else { return }
                    spinner.stopAnimation(nil)
                    cover.isHidden = true
                    view.isHidden = false
                    window.makeFirstResponder(view)
                    if let notice = pendingNotice {
                        pendingNotice = nil
                        showReady(notice)
                    }
                    return
                }
                try? await Task.sleep(nanoseconds: 250_000_000)
            }
            guard current == attempt else { return }
            show("Studio could not load", "Update macOS and ComfyUI, then check that Generation Studio is installed in the active build.", waiting: false,
                 [("Choose Folder", #selector(chooseRoot)), ("Try Again", #selector(retry))])
        }
    }
    private func loadFailed(_ error: Error) {
        if (error as NSError).code == NSURLErrorCancelled { return }
        show("Studio lost its connection", error.localizedDescription, waiting: false,
             [("Open Comfy", #selector(openComfy)), ("Retry", #selector(retry))])
    }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) { loadFailed(error) }
    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) { loadFailed(error) }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { retry() }

    private func reportFullscreen() {
        guard isLocal(view.url), view.url?.path == studioPath else { return }
        let state = window.styleMask.contains(.fullScreen) ? "true" : "false"
        view.evaluateJavaScript("window.dispatchEvent(new CustomEvent('studio-fullscreen',{detail:\(state)}))",
                                completionHandler: nil)
    }
    func windowDidEnterFullScreen(_ notification: Notification) { reportFullscreen() }
    func windowDidExitFullScreen(_ notification: Notification) { reportFullscreen() }
    func windowDidFailToEnterFullScreen(_ window: NSWindow) { reportFullscreen() }
    func windowDidFailToExitFullScreen(_ window: NSWindow) { reportFullscreen() }

    // Losing focus while the window is still visible does not warrant a Chat alert.
    private var windowHidden: Bool {
        window.isMiniaturized || NSApp.isHidden || !window.isVisible || !window.occlusionState.contains(.visible)
    }

    private var inBackground: Bool { windowHidden || !NSApp.isActive }

    private func watchReady(_ active: Bool) {
        guard active else {
            watchTimer?.invalidate()
            watchTimer = nil
            return
        }
        guard watchTimer == nil else { return }
        // A minimized WKWebView may suspend the page's polling timers.
        let timer = Timer(timeInterval: 3, target: self, selector: #selector(backgroundTick(_:)),
                          userInfo: nil, repeats: true)
        watchTimer = timer
        RunLoop.main.add(timer, forMode: .common)
    }

    @objc private func backgroundTick(_ sender: Timer) {
        guard sender === watchTimer, inBackground, !view.isHidden,
              isLocal(view.url), view.url?.path == studioPath else { return }
        view.evaluateJavaScript("window.dispatchEvent(new Event('studio-background-tick'))", completionHandler: nil)
    }

    @objc private func clearReady() {
        pendingNotice = nil
        readyTimer?.invalidate()
        readyTimer = nil
        readyPanel?.orderOut(nil)
        readyPanel?.contentView = nil
        readyPanel = nil
        readyToken = nil
    }

    @objc private func openReady() {
        guard let token = readyToken else { return }
        clearReady()
        guard !view.isHidden, isLocal(view.url), view.url?.path == studioPath else { return }
        NSApp.unhide(nil)
        NSApp.activate(ignoringOtherApps: true)
        if window.isMiniaturized { window.deminiaturize(nil) }
        window.makeKeyAndOrderFront(nil)
        window.makeFirstResponder(view)
        view.evaluateJavaScript("window.dispatchEvent(new CustomEvent('studio-ready-click',{detail:'\(token)'}))",
                                completionHandler: nil)
    }

    private func readyThumbnail(_ payload: Substring) -> NSImage? {
        guard let data = Data(base64Encoded: String(payload)),
              data.starts(with: [0xff, 0xd8, 0xff]), data.suffix(2).elementsEqual([0xff, 0xd9]),
              let source = CGImageSourceCreateWithData(data as CFData, nil) else { return nil }
        let options: [CFString: Any] = [kCGImageSourceCreateThumbnailFromImageAlways: true,
                                        kCGImageSourceThumbnailMaxPixelSize: 96]
        guard let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) else { return nil }
        return NSImage(cgImage: image, size: NSSize(width: 48, height: 48))
    }

    private func showReady(_ command: String) {
        guard command.utf8.count <= 180068 else { return }
        let fields = command.split(separator: ":", maxSplits: 4, omittingEmptySubsequences: false)
        guard fields.count == 5, (1...48).contains(fields[2].utf8.count),
              fields[2].utf8.allSatisfy({ byte in
                  (65...90).contains(byte) || (97...122).contains(byte) ||
                  (48...57).contains(byte) || byte == 45
              }),
              fields[4].utf8.count <= 180000 else { return }
        let text: String
        let action: String?
        switch fields[3] {
        case "image": text = "Image ready"; action = nil
        case "video": text = "Video ready"; action = nil
        case "audio": text = "Audio ready"; action = nil
        case "failed": text = "Generation failed"; action = "Open queue"
        case "chatfailed": text = "Chat failed"; action = "Open Chat"
        case "chat": text = "Chat reply ready"; action = "Open Chat"
        default: return
        }
        guard action == nil || fields[4].isEmpty else { return }
        guard fields[3] != "chat" || windowHidden else { return }
        // Restored jobs may complete before the desktop window finishes loading.
        if view.isHidden { pendingNotice = command; return }
        guard let screen = window.screen ?? NSScreen.main else { return }
        let image = fields[4].isEmpty ? nil : readyThumbnail(fields[4])
        guard fields[4].isEmpty || image != nil else { return }
        clearReady()
        let width: CGFloat = action == nil ? (image == nil ? 228 : 276) : 264
        let area = screen.visibleFrame
        let frame = NSRect(x: area.maxX - width - 20, y: area.minY + 20, width: width, height: 76)
        let popup = NSPanel(contentRect: frame, styleMask: [.borderless, .nonactivatingPanel],
                            backing: .buffered, defer: false)
        popup.isReleasedWhenClosed = false
        popup.isRestorable = false
        popup.isOpaque = false
        popup.backgroundColor = .clear
        popup.hasShadow = true
        popup.hidesOnDeactivate = false
        popup.canHide = false
        popup.level = .floating
        popup.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .transient, .ignoresCycle]
        popup.isExcludedFromWindowsMenu = true
        guard let host = popup.contentView else { return }
        host.wantsLayer = true
        host.layer?.cornerRadius = 14
        host.layer?.backgroundColor = NSColor(calibratedWhite: 0.115, alpha: 1).cgColor

        if let image = image {
            let preview = NSImageView(frame: NSRect(x: 14, y: 14, width: 48, height: 48))
            preview.image = image
            preview.wantsLayer = true
            preview.layer?.cornerRadius = 7
            preview.layer?.masksToBounds = true
            host.addSubview(preview)
        }
        let accent = NSColor(calibratedRed: 0.8, green: 0.97, blue: 0.45, alpha: 1)
        let left: CGFloat = image == nil ? 20 : 68
        if fields[3] == "chat" {
            let message = NSImageView(frame: NSRect(x: left, y: 26, width: 23, height: 24))
            message.image = NSImage(systemSymbolName: "message.fill", accessibilityDescription: nil)
            message.contentTintColor = accent
            host.addSubview(message)
        } else {
            let failed = fields[3] == "failed" || fields[3] == "chatfailed"
            let check = NSTextField(labelWithString: failed ? "✕" : "✓")
            check.font = .systemFont(ofSize: 20, weight: .bold)
            check.textColor = failed ? NSColor.systemRed : accent
            check.frame = NSRect(x: left, y: 25, width: 26, height: 26)
            host.addSubview(check)
        }
        let title = NSTextField(labelWithString: text)
        title.font = .systemFont(ofSize: 15, weight: .semibold)
        title.textColor = .white
        title.frame = NSRect(x: left + 30, y: action == nil ? 27 : 36, width: width - left - 78, height: 21)
        host.addSubview(title)
        if let action = action {
            let subtitle = NSTextField(labelWithString: action)
            subtitle.font = .systemFont(ofSize: 12)
            subtitle.textColor = .lightGray
            subtitle.frame = NSRect(x: left + 30, y: 17, width: width - left - 78, height: 18)
            host.addSubview(subtitle)
        }
        let open = ReadyButton(frame: NSRect(x: 0, y: 0, width: width - 44, height: 76))
        open.isBordered = false
        open.title = ""
        open.setAccessibilityLabel(text + (action.map { ". " + $0 } ?? ""))
        open.target = self
        open.action = #selector(openReady)
        host.addSubview(open)
        let dismiss = ReadyButton(frame: NSRect(x: width - 44, y: 18, width: 36, height: 40))
        dismiss.isBordered = false
        dismiss.attributedTitle = NSAttributedString(string: "×", attributes: [
            .foregroundColor: NSColor.lightGray, .font: NSFont.systemFont(ofSize: 22)])
        dismiss.toolTip = "Dismiss"
        dismiss.target = self
        dismiss.action = #selector(clearReady)
        host.addSubview(dismiss)
        readyToken = String(fields[2])
        readyPanel = popup
        popup.orderFrontRegardless()
        if fields[3] == "chat", popup.isVisible {
            view.evaluateJavaScript("window.dispatchEvent(new CustomEvent('studio-chat-alert',{detail:'\(fields[2])'}))",
                                    completionHandler: nil)
        }
        let timer = Timer(timeInterval: inBackground ? 15 : 7, target: self, selector: #selector(readyExpired(_:)),
                          userInfo: nil, repeats: false)
        readyTimer = timer
        RunLoop.main.add(timer, forMode: .common)
    }

    @objc private func readyExpired(_ sender: Timer) {
        if readyTimer === sender { clearReady() }
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.name == "studio", message.frameInfo.isMainFrame,
              isLocal(message.frameInfo.request.url), message.frameInfo.request.url?.path == studioPath,
              let command = message.body as? String else { return }
        switch command {
        case "studio:fullscreen-state": reportFullscreen()
        case "studio:fullscreen":
            if !view.isHidden { window.toggleFullScreen(nil) }
        case "studio:ready-support":
            view.evaluateJavaScript("window.dispatchEvent(new Event('studio-ready-extended'));" +
                                    "window.dispatchEvent(new Event('studio-ready-supported'))", completionHandler: nil)
        case "studio:library-support":
            view.evaluateJavaScript("window.dispatchEvent(new Event('studio-library-supported'))", completionHandler: nil)
        case "studio:watch-ready": watchReady(true)
        case "studio:unwatch-ready": watchReady(false)
        case "studio:clear-ready": clearReady()
        case let value where value.hasPrefix("studio:ready:"): showReady(value)
        case "studio:open-comfy": openComfy()
        case "studio:models": showModels()
        case "studio:open-library": Task { await self.showLibrary() }
        case "studio:guide": workspace.open(URL(string: modelsGuide)!)
        case "studio:tailscale-download": workspace.open(URL(string: "https://tailscale.com/download")!)
        case "studio:tailscale-android": workspace.open(URL(string: "https://play.google.com/store/apps/details?id=com.tailscale.ipn")!)
        case "studio:tailscale-ios": workspace.open(URL(string: "https://apps.apple.com/app/tailscale/id1470499037")!)
        default: break
        }
    }
    func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters,
                 initiatedByFrame frame: WKFrameInfo) async -> [URL]? {
        guard isLocal(frame.request.url), frame.isMainFrame else { return nil }
        let open = NSOpenPanel()
        open.allowsMultipleSelection = parameters.allowsMultipleSelection
        open.canChooseDirectories = false
        open.canChooseFiles = true
        let response = await open.beginSheetModal(for: window)
        return response == .OK ? open.urls : nil
    }
    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
        download.delegate = self
    }
    func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) {
        download.delegate = self
    }
    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse,
                  suggestedFilename: String) async -> URL? {
        guard isLocal(response.url), response.url?.path == "/api/view" else { return nil }
        let save = NSSavePanel()
        save.nameFieldStringValue = (suggestedFilename as NSString).lastPathComponent
        let answer = await save.beginSheetModal(for: window)
        guard answer == .OK, let url = save.url else { return nil }
        if FileManager.default.fileExists(atPath: url.path) {
            alert("Choose a fresh file name", "The existing file was left unchanged. Download again and choose an unused file name.")
            return nil
        }
        return url
    }
    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
        if (error as NSError).code != NSURLErrorCancelled { alert("Download failed", error.localizedDescription) }
    }
}

@main
struct Launch {
    @MainActor static func main() {
        let app = NSApplication.shared
        let delegate = Studio()
        app.setActivationPolicy(.regular)
        app.delegate = delegate
        withExtendedLifetime(delegate) { app.run() }
    }
}
