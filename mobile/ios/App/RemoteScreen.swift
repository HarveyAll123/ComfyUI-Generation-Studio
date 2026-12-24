import CryptoKit
import Photos
import Security
import SwiftUI
import UIKit
import WebKit

// Only the Studio host's self-signed leaf can become a trust anchor. Check its
// address and lifetime before presenting a digest or comparing an existing pin.
private func leaf(_ challenge: URLAuthenticationChallenge,
                  for host: StudioHost) -> (SecTrust, String)? {
    let space = challenge.protectionSpace
    guard space.authenticationMethod == NSURLAuthenticationMethodServerTrust,
          space.host == host.address, space.port == 8643,
          let trust = space.serverTrust,
          let chain = SecTrustCopyCertificateChain(trust) as? [SecCertificate],
          let certificate = chain.first,
          SecTrustSetPolicies(trust, SecPolicyCreateSSL(true, host.address as CFString)) == errSecSuccess,
          SecTrustSetNetworkFetchAllowed(trust, false) == errSecSuccess,
          SecTrustSetAnchorCertificates(trust, [certificate] as CFArray) == errSecSuccess,
          SecTrustSetAnchorCertificatesOnly(trust, true) == errSecSuccess,
          SecTrustEvaluateWithError(trust, nil) else { return nil }
    let data = SecCertificateCopyData(certificate) as Data
    let digest = SHA256.hash(data: data).map { String(format: "%02X", $0) }.joined(separator: ":")
    return (trust, digest)
}

final class CertificateProbe: NSObject, URLSessionDelegate, @unchecked Sendable {
    private let host: StudioHost
    private let lock = NSLock()
    private var fingerprint: String?
    private init(host: StudioHost) { self.host = host }

    static func check(_ host: StudioHost) async -> String? {
        let delegate = CertificateProbe(host: host)
        let config = URLSessionConfiguration.ephemeral
        config.httpShouldSetCookies = false
        config.httpCookieStorage = nil
        config.urlCache = nil
        config.urlCredentialStorage = nil
        config.timeoutIntervalForResource = 15
        let session = URLSession(configuration: config, delegate: delegate, delegateQueue: nil)
        defer { session.invalidateAndCancel() }
        // Cancel during the handshake. No page, cookies or access code are sent.
        _ = try? await session.data(from: host.url)
        return delegate.lock.withLock { delegate.fingerprint }
    }

    func urlSession(_ session: URLSession, didReceive challenge: URLAuthenticationChallenge,
                    completionHandler: @escaping @Sendable (URLSession.AuthChallengeDisposition, URLCredential?) -> Void) {
        if let (_, digest) = leaf(challenge, for: host) {
            lock.withLock { fingerprint = digest }
        }
        completionHandler(.cancelAuthenticationChallenge, nil)
    }
}

// A completed transfer stays in the app's temporary directory for the duration
// of the destination sheet and any asynchronous PhotoKit copy.
private final class Export: Identifiable {
    let id = UUID()
    let url: URL
    let count: Int64
    let compact: Bool
    static var stagingFolder: URL {
        FileManager.default.temporaryDirectory.appendingPathComponent("StudioExports", isDirectory: true)
    }

    init(url: URL, count: Int64, compact: Bool) {
        self.url = url
        self.count = count
        self.compact = compact
    }

    var photoResource: PHAssetResourceType? {
        switch url.pathExtension.lowercased() {
        case "jpg", "jpeg", "png", "webp": return .photo
        case "mp4", "mov", "m4v": return .video
        default: return nil
        }
    }

    deinit { try? FileManager.default.removeItem(at: url) }
}

private struct SaveFile: UIViewControllerRepresentable {
    let export: Export
    @Binding var saved: Bool
    @Binding var presented: Bool

    final class Coordinator: NSObject, UIDocumentPickerDelegate {
        let parent: SaveFile
        init(_ parent: SaveFile) { self.parent = parent }
        func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
            parent.saved = !urls.isEmpty
            parent.presented = false
        }
        func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
            parent.presented = false
        }
    }

    func makeCoordinator() -> Coordinator { Coordinator(self) }

    func makeUIViewController(context: Context) -> UIDocumentPickerViewController {
        let picker = UIDocumentPickerViewController(forExporting: [export.url], asCopy: true)
        picker.delegate = context.coordinator
        return picker
    }

    func updateUIViewController(_ controller: UIDocumentPickerViewController, context: Context) {}
}

