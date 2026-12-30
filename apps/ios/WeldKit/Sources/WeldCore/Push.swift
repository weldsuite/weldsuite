import CoreAPI
import Foundation
import Observation
import UIKit
import UserNotifications

/// What a push carries in its `data`, every value a string: `notificationType`,
/// `actionUrl`, `entityType`, `entityId`, `server` (the install it comes
/// from) and whatever the notification adds (`chatChannelId`, …).
public struct PushPayload: Sendable, Equatable {
    public let values: [String: String]

    public init(values: [String: String]) {
        self.values = values
    }

    /// From a notification's `userInfo`: the `data` object the server sends
    /// next to `aps`, or the top level when there is none.
    public init(userInfo: [AnyHashable: Any]) {
        let source = userInfo["data"] as? [AnyHashable: Any] ?? userInfo
        var values: [String: String] = [:]
        for (key, value) in source {
            guard let key = key as? String, key != "aps" else { continue }
            switch value {
            case let text as String: values[key] = text
            case let number as NSNumber: values[key] = number.stringValue
            default: break
            }
        }
        self.values = values
    }

    public var notificationType: String? { nonEmpty("notificationType") }
    public var actionURL: String? { nonEmpty("actionUrl") }
    public var entityType: String? { nonEmpty("entityType") }
    public var entityID: String? { nonEmpty("entityId") }
    public var server: String? { nonEmpty("server") }
    /// The notification's id on the server, which a push names to take it away again.
    public var notificationID: String? { nonEmpty("notificationId") }

    /// A silent push: what it names was read, here or on another device.
    static let notificationsRead = "notifications_read"

    /// The notifications a `notificationsRead` push takes away; nil for every other push.
    public var readNotificationIDs: Set<String>? {
        guard notificationType == Self.notificationsRead else { return nil }
        return Set((nonEmpty("notificationIds") ?? "").split(separator: ",").map(String.init))
    }

    public subscript(key: String) -> String? { nonEmpty(key) }

    private func nonEmpty(_ key: String) -> String? {
        guard let value = values[key], !value.isEmpty else { return nil }
        return value
    }
}

/// The process's notifications: the APNs device token, what shows while the
/// app is open, and taps. `WeldAppDelegate` hands it the token; each app's
/// `AppEnvironment` registers that token with its server.
@MainActor
@Observable
public final class PushCenter: NSObject {
    public static let shared = PushCenter()

    /// A tapped notification the app hasn't handled yet. The app reads it
    /// through `AppEnvironment.takePushTap()`, which drops taps from another server.
    public var pendingTap: PushPayload?

    /// The APNs device token, hex-encoded, once iOS has handed it over.
    @ObservationIgnored public private(set) var deviceToken: String?

    /// Whether a push that arrives while the app is open shows a banner. An
    /// app sets this to hide pushes about what is already on screen.
    @ObservationIgnored public var shouldPresent: (PushPayload) -> Bool = { _ in true }

    @ObservationIgnored var onToken: ((String) -> Void)?

    /// Ask to show notifications (once; iOS remembers the answer) and
    /// register for remote notifications when allowed.
    @discardableResult
    public func requestAuthorization() async -> Bool {
        let center = UNUserNotificationCenter.current()
        let granted = (try? await center.requestAuthorization(options: [.alert, .badge, .sound])) ?? false
        if granted { UIApplication.shared.registerForRemoteNotifications() }
        return granted
    }

    /// Whether notifications are allowed (to show a hint in settings when they aren't).
    public func isAuthorized() async -> Bool {
        let settings = await UNUserNotificationCenter.current().notificationSettings()
        return settings.authorizationStatus == .authorized || settings.authorizationStatus == .provisional
    }

    public func didRegister(deviceToken data: Data) {
        let token = data.map { String(format: "%02x", $0) }.joined()
        deviceToken = token
        onToken?(token)
    }

