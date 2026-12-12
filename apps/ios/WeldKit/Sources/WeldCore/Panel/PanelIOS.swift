import Foundation
import UIKit

/// Posts batches with a session of its own: no cookies, no cache, nothing of the API's (no token, no workspace).
public struct URLSessionPanelTransport: PanelTransport {
    private let session: URLSession

    public init() {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.timeoutIntervalForRequest = 30
        configuration.httpShouldSetCookies = false
        configuration.httpCookieAcceptPolicy = .never
        configuration.urlCache = nil
        session = URLSession(configuration: configuration)
    }

    public func post(_ url: URL, body: Data) async throws -> Int {
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.setValue("text/plain; charset=utf-8", forHTTPHeaderField: "Content-Type")
        request.httpBody = body
        let (_, response) = try await session.data(for: request)
        return (response as? HTTPURLResponse)?.statusCode ?? 0
    }
}

extension WeldPanel {
    /// The app's client: this bundle, this device, the app's defaults.
    static func live(settings: PanelSettings) -> WeldPanel {
        let info = Bundle.main.infoDictionary ?? [:]
        return WeldPanel(
            settings: settings,
            app: PanelApp(
                id: Bundle.main.bundleIdentifier ?? "app",
                version: info["CFBundleShortVersionString"] as? String,
                build: info["CFBundleVersion"] as? String
            ),
            device: iosDevice,
            store: Cache(),
            transport: URLSessionPanelTransport(),
            foreground: UIApplication.shared.applicationState != .background
        )
    }
}

/// This iPhone or iPad, in points.
@MainActor
private func iosDevice() -> PanelDevice {
    let device = UIDevice.current
    let scene = UIApplication.shared.connectedScenes
        .compactMap { $0 as? UIWindowScene }
        .first { $0.activationState == .foregroundActive } ?? UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first
    let screen = scene?.screen.bounds.size
    let window = scene?.windows.first { $0.isKeyWindow } ?? scene?.windows.first
    return PanelDevice(
        os: "ios",
        osVersion: device.systemVersion,
        deviceType: device.userInterfaceIdiom == .pad ? "tablet" : "mobile",
        deviceModel: hardwareModel() ?? device.model,
        locale: Locale.current.identifier(.bcp47),
        screenWidth: screen.map { Int($0.width.rounded()) },
        screenHeight: screen.map { Int($0.height.rounded()) },
        windowWidth: window.map { Int($0.bounds.width.rounded()) }
    )
}

/// The model identifier (`iPhone16,1`); the simulator reports the one it simulates.
private func hardwareModel() -> String? {
    if let simulated = ProcessInfo.processInfo.environment["SIMULATOR_MODEL_IDENTIFIER"] { return simulated }
    var system = utsname()
    uname(&system)
    let machine = withUnsafeBytes(of: &system.machine) { bytes in
        String(decoding: bytes.prefix { $0 != 0 }, as: UTF8.self)
    }
    return machine.isEmpty ? nil : machine
}

/// Tells the client when the app comes to the foreground and goes to the
/// background, and keeps the app awake while it sends what is waiting.
@MainActor
final class PanelLifecycle {
    nonisolated(unsafe) private var observers: [NSObjectProtocol] = []
    private var backgroundTask: UIBackgroundTaskIdentifier = .invalid

    init(panel: WeldPanel) {
        let center = NotificationCenter.default
        observers = [
            center.addObserver(forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main) { [weak self, weak panel] _ in
                MainActor.assumeIsolated {
                    guard let sending = panel?.onBackground() else { return }
                    self?.keepAwake(until: sending)
                }
            },
            center.addObserver(forName: UIApplication.willEnterForegroundNotification, object: nil, queue: .main) { [weak panel] _ in
                MainActor.assumeIsolated { panel?.onForeground() }
            },
        ]
    }

    deinit {
        for observer in observers { NotificationCenter.default.removeObserver(observer) }
    }

    private func keepAwake(until sending: Task<Void, Never>) {
        endBackgroundTask()
        backgroundTask = UIApplication.shared.beginBackgroundTask(withName: "WeldPanel") { [weak self] in
            MainActor.assumeIsolated { self?.endBackgroundTask() }
        }
        Task { [weak self] in
            await sending.value
            self?.endBackgroundTask()
        }
    }

    private func endBackgroundTask() {
        guard backgroundTask != .invalid else { return }
        UIApplication.shared.endBackgroundTask(backgroundTask)
        backgroundTask = .invalid
    }
}