private struct ExportOptions: View {
    let export: Export
    @Environment(\.dismiss) private var dismiss
    @State private var saving = false
    @State private var showFiles = false
    @State private var savedToFiles = false
    @State private var fallback: String?

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                Label(export.compact ? "Save phone copy" : "Save original", systemImage: "arrow.down.circle")
                    .font(.title2.bold())
                Text(export.url.pathExtension.uppercased() + " · " +
                     ByteCountFormatter.string(fromByteCount: export.count, countStyle: .file))
                    .font(.subheadline.monospacedDigit()).foregroundStyle(.secondary)
                Text(export.compact ? "This is a smaller copy made by Studio." :
                     "This file keeps its original quality and embedded metadata, which may include your prompt.")
                Text("Saved media is visible outside Studio. Photos and cloud folders may sync it to other devices. Choose On My iPhone or On My iPad in Files to keep it local.")
                    .font(.subheadline).foregroundStyle(.secondary)
                if let fallback { Text(fallback).foregroundStyle(.orange) }
                if let kind = export.photoResource, fallback == nil {
                    Button {
                        saving = true
                        Task { await addToPhotos(kind) }
                    } label: {
                        HStack {
                            if saving { ProgressView().tint(.black) }
                            Label(saving ? "Saving…" : "Save to Photos", systemImage: "photo.on.rectangle")
                        }.frame(maxWidth: .infinity, minHeight: 36)
                    }.buttonStyle(.borderedProminent).foregroundStyle(.black)
                }
                Button { showFiles = true } label: {
                    Label("Save to Files", systemImage: "folder")
                        .frame(maxWidth: .infinity, minHeight: 36)
                }.buttonStyle(.bordered)
                Button("Cancel", role: .cancel) { dismiss() }.frame(maxWidth: .infinity, minHeight: 44)
            }.disabled(saving).padding(24)
        }
        .background(Color.studioBase)
        .interactiveDismissDisabled(saving)
        .sheet(isPresented: $showFiles, onDismiss: {
            if savedToFiles { dismiss() }
        }) {
            SaveFile(export: export, saved: $savedToFiles, presented: $showFiles)
        }
    }

    @MainActor private func addToPhotos(_ kind: PHAssetResourceType) async {
        defer { saving = false }
        let permission = await PHPhotoLibrary.requestAuthorization(for: .addOnly)
        guard permission == .authorized || permission == .limited else {
            fallback = "Photos access is unavailable. You can still save this file in Files."
            return
        }
        do {
            let source = export.url
            try await PHPhotoLibrary.shared().performChanges {
                // Import the file resource directly, without decoding or re-encoding it.
                PHAssetCreationRequest.forAsset().addResource(with: kind, fileURL: source, options: nil)
            }
            dismiss()
        } catch {
            fallback = "Photos could not import this file. Save the same download in Files instead."
        }
    }
}

struct RemoteScreen: View {
    static func cleanInterruptedExports() {
        // Called once on process launch, when no active transfer can own the directory.
        try? FileManager.default.removeItem(at: Export.stagingFolder)
    }

    let destination: Destination
    let forget: () -> Void
    @State private var error: String?
    @State private var export: Export?
    @State private var browserID = UUID()
    @State private var saving = false

    var body: some View {
        ZStack {
            Color.studioBase.ignoresSafeArea()
            StudioBrowser(destination: destination, error: $error, saving: $saving, finished: { file in
                export = file
            }, forget: forget).id(browserID)
            if let message = error {
                VStack(spacing: 14) {
                    Image(systemName: "wifi.exclamationmark").font(.title)
                    Text(message).multilineTextAlignment(.center)
                    Button("Try again") {
                        error = nil
                        browserID = UUID()
                    }.buttonStyle(.borderedProminent).foregroundStyle(.black)
                }.padding(24).background(Color.studioBase, in: RoundedRectangle(cornerRadius: 22))
                    .padding(16)
            }
        }
        .navigationTitle(destination.host.name)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            if saving {
                ToolbarItem(placement: .topBarTrailing) { ProgressView().accessibilityLabel("Downloading") }
            }
        }
        .sheet(item: $export, onDismiss: { saving = false }) { saved in
            ExportOptions(export: saved).presentationDragIndicator(.visible)
        }
    }
}

private struct StudioBrowser: UIViewRepresentable {
    let destination: Destination
    @Binding var error: String?
    @Binding var saving: Bool
    let finished: (Export) -> Void
    let forget: () -> Void