    public func didFailToRegister(_ error: Error) {
        deviceToken = nil
    }

    /// Clear the badge (the app was opened).
    public func clearBadge() {
        UNUserNotificationCenter.current().setBadgeCount(0) { _ in }
    }

    /// Take the notifications that match off the phone: what they are about
    /// was read. The badge goes with the last one.
    public func clearDelivered(where matches: (PushPayload) -> Bool) async {
        let shown = await Self.delivered()
        let gone = shown.filter { matches($0.payload) }.map(\.identifier)
        guard !gone.isEmpty else { return }
        UNUserNotificationCenter.current().removeDeliveredNotifications(withIdentifiers: gone)
        if gone.count == shown.count { clearBadge() }
    }

    /// The payloads of the notifications on the phone now.
    func deliveredPayloads() async -> [PushPayload] {
        await Self.delivered().map(\.payload)
    }

    private struct Delivered: Sendable {
        let identifier: String
        let payload: PushPayload
    }

    private nonisolated static func delivered() async -> [Delivered] {
        await withCheckedContinuation { continuation in
            UNUserNotificationCenter.current().getDeliveredNotifications { notifications in
                continuation.resume(returning: notifications.map {
                    Delivered(identifier: $0.request.identifier, payload: PushPayload(userInfo: $0.request.content.userInfo))
                })
            }
        }
    }
}

// The completion-handler forms, not the async ones: Swift finishes those on a
// background thread, and iOS aborts the app when a tap is finished off the
// main one.
extension PushCenter: UNUserNotificationCenterDelegate {
    public nonisolated func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        willPresent notification: UNNotification,
        withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void
    ) {
        let payload = PushPayload(userInfo: notification.request.content.userInfo)
        nonisolated(unsafe) let finish = completionHandler
        Task { @MainActor in
            // Nothing to show, only the badge it brings.
            guard payload.readNotificationIDs == nil else { return finish([.badge]) }
            finish(self.shouldPresent(payload) ? [.banner, .list, .sound, .badge] : [])
        }
    }

    public nonisolated func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        didReceive response: UNNotificationResponse,
        withCompletionHandler completionHandler: @escaping () -> Void
    ) {
        let payload = PushPayload(userInfo: response.notification.request.content.userInfo)
        nonisolated(unsafe) let finish = completionHandler
        Task { @MainActor in
            self.pendingTap = payload
            finish()
        }
    }
}

/// The app delegate every native app uses
/// (`@UIApplicationDelegateAdaptor(WeldAppDelegate.self)`): it makes
/// `PushCenter` the notification delegate and hands it the APNs token.
/// WeldChat subclasses it for PushKit.
open class WeldAppDelegate: NSObject, UIApplicationDelegate {
    open func application(
        _ application: UIApplication,
        didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
    ) -> Bool {
        UNUserNotificationCenter.current().delegate = PushCenter.shared
        return true
    }

    open func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        PushCenter.shared.didRegister(deviceToken: deviceToken)
    }

    open func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
        PushCenter.shared.didFailToRegister(error)
    }

    /// The server's silent push after something was read. iOS wakes the app
    /// for it in the background when the app has the `remote-notification` mode.
    open func application(
        _ application: UIApplication,
        didReceiveRemoteNotification userInfo: [AnyHashable: Any],
        fetchCompletionHandler completionHandler: @escaping (UIBackgroundFetchResult) -> Void
    ) {
        guard let ids = PushPayload(userInfo: userInfo).readNotificationIDs else {
            completionHandler(.noData)
            return
        }
        Task { @MainActor in
            await PushCenter.shared.clearDelivered { $0.notificationID.map(ids.contains) ?? false }
            completionHandler(.newData)
        }
    }
}

/// This install's id for push registrations (`device_tokens.device_id`):
/// made once and kept on the device. A call token uses `<id>:call`.
public enum DeviceIdentity {
    private static let key = "weldsuite.push.deviceId"

