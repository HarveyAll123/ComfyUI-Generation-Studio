import SwiftUI
import UIKit
import WebKit

extension Color {
    static let studioLime = Color(red: 0.816, green: 0.980, blue: 0.396)
    static let studioBase = Color(red: 0.06, green: 0.065, blue: 0.075)
}

@main
struct StudioRemoteApp: App {
    @Environment(\.scenePhase) private var phase

    init() { RemoteScreen.cleanInterruptedExports() }

    var body: some Scene {
        WindowGroup {
            Home()
                .preferredColorScheme(.dark)
                .tint(.studioLime)
                .overlay {
                    if phase != .active {
                        ZStack {
                            Color.studioBase.ignoresSafeArea()
                            Label("Studio Remote", systemImage: "eye.slash")
                                .foregroundStyle(Color.studioLime)
                        }
                        .accessibilityLabel("Studio hidden")
                    }
                }
        }
    }
}

private struct Home: View {
    @AppStorage("trusted-computers") private var saved = Data()
    @State private var address = ""
    @State private var nickname = ""
    @State private var error = ""
    @State private var checking = false
    @State private var selected: Destination?
    @State private var candidate: Destination?
    @State private var removing: StudioHost?

    private var computers: [StudioHost] {
        let entries = (try? JSONDecoder().decode([StudioHost].self, from: saved)) ?? []
        return entries.filter { host in
            StudioHost.parse(host.address)?.address == host.address && host.fingerprint != nil
        }
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 22) {
                    Label("GENERATION STUDIO", systemImage: "sparkles")
                        .font(.caption.bold()).tracking(1.5).foregroundStyle(Color.studioLime)
                    Text("Your computers").font(.largeTitle.bold())
                    ForEach(computers) { host in
                        HStack(spacing: 12) {
                            Button {
                                connect(host, code: nil)
                            } label: {
                                Image(systemName: "desktopcomputer").font(.title2).frame(width: 40)
                                VStack(alignment: .leading, spacing: 4) {
                                    Text(host.name).font(.headline).foregroundStyle(.white)
                                    Text(host.address).font(.caption.monospaced()).foregroundStyle(.secondary)
                                }
                                Spacer()
                            }
                            .accessibilityHint("Connect to this computer")
                            Button { removing = host } label: {
                                Image(systemName: "trash").frame(width: 44, height: 44)
                            }
                            .foregroundStyle(.secondary)
                            .accessibilityLabel("Remove \(host.name)")
                        }
                        .padding(14).background(.white.opacity(0.065), in: RoundedRectangle(cornerRadius: 18))
                    }
                    if !computers.isEmpty {
                        Label("For Chat, Director and PC Library, open Phone on your computer and choose Enable workspace for this device.", systemImage: "desktopcomputer")
                            .font(.footnote).foregroundStyle(.secondary)
                    }
                    VStack(alignment: .leading, spacing: 16) {
                        Text("Add a computer").font(.title2.bold())
                        Text("Open Phone in Studio on your computer. Enable remote access, then enter the private address shown there.")
                            .foregroundStyle(.secondary).font(.subheadline)
                        TextField("Private IP or Studio URL", text: $address)
                            .keyboardType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled()
                            .textContentType(.URL)
                        TextField("Computer name (optional)", text: $nickname)
                            .submitLabel(.go).onSubmit(add)
                        Button(action: add) {
                            HStack {
                                if checking { ProgressView().tint(.black) }
                                Text(checking ? "Checking…" : "Connect").bold()
                                Image(systemName: "arrow.right")
                            }
                            .frame(maxWidth: .infinity, minHeight: 42)
                        }
                        .buttonStyle(.borderedProminent).foregroundStyle(.black)
                        .disabled(address.isEmpty)
                    }
                    .textFieldStyle(.roundedBorder)
                    .padding(20).background(.white.opacity(0.055), in: RoundedRectangle(cornerRadius: 22))
                    if !error.isEmpty { Text(error).foregroundStyle(.orange) }
                    Label("Keep Studio open on the same Wi-Fi or private VPN.", systemImage: "lock.shield")
                        .font(.footnote).foregroundStyle(.secondary)
                }
                .padding(22).frame(maxWidth: 540, alignment: .leading)
                .frame(maxWidth: .infinity)
                .disabled(checking)
            }
            .background(Color.studioBase).scrollDismissesKeyboard(.interactively)
            .sheet(item: $candidate) { entry in
                Verification(host: entry.host) {
                    save([entry.host] + computers.filter { $0.id != entry.id })
                    candidate = nil
                    launch(entry)
                }
            }
            .navigationDestination(item: $selected) { entry in
                RemoteScreen(destination: entry) {
                    selected = nil
                    remove(entry.host)
                }
            }
            .confirmationDialog("Remove this computer from this device?",
                                isPresented: Binding(get: { removing != nil }, set: { if !$0 { removing = nil } }),
                                titleVisibility: .visible, presenting: removing) { host in
                Button("Remove", role: .destructive) { remove(host) }
                Button("Cancel", role: .cancel) {}
            } message: { _ in
                Text("This clears the saved connection here. To revoke access on the desktop too, use Forget this computer while connected or remove the phone in Studio.")
            }
        }
    }

    private func save(_ entries: [StudioHost]) {
        if let encoded = try? JSONEncoder().encode(entries) { saved = encoded }
    }

    private func add() {
        guard !checking else { return }
        guard let parsed = StudioHost.parse(address) else {
            error = "Use a private IPv4 address or a Studio HTTPS address on port 8643."
            return
        }
        let title = nickname.trimmingCharacters(in: .whitespacesAndNewlines)
        let host = computers.first { $0.address == parsed.address } ??
            StudioHost(address: parsed.address, name: title.isEmpty ? "Studio" : String(title.prefix(45)))
        address = ""
        nickname = ""
        connect(host, code: parsed.code)
    }

    private func connect(_ host: StudioHost, code: String?) {
        guard !checking else { return }
        error = ""
        checking = true
        Task { @MainActor in
            defer { checking = false }
            guard let digest = await CertificateProbe.check(host) else {
                error = "Couldn’t verify the computer. Check the address, local network permission, VPN and desktop Phone settings."
                return
            }
            if let stored = host.fingerprint {
                guard stored == digest else {
                    error = "The certificate changed. Access blocked. Verify the new fingerprint on your computer before removing and pairing it again."
                    return
                }
                launch(Destination(host: host, code: code))
            } else {
                var verified = host
                verified.fingerprint = digest
                candidate = Destination(host: verified, code: code)
            }
        }
    }

    private func launch(_ entry: Destination) {
        selected = entry
    }

    private func remove(_ host: StudioHost) {
        save(computers.filter { $0.id != host.id })
        // The outgoing page has its own persistent WebKit profile. New links
        // always get new UUIDs, even if profile removal needs a retry.
        Task { @MainActor in
            try? await Task.sleep(for: .seconds(1))
            WKWebsiteDataStore.remove(forIdentifier: host.id) { failure in
                if failure != nil {
                    error = "The address was removed. Revoke this device on your computer to invalidate any cached login."
                }
            }
        }
    }
}

