import Foundation

struct StudioHost: Codable, Identifiable, Hashable {
    var id = UUID()
    let address: String
    var name: String
    var fingerprint: String?
    var url: URL { URL(string: "https://\(address):8643/")! }

    func owns(_ target: URL?) -> Bool {
        guard let target, target.scheme == "https", target.host == address, target.port == 8643,
              target.user == nil, target.password == nil else { return false }
        return true
    }

    static func parse(_ text: String) -> (address: String, code: String?)? {
        let value = text.trimmingCharacters(in: .whitespacesAndNewlines)
        let uri = value.lowercased().hasPrefix("https://") ? String(value.dropFirst(8)) : value
        let parts = uri.split(separator: "#", omittingEmptySubsequences: false)
        guard (1...2).contains(parts.count) else { return nil }
        let code = parts.count == 2 ? String(parts[1]) : nil
        if let code, code.utf8.count != 8 || !code.utf8.allSatisfy({ (48...57).contains($0) }) { return nil }
        var host = String(parts[0])
        if host.hasSuffix("/") { host.removeLast() }
        if host.hasSuffix(":8643") { host.removeLast(5) }
        let fields = host.split(separator: ".", omittingEmptySubsequences: false)
        let octets = fields.compactMap { UInt8($0) }
        guard fields.count == 4, octets.count == 4,
              octets.map({ String($0) }).joined(separator: ".") == host else { return nil }
        switch (octets[0], octets[1]) {
        case (10, _), (172, 16...31), (192, 168), (100, 64...127): return (host, code)
        default: return nil
        }
    }
}

struct Destination: Identifiable, Hashable {
    let host: StudioHost
    let code: String?
    var id: UUID { host.id }
    var url: URL {
        guard let code else { return host.url }
        return URL(string: host.url.absoluteString + "#" + code) ?? host.url
    }
}