    func makeCoordinator() -> Coordinator { Coordinator(self) }

    func makeUIView(context: Context) -> WKWebView {
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = WKWebsiteDataStore(forIdentifier: destination.host.id)
        configuration.applicationNameForUserAgent = "GenerationStudioIOS"
        configuration.allowsInlineMediaPlayback = true
        configuration.mediaTypesRequiringUserActionForPlayback = .all
        configuration.preferences.javaScriptCanOpenWindowsAutomatically = false
        configuration.userContentController.add(context.coordinator, name: "studioForget")
        let browser = WKWebView(frame: .zero, configuration: configuration)
        browser.isOpaque = false
        browser.backgroundColor = UIColor(Color.studioBase)
        browser.scrollView.backgroundColor = browser.backgroundColor
        browser.allowsBackForwardNavigationGestures = false
        browser.allowsLinkPreview = false
        browser.navigationDelegate = context.coordinator
        browser.uiDelegate = context.coordinator
        context.coordinator.webView = browser
        browser.load(URLRequest(url: destination.url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 30))
        return browser
    }

    func updateUIView(_ uiView: WKWebView, context: Context) {}

    static func dismantleUIView(_ browser: WKWebView, coordinator: Coordinator) {
        browser.configuration.userContentController.removeScriptMessageHandler(forName: "studioForget")
        browser.navigationDelegate = nil
        browser.uiDelegate = nil
        browser.stopLoading()
        coordinator.cancelDownload()
        NotificationCenter.default.removeObserver(coordinator)
    }

    @MainActor
    final class Coordinator: NSObject, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate, WKScriptMessageHandler {
        var parent: StudioBrowser
        var host: StudioHost { parent.destination.host }
        weak var webView: WKWebView?
        private var download: WKDownload?
        private var temporaryURL: URL?
        private var expectedBytes: Int64 = 0

        init(_ parent: StudioBrowser) {
            self.parent = parent
            super.init()
            NotificationCenter.default.addObserver(self, selector: #selector(cover),
                name: UIApplication.willResignActiveNotification, object: nil)
        }

        @objc private func cover() {
            webView?.evaluateJavaScript("window.studioCover?.()")
        }

        func cancelDownload() {
            download?.cancel { _ in }
            download = nil
            if let file = temporaryURL { try? FileManager.default.removeItem(at: file) }
            temporaryURL = nil
            expectedBytes = 0
        }

        private func trusted(_ challenge: URLAuthenticationChallenge) -> URLCredential? {
            guard let (trust, fingerprint) = leaf(challenge, for: host),
                  fingerprint == host.fingerprint else { return nil }
            return URLCredential(trust: trust)
        }

        func webView(_ webView: WKWebView, didReceive challenge: URLAuthenticationChallenge,
                     completionHandler: @escaping @MainActor @Sendable (URLSession.AuthChallengeDisposition, URLCredential?) -> Void) {
            guard let credential = trusted(challenge) else {
                completionHandler(.cancelAuthenticationChallenge, nil)
                parent.error = "Certificate verification failed. Check the computer and reconnect."
                return
            }
            completionHandler(.useCredential, credential)
        }

        func download(_ download: WKDownload, didReceive challenge: URLAuthenticationChallenge,
                      completionHandler: @escaping @MainActor @Sendable (URLSession.AuthChallengeDisposition, URLCredential?) -> Void) {
            guard let credential = trusted(challenge) else {
                completionHandler(.cancelAuthenticationChallenge, nil)
                return
            }
            completionHandler(.useCredential, credential)
        }

        private func isResult(_ url: URL?) -> Bool {
            guard host.owns(url), let url else { return false }
            return url.path.range(of: "^/result/[0-9a-f]{24}$", options: .regularExpression) != nil &&
                ["download=1", "small=1"].contains(url.query ?? "")
        }

        func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                     decisionHandler: @escaping @MainActor @Sendable (WKNavigationActionPolicy) -> Void) {
            guard let target = action.request.url, host.owns(target),
                  action.targetFrame?.isMainFrame == true, action.request.httpMethod == "GET" else {
                decisionHandler(.cancel)
                return
            }
            if isResult(target), !parent.saving {
                decisionHandler(.download)
            } else {
                decisionHandler(target.path == "/" && target.query == nil ? .allow : .cancel)
            }
        }

