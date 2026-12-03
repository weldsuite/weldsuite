import Foundation

/// The LiveKit server a call's token is for, from the server's `/config.json`
/// (`videoProvider`, `videoUrl`). Read once per app run.
@MainActor
public final class LiveKitServer {
    private let serverURL: URL
    private var cached: String?

    public init(serverURL: URL) {
        self.serverURL = serverURL
    }

    /// The server to join; nil when the install runs another provider or the
    /// config can't be read, so the call can't be joined from the phone.
    public func url() async -> String? {
        if let cached { return cached }
        let config = serverURL.appendingPathComponent("config.json")
        guard let result = try? await URLSession.shared.data(from: config),
              (result.1 as? HTTPURLResponse)?.statusCode == 200,
              let json = (try? JSONSerialization.jsonObject(with: result.0)) as? [String: Any]
        else { return nil }
        let target = Self.url(provider: json["videoProvider"] as? String, url: json["videoUrl"] as? String)
        cached = target
        return target
    }

    /// nil when the server runs another provider (RealtimeKit, WeldSuite
    /// cloud) or names no usable URL.
    public nonisolated static func url(provider: String?, url: String?) -> String? {
        guard provider?.trimmingCharacters(in: .whitespaces).lowercased() == "livekit" else { return nil }
        var server = (url ?? "").trimmingCharacters(in: .whitespaces)
        while server.hasSuffix("/") { server.removeLast() }
        let lower = server.lowercased()
        let schemes = ["wss://", "ws://", "https://", "http://"]
        guard schemes.contains(where: { lower.hasPrefix($0) && lower.count > $0.count }) else { return nil }
        return server
    }
}