    public static var id: String {
        if let stored = UserDefaults.standard.string(forKey: key) { return stored }
        let fresh = UUID().uuidString.lowercased()
        UserDefaults.standard.set(fresh, forKey: key)
        return fresh
    }

    /// `iPhone16,2`, not the marketing name.
    public static var model: String {
        var info = utsname()
        uname(&info)
        return withUnsafeBytes(of: &info.machine) { raw in
            String(decoding: raw.prefix { $0 != 0 }, as: UTF8.self)
        }
    }
}

/// Registers this device's push tokens with the server, in each workspace
/// the person opens (the tokens live in the workspace's database), and
/// removes them from all of those at sign-out.
@MainActor
public final class PushRegistrar {
    private let serverURL: URL
    private let app: AppIdentity
    private let auth: any APIAuth
    private let workspacesKey: String
    /// The workspace the APNs token was last registered in, with that token.
    private var registered: (workspace: String, token: String)?

    init(serverURL: URL, app: AppIdentity, auth: any APIAuth) {
        self.serverURL = serverURL
        self.app = app
        self.auth = auth
        workspacesKey = "weldsuite:push-workspaces:\(storageID(for: serverURL)):\(app.code)"
    }

    /// The workspaces a token was registered in, to remove it from at sign-out.
    private var knownWorkspaces: Set<String> {
        get { Set(UserDefaults.standard.stringArray(forKey: workspacesKey) ?? []) }
        set { UserDefaults.standard.set(Array(newValue), forKey: workspacesKey) }
    }

    /// Register the APNs token in `workspace`, when there is one and it isn't there yet.
    func registerAPNs(in workspace: String) async {
        guard let token = PushCenter.shared.deviceToken else { return }
        if let registered, registered.workspace == workspace, registered.token == token { return }
        if await register(token: token, type: .apns, deviceID: DeviceIdentity.id, in: workspace) {
            registered = (workspace, token)
        }
    }

    /// Register another token of this device in `workspace` (WeldChat's VoIP
    /// call token: `type` `.voip`, `deviceID` `<DeviceIdentity.id>:call`).
    @discardableResult
    public func register(
        token: String,
        type: Components.Schemas.PushTokenRegistration.TokenTypePayload,
        deviceID: String,
        in workspace: String
    ) async -> Bool {
        let body = Components.Schemas.PushTokenRegistration(
            token: token,
            platform: .ios,
            deviceId: deviceID,
            tokenType: type,
            appCode: app.code,
            deviceModel: DeviceIdentity.model,
            osVersion: UIDevice.current.systemVersion,
            appVersion: app.version
        )
        do {
            let output = try await client(workspace: workspace).registerPushToken(body: .json(body))
            guard case .ok = output else { return false }
            knownWorkspaces.insert(workspace)
            return true
        } catch {
            return false
        }
    }

    /// Stop pushes to this device in every workspace it registered in. Runs
    /// before the session's tokens are revoked.
    func unregisterEverywhere() async {
        let deviceID = DeviceIdentity.id
        for workspace in knownWorkspaces {
            _ = try? await client(workspace: workspace).unregisterPushToken(query: .init(deviceId: deviceID))
        }
        knownWorkspaces = []
        registered = nil
    }

    private func client(workspace: String) -> Client {
        let config = APIConfiguration(serverURL: serverURL, appCode: app.code, auth: FixedWorkspaceAuth(base: auth, workspace: workspace))
        return Client(serverURL: config.serverURL, transport: config.transport, middlewares: config.middlewares)
    }
}

/// The session's token with a given workspace, for a call made for a workspace that isn't the active one.
private struct FixedWorkspaceAuth: APIAuth {
    let base: any APIAuth
    let workspace: String

    func token() async -> String? { await base.token() }
    func refreshedToken() async -> String? { await base.refreshedToken() }
    func workspaceID() async -> String? { workspace }
}