private struct Verification: View {
    @Environment(\.dismiss) private var dismiss
    let host: StudioHost
    let confirm: () -> Void

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                Image(systemName: "lock.shield").font(.largeTitle).foregroundStyle(Color.studioLime)
                Text("Verify \(host.name)").font(.title.bold())
                Text("Compare every pair below with the SHA-256 fingerprint in Phone → Verify certificate on your computer.")
                Text(host.address).font(.headline.monospaced())
                let parts = (host.fingerprint ?? "").split(separator: ":")
                VStack(alignment: .leading, spacing: 6) {
                    ForEach(Array(stride(from: 0, to: parts.count, by: 8)), id: \.self) { offset in
                        Text(parts.dropFirst(offset).prefix(8).joined(separator: " "))
                            .font(.body.monospaced().bold()).lineLimit(1).minimumScaleFactor(0.6)
                    }
                }
                .padding(15).background(.white.opacity(0.07), in: RoundedRectangle(cornerRadius: 16))
                Text("If anything differs, cancel. A separate code will confirm pairing.").foregroundStyle(.secondary)
                Button(action: confirm) {
                    Text("Fingerprints match").bold().frame(maxWidth: .infinity, minHeight: 40)
                }.buttonStyle(.borderedProminent).foregroundStyle(.black)
                Button("Cancel", role: .cancel) { dismiss() }.frame(maxWidth: .infinity)
            }.padding(28)
        }.background(Color.studioBase)
    }
}
