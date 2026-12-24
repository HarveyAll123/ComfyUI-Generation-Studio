import SwiftUI
import UIKit
import UserNotifications
import WebKit

extension Color {
    static let studioLime = Color(red: 0.816, green: 0.980, blue: 0.396)
    static let studioCard = Color(red: 0.114, green: 0.122, blue: 0.133)
    static let studioBase = Color(red: 0.06, green: 0.065, blue: 0.075)
}

private final class ForegroundAlerts: NSObject, UNUserNotificationCenterDelegate {
    static let shared = ForegroundAlerts()
    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification,
                                withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void) {
        completionHandler([.banner, .sound])
    }
}

@main
struct StudioRemoteApp: App {
    @Environment(\.scenePhase) private var phase

    init() {
        RemoteScreen.cleanInterruptedExports()
        UNUserNotificationCenter.current().delegate = ForegroundAlerts.shared
    }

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

private struct StudioMark: View {
    var body: some View {
        Canvas { context, size in
            context.scaleBy(x: size.width / 36, y: size.height / 36)
            var bars = Path()
            let paths: [[CGFloat]] = [[7,21,15,9,20,9,12,21], [12,27,24,9,29,9,17,27], [21,27,29,15,29,23,26,27]]
            for points in paths {
                bars.move(to: CGPoint(x: points[0], y: points[1]))
                for i in stride(from: 2, to: points.count, by: 2) {
                    bars.addLine(to: CGPoint(x: points[i], y: points[i + 1]))
                }
                bars.closeSubpath()
            }
            context.fill(bars, with: .color(Color.studioBase))
        }
        .frame(width: 34, height: 34)
        .background(Color.studioLime, in: RoundedRectangle(cornerRadius: 11))
        .accessibilityHidden(true)
    }
}

private struct Home: View {
    @AppStorage("trusted-computers") private var saved = Data()
    @State private var address = ""
    @State private var nickname = ""
    @State private var error = ""
    @State private var checking = false
    @State private var adding = false
    @State private var showingGuide = false
    @State private var selected: Destination?
    @State private var candidate: Destination?
    @State private var removing: StudioHost?

    private var computers: [StudioHost] {
        let entries = (try? JSONDecoder().decode([StudioHost].self, from: saved)) ?? []
        return entries.filter { host in
            StudioHost.parse(host.address)?.address == host.address && host.fingerprint != nil
        }
    }

    private func computer(_ host: StudioHost) -> some View {
        HStack(spacing: 6) {
            Button {
                connect(host, code: nil)
            } label: {
                HStack(spacing: 12) {
                    Image(systemName: "desktopcomputer")
                        .font(.title3).frame(width: 44, height: 44)
                        .background(Color.studioLime.opacity(0.1), in: RoundedRectangle(cornerRadius: 14))
                    VStack(alignment: .leading, spacing: 4) {
                        Text(host.name).font(.headline).foregroundStyle(.white)
                        Text(host.address).font(.caption.monospaced()).foregroundStyle(.secondary)
                    }
                    Spacer()
                    Image(systemName: "chevron.right").font(.caption.bold())
                }
                .contentShape(Rectangle())
            }
            .accessibilityHint("Connect to this computer")
            Button { removing = host } label: {
                Image(systemName: "trash").frame(width: 44, height: 44)
            }
            .foregroundStyle(.secondary)
            .accessibilityLabel("Remove \(host.name)")
        }
        .padding(14).padding(.trailing, -6)
        .background(Color.studioCard, in: RoundedRectangle(cornerRadius: 20))
        .overlay(RoundedRectangle(cornerRadius: 20).stroke(.white.opacity(0.09)))
    }