        func webView(_ webView: WKWebView, decidePolicyFor response: WKNavigationResponse,
                     decisionHandler: @escaping @MainActor @Sendable (WKNavigationResponsePolicy) -> Void) {
            guard let url = response.response.url, host.owns(url) else {
                decisionHandler(.cancel)
                return
            }
            if isResult(url), !parent.saving {
                decisionHandler(.download)
            } else {
                decisionHandler(url.path == "/" && response.response.mimeType == "text/html" ? .allow : .cancel)
            }
        }

        func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
            let code = (error as NSError).code
            if code != NSURLErrorCancelled && code != 102 {
                parent.error = "Cannot reach Studio. Check your private connection and the saved certificate."
            }
        }

        func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
            parent.error = "Studio closed unexpectedly. Reconnect to check your jobs."
        }

        func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
                     initiatedByFrame frame: WKFrameInfo,
                     completionHandler: @escaping @MainActor @Sendable (Bool) -> Void) {
            guard host.owns(webView.url), frame.isMainFrame, var presenter = webView.window?.rootViewController else {
                completionHandler(false)
                return
            }
            while let next = presenter.presentedViewController { presenter = next }
            let alert = UIAlertController(title: "Studio Remote", message: message, preferredStyle: .alert)
            alert.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in completionHandler(false) })
            alert.addAction(UIAlertAction(title: "Continue", style: .default) { _ in completionHandler(true) })
            presenter.present(alert, animated: true)
        }

        func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
            guard message.name == "studioForget", message.frameInfo.isMainFrame, host.owns(webView?.url),
                  message.body as? String == "forget" else { return }
            parent.forget()
        }

        func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
            begin(download)
        }

        func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) {
            begin(download)
        }

        private func begin(_ operation: WKDownload) {
            guard download == nil, !parent.saving, isResult(operation.originalRequest?.url) else {
                operation.cancel { _ in }
                return
            }
            download = operation
            parent.saving = true
            operation.delegate = self
        }

        func download(_ download: WKDownload, willPerformHTTPRedirection response: HTTPURLResponse,
                      newRequest request: URLRequest,
                      decisionHandler: @escaping @MainActor @Sendable (WKDownload.RedirectPolicy) -> Void) {
            decisionHandler(.cancel)
        }

        func download(_ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String,
                      completionHandler: @escaping @MainActor @Sendable (URL?) -> Void) {
            guard self.download === download else { completionHandler(nil); return }
            let ext = (suggestedFilename as NSString).pathExtension.lowercased()
            guard isResult(response.url), response.url == download.originalRequest?.url,
                  let http = response as? HTTPURLResponse, http.statusCode == 200,
                  response.expectedContentLength > 0,
                  (http.value(forHTTPHeaderField: "Content-Encoding") ?? "identity").lowercased() == "identity",
                  ["jpg", "jpeg", "png", "webp", "mp4", "mov", "webm", "m4v", "mkv", "flac", "wav", "mp3", "ogg", "opus"].contains(ext) else {
                completionHandler(nil)
                parent.error = "Download unavailable. For a compact copy, wait for the computer to be idle."
                self.download = nil
                parent.saving = false
                return
            }
            do {
                try FileManager.default.createDirectory(at: Export.stagingFolder, withIntermediateDirectories: true,
                    attributes: [.protectionKey: FileProtectionType.complete])
            } catch {
                completionHandler(nil)
                parent.error = "Cannot prepare a download. Check available storage."
                self.download = nil
                parent.saving = false
                return
            }
            let url = Export.stagingFolder
                .appendingPathComponent("Studio-" + UUID().uuidString).appendingPathExtension(ext)
            temporaryURL = url
            expectedBytes = response.expectedContentLength
            completionHandler(url)
        }

        func downloadDidFinish(_ download: WKDownload) {
            guard let url = temporaryURL, self.download === download else { return }
            let count = expectedBytes
            temporaryURL = nil
            expectedBytes = 0
            self.download = nil
            guard let values = try? url.resourceValues(forKeys: [.fileSizeKey, .isRegularFileKey]),
                  values.isRegularFile == true, let size = values.fileSize, size > 0, Int64(size) == count else {
                try? FileManager.default.removeItem(at: url)
                parent.saving = false
                parent.error = "The download was incomplete. Reconnect and download it again."
                return
            }
            parent.finished(Export(url: url, count: count, compact: download.originalRequest?.url?.query == "small=1"))
        }

        func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
            guard self.download === download else { return }
            parent.saving = false
            parent.error = "Download failed. Check the computer and try again."
            cancelDownload()
        }
    }
}
