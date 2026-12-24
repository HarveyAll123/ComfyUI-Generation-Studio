import CryptoKit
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

private struct Export: Identifiable {
    let id = UUID()
    let url: URL
}

private struct SaveFile: UIViewControllerRepresentable {
    let export: Export

    func makeUIViewController(context: Context) -> UIDocumentPickerViewController {
        UIDocumentPickerViewController(forExporting: [export.url], asCopy: true)
    }

    func updateUIViewController(_ controller: UIDocumentPickerViewController, context: Context) {}
}

struct RemoteScreen: View {
    let destination: Destination
    let forget: () -> Void
    @State private var error: String?
    @State private var export: Export?
    @State private var completed: URL?
    @State private var browserID = UUID()
    @State private var saving = false

    var body: some View {
        ZStack {
            Color.studioBase.ignoresSafeArea()
            StudioBrowser(destination: destination, error: $error, saving: $saving, finished: { file in
                completed = file
                export = Export(url: file)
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
        .sheet(item: $export, onDismiss: {
            if let completed { try? FileManager.default.removeItem(at: completed) }
            completed = nil
        }) { saved in
            SaveFile(export: saved)
        }
    }
}

private struct StudioBrowser: UIViewRepresentable {
    let destination: Destination
    @Binding var error: String?
    @Binding var saving: Bool
    let finished: (URL) -> Void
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
            guard download == nil, isResult(operation.originalRequest?.url) else {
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
            let ext = (suggestedFilename as NSString).pathExtension.lowercased()
            guard isResult(response.url), (response as? HTTPURLResponse)?.statusCode == 200,
                  ["jpg", "jpeg", "png", "webp", "mp4", "mov", "webm", "m4v", "mkv", "flac", "wav", "mp3", "ogg", "opus"].contains(ext) else {
                completionHandler(nil)
                parent.error = "Download unavailable. For a compact copy, wait for the computer to be idle."
                self.download = nil
                parent.saving = false
                return
            }
            let url = FileManager.default.temporaryDirectory
                .appendingPathComponent("Studio-" + UUID().uuidString).appendingPathExtension(ext)
            temporaryURL = url
            completionHandler(url)
        }

        func downloadDidFinish(_ download: WKDownload) {
            guard let url = temporaryURL, self.download === download else { return }
            temporaryURL = nil
            self.download = nil
            parent.saving = false
            parent.finished(url)
        }

        func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
            guard self.download === download else { return }
            parent.saving = false
            parent.error = "Download failed. Check the computer and try again."
            cancelDownload()
        }
    }
}