    private var connectionForm: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text("Computer address").font(.headline)
            Text("Open Phone in Studio and enable the remote. Enter the private address shown there.")
                .foregroundStyle(.secondary).font(.subheadline)
            TextField("Private IP or Studio URL", text: $address)
                .keyboardType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled()
                .textContentType(.URL).padding(14)
                .background(Color.studioBase, in: RoundedRectangle(cornerRadius: 14))
            TextField("Computer name (optional)", text: $nickname)
                .submitLabel(.go).onSubmit(add).padding(14)
                .background(Color.studioBase, in: RoundedRectangle(cornerRadius: 14))
            Button(action: add) {
                Label("Connect", systemImage: "arrow.right").bold()
                    .frame(maxWidth: .infinity, minHeight: 40)
            }
            .buttonStyle(.borderedProminent).buttonBorderShape(.roundedRectangle(radius: 16))
            .foregroundStyle(.black).disabled(address.isEmpty)
        }
        .padding(16).background(Color.studioCard, in: RoundedRectangle(cornerRadius: 20))
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    HStack(spacing: 10) {
                        StudioMark()
                        Text("Studio Remote").font(.headline)
                    }
                    VStack(alignment: .leading, spacing: 6) {
                        Text(computers.isEmpty ? "Connect your computer" : "Your computers").font(.title.bold())
                        Text("Your models and originals stay on your computer.")
                            .foregroundStyle(.secondary).font(.subheadline)
                    }.padding(.top, 16)
                    Button { showingGuide = true } label: {
                        Label("How to connect", systemImage: "desktopcomputer")
                            .font(.subheadline.weight(.semibold))
                            .padding(.horizontal, 15).frame(minHeight: 44)
                            .foregroundStyle(Color.studioLime)
                            .background(Color.studioLime.opacity(0.1), in: RoundedRectangle(cornerRadius: 16))
                    }
                    ForEach(computers) { host in computer(host) }
                    if !computers.isEmpty {
                        Button {
                            withAnimation(.easeInOut(duration: 0.18)) { adding.toggle() }
                        } label: {
                            Label(adding ? "Close" : "Add a computer", systemImage: adding ? "xmark" : "plus")
                                .font(.subheadline.weight(.semibold)).frame(minHeight: 44)
                        }
                    }
                    if adding || computers.isEmpty { connectionForm }
                    if checking { ProgressView("Checking computer…").tint(.studioLime) }
                    if !error.isEmpty { Text(error).foregroundStyle(.orange) }
                    Label("Keep Studio open on the same trusted Wi-Fi or private VPN.", systemImage: "lock.shield")
                        .font(.footnote).foregroundStyle(.secondary)
                    if !computers.isEmpty {
                        Text("For Chat, Director and Library, choose Phone → Enable workspace on your computer.")
                            .font(.footnote).foregroundStyle(.secondary)
                    }
                }
                .padding(22).frame(maxWidth: 540, alignment: .leading)
                .frame(maxWidth: .infinity)
                .disabled(checking)
            }
            .scrollIndicators(.hidden)
            .background(Color.studioBase).scrollDismissesKeyboard(.interactively)
            .sheet(isPresented: $showingGuide) {
                ConnectionGuide().presentationDragIndicator(.visible)
            }
            .sheet(item: $candidate) { entry in
                Verification(host: entry.host) {
                    save([entry.host] + computers.filter { $0.id != entry.id })
                    adding = false
                    candidate = nil
                    launch(entry)
                }
                .presentationDragIndicator(.visible)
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
        UserDefaults.standard.removeObject(forKey: "alerts:" + host.id.uuidString)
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

enum TailscaleListing {
    static let appStore = URL(string: "https://apps.apple.com/app/tailscale/id1470499037")!
}

private struct ConnectionGuide: View {
    @Environment(\.dismiss) private var dismiss
    @Environment(\.dynamicTypeSize) private var typeSize
    @State private var away = false

    private func option(_ label: String, vpn: Bool) -> some View {
        let active = away == vpn
        return Button { away = vpn } label: {
            Text(label).font(.subheadline.bold()).multilineTextAlignment(.center)
                .fixedSize(horizontal: false, vertical: true).padding(.horizontal, 6)
                .frame(maxWidth: .infinity, minHeight: 44)
                .foregroundStyle(active ? Color.black : Color.secondary)
                .background(active ? Color.studioLime : Color.clear, in: RoundedRectangle(cornerRadius: 14))
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(active ? .isSelected : [])
    }

    private func step(_ number: Int, _ title: String, _ detail: String) -> some View {
        HStack(alignment: .top, spacing: 12) {
            Text(String(number)).font(.subheadline.bold()).foregroundStyle(Color.studioLime)
                .padding(.horizontal, 6).frame(minWidth: 31, minHeight: 31)
                .background(Color.studioLime.opacity(0.1), in: Capsule())
            VStack(alignment: .leading, spacing: 5) {
                Text(title).font(.headline)
                Text(detail).font(.subheadline).foregroundStyle(.secondary)
            }
            .padding(.top, 4)
            .fixedSize(horizontal: false, vertical: true)
        }
        .accessibilityElement(children: .combine)
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    Text("Choose how this device will reach your computer.")
                        .font(.subheadline).foregroundStyle(.secondary)
                    let tabs = typeSize.isAccessibilitySize ? AnyLayout(VStackLayout()) : AnyLayout(HStackLayout())
                    tabs {
                        option("Same Wi-Fi / router", vpn: false)
                        option("Different networks", vpn: true)
                    }
                    .padding(4).background(Color.studioBase, in: RoundedRectangle(cornerRadius: 18))
                    if away {
                        step(1, "Get Tailscale", "Use the App Store on this device. On your computer, visit tailscale.com/download and install the app for your system.")
                        Link(destination: TailscaleListing.appStore) {
                            Label("Open App Store", systemImage: "arrow.up.right.square")
                                .font(.subheadline.bold()).frame(maxWidth: .infinity, minHeight: 44)
                                .foregroundStyle(Color.black)
                                .background(Color.studioLime, in: RoundedRectangle(cornerRadius: 14))
                        }
                        .padding(.leading, 43)
                        step(2, "Link both devices", "Open Tailscale and sign in with the same account on both devices. Allow VPN setup. Connect to the same private network and find your computer in the Tailscale device list. You can use mobile data while the computer stays on Wi-Fi or Ethernet.")
                        step(3, "Enable the remote", "Open Phone in Generation Studio on the computer. Under Private network, choose the computer’s Tailscale address (100.x). Select Enable remote and keep Studio open.")
                    } else {
                        step(1, "Use the same router", "Join your home Wi-Fi on this device. Connect your computer to that same network by Wi-Fi or Ethernet. Avoid guest Wi-Fi.")
                        step(2, "Enable the remote", "Open Phone in Generation Studio on the computer. Under Private network, choose its Wi-Fi or Ethernet address. Select Enable remote and keep Studio open.")
                    }
                    let next = away ? 4 : 3
                    step(next, "Connect this device", "Tap Add a computer if needed. In Computer address, enter the full HTTPS address from Studio and tap Connect.")
                    step(next + 1, "Verify the computer", "Open Verify certificate on the computer. Compare the entire SHA-256 fingerprint. Tap Fingerprints match only if every pair matches. Otherwise, cancel.")
                    step(next + 2, "Pair the devices", "On the computer, choose Pair a phone. Enter your phone name and the 8-digit code here within two minutes. Tap Request access. Select Approve on the computer only if the 6 digits match on both screens.")
                    step(next + 3, "Optional workspace access", "For Chat, Director and Library, choose Enable workspace beside your device under Trusted devices. This also allows reading and deleting hidden chats.")
                    step(next + 4, "Draft or generate in Chat", "Tap Draft to edit a prompt before opening it in Create. To start a job, send “Generate a video of the ocean” or say “Make it” after a complete draft. Your computer runs the models. Keep Studio open while the job finishes.")
                    step(next + 5, "Next time", (away ? "Keep Tailscale connected on both devices. Never forward ports to the internet. " : "Stay on the same home network. ") + "Leave Studio open with the remote enabled. Tap the saved computer in Studio Remote.")
                }
                .padding(20).frame(maxWidth: 540, alignment: .leading)
                .frame(maxWidth: .infinity)
            }
            .scrollIndicators(.hidden)
            .background(Color.studioCard)
            .navigationTitle("How to connect")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done") { dismiss() }
                }
            }
        }
        .tint(.studioLime)
    }
}

private struct Verification: View {
    @Environment(\.dismiss) private var dismiss
    let host: StudioHost
    let confirm: () -> Void

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                Image(systemName: "lock.shield").font(.title).foregroundStyle(Color.studioLime)
                    .frame(width: 54, height: 54)
                    .background(Color.studioLime.opacity(0.1), in: RoundedRectangle(cornerRadius: 17))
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
                .frame(maxWidth: .infinity).padding(15).foregroundStyle(Color.studioLime)
                .background(Color.studioCard, in: RoundedRectangle(cornerRadius: 16))
                Text("If anything differs, cancel. A separate code will confirm pairing.").foregroundStyle(.secondary)
                Button(action: confirm) {
                    Text("Fingerprints match").bold().frame(maxWidth: .infinity, minHeight: 40)
                }.buttonStyle(.borderedProminent).buttonBorderShape(.roundedRectangle(radius: 16)).foregroundStyle(.black)
                Button("Cancel", role: .cancel) { dismiss() }.frame(maxWidth: .infinity)
            }.padding(28)
        }.scrollIndicators(.hidden).background(Color.studioBase)
    }
}
