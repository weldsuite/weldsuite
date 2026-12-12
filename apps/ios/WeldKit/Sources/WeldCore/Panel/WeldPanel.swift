import Foundation

/// Where events go: the server's `/config.json` names the project, the collector defaults to the server itself.
public struct PanelSettings: Equatable, Sendable {
    public let token: String
    /// The collector's origin, without a trailing `/`.
    public let collector: String

    public init(token: String, collector: String) {
        self.token = token
        self.collector = collector
    }

    /// The settings from `/config.json`'s `env`: `VITE_WELDPANEL_TOKEN`, and
    /// `VITE_WELDPANEL_HOST` when it is set, else `server`. Nil when the server
    /// names no project (every self-hosted install): then nothing is tracked at all.
    public init?(env: [String: String]?, server: URL) {
        guard let token = env?["VITE_WELDPANEL_TOKEN"]?.trimmingCharacters(in: .whitespacesAndNewlines),
              !token.isEmpty, token.count <= PanelWire.maxToken,
              !token.contains(where: \.isWhitespace)
        else { return nil }
        let host = env?["VITE_WELDPANEL_HOST"]?.trimmingCharacters(in: .whitespacesAndNewlines)
        var collector = host.flatMap { $0.hasPrefix("https://") || $0.hasPrefix("http://") ? $0 : nil } ?? server.absoluteString
        while collector.hasSuffix("/") { collector.removeLast() }
        guard URL(string: collector + "/e") != nil else { return nil }
        self.init(token: token, collector: collector)
    }
}

/// The app, sent on every event as `$app_id`, `$app_version` and `$app_build`.
public struct PanelApp: Equatable, Sendable {
    public let id: String
    public let version: String?
    public let build: String?

    public init(id: String, version: String?, build: String?) {
        self.id = id
        self.version = version
        self.build = build
    }
}

/// The device, sent on every event (`$os`, `$device_type`, …). Sizes in points.
public struct PanelDevice: Equatable, Sendable {
    public var os: String
    public var osVersion: String?
    /// `mobile` or `tablet`.
    public var deviceType: String?
    public var deviceModel: String?
    /// BCP 47, `nl-NL`.
    public var locale: String?
    public var screenWidth: Int?
    public var screenHeight: Int?
    public var windowWidth: Int?

    public init(
        os: String,
        osVersion: String? = nil,
        deviceType: String? = nil,
        deviceModel: String? = nil,
        locale: String? = nil,
        screenWidth: Int? = nil,
        screenHeight: Int? = nil,
        windowWidth: Int? = nil
    ) {
        self.os = os
        self.osVersion = osVersion
        self.deviceType = deviceType
        self.deviceModel = deviceModel
        self.locale = locale
        self.screenWidth = screenWidth
        self.screenHeight = screenHeight
        self.windowWidth = windowWidth
    }
}

/// Who is signed in: the OIDC subject (the web platform's user id too), and the profile's email and name.
public struct PanelPerson: Equatable, Sendable {
    public let id: String
    public let email: String?
    public let name: String?

    public init(id: String, email: String?, name: String?) {
        self.id = id
        self.email = email
        self.name = name
    }
}

/// The workspace the person is in: `workspaces.id` (`ws_…`) and its name.
public struct PanelWorkspace: Equatable, Sendable {
    public let id: String
    public let name: String

    public init(id: String, name: String) {
        self.id = id
        self.name = name
    }
}

/// Sends a request body; returns the HTTP status, throws when there is no answer.
public protocol PanelTransport: Sendable {
    func post(_ url: URL, body: Data) async throws -> Int
}

/// Where the ids are kept while someone is signed in (`Cache` in the app).
public protocol PanelStore {
    func string(for key: String) -> String?
    func set(_ string: String, for key: String)
    func remove(_ key: String)
}

extension Cache: PanelStore {}

/// A pending timer.
@MainActor
public protocol PanelTimer {
    func cancel()
}

/// Runs an action after a delay: `Task.sleep` in the app, a hand-driven clock in the tests.
@MainActor
public protocol PanelScheduler {
    func after(milliseconds: Int, _ action: @escaping @MainActor () -> Void) -> PanelTimer
}

/// WeldPanel product analytics for the native apps: screens, the app going to
/// the foreground and background, custom events, the signed-in person and
/// their workspace. A client of `@weldsuite/panel-react-native`'s wire format,
/// kept small: no session recordings, no autocapture, nothing typed or shown
/// in the app.
///
/// Consent follows the session: while someone is signed in, the client keeps
/// an anonymous id, a session id and the user id (in `store`, under
/// `weldpanel:<token>`) and sends them; signed out, it deletes them and sends
/// screens without any id (the collector counts those with a daily-rotating
/// hash). Events are batched and sent to `POST {collector}/e` every
/// `flushInterval` milliseconds or `flushAt` events, and when the app goes to
/// the background; a failed send is retried with back-off.
///
/// Built by `AppEnvironment` only when the server names a project
/// (`PanelSettings(env:server:)`).
@MainActor
public final class WeldPanel {
    /// Send as soon as this many events wait…
    public nonisolated static let defaultFlushAt = 20
    /// …or at the latest this long after one was queued (milliseconds).
    public nonisolated static let defaultFlushInterval = 10_000
    /// Events kept waiting (offline) at most; the oldest go first.
    nonisolated static let maxQueue = 1000
    /// Profile and group operations kept waiting at most, each.
    nonisolated static let maxPendingOps = 500
    /// The first retry waits this long, each next one twice as long, up to `retryMax` (milliseconds).
    nonisolated static let retryBase = 1000
    nonisolated static let retryMax = 60_000
    /// A session ends after 30 minutes without events.
    nonisolated static let sessionTimeout: Int64 = 30 * 60 * 1000
    public nonisolated static let workspaceGroup = "workspace"
    public nonisolated static let signedInEvent = "Signed in"
    public nonisolated static let signedOutEvent = "Signed out"

    private let settings: PanelSettings
    private let app: PanelApp
    private let device: @MainActor () -> PanelDevice?
    private let store: PanelStore
    private let transport: PanelTransport
    private let scheduler: PanelScheduler
    private let clock: () -> Int64
    private let newID: () -> String
    private let flushAt: Int
    private let flushInterval: Int
    private let endpoint: URL
    private let stateKey: String

    /// The ids; non-nil exactly while there is consent (someone is signed in).
    private var ids: Ids?
    /// Group type → key: carried on consented events as `$group_<type>`.
    private var memberships: [String: String] = [:]
    private var screenName: String?
    private var foreground: Bool
    private var queue: [QueuedEvent] = []
    private var people: [QueuedOp] = []
    private var groupOps: [QueuedOp] = []
    private var timer: PanelTimer?
    private var retry: PanelTimer?
    private var backoff = 0
    private var draining: Task<Void, Never>?
    /// What was last sent to the profile and the workspace group, so an unchanged session sends nothing again.
    private var profileSent: PanelPerson?
    private var workspaceSent: PanelWorkspace?
    /// A sign-in just completed: "Signed in" goes out once the person is identified.
    private var signInPending = false

    public init(
        settings: PanelSettings,
        app: PanelApp,
        device: @escaping @MainActor () -> PanelDevice?,
        store: PanelStore,
        transport: PanelTransport,
        scheduler: PanelScheduler? = nil,
        foreground: Bool,
        clock: @escaping () -> Int64 = { Int64((Date().timeIntervalSince1970 * 1000).rounded()) },
        newID: @escaping () -> String = { UUID().uuidString.lowercased() },
        flushAt: Int = WeldPanel.defaultFlushAt,
        flushInterval: Int = WeldPanel.defaultFlushInterval
    ) {
        self.settings = settings
        self.app = app
        self.device = device
        self.store = store
        self.transport = transport
        self.scheduler = scheduler ?? TaskPanelScheduler()
        self.foreground = foreground
        self.clock = clock
        self.newID = newID
        self.flushAt = flushAt
        self.flushInterval = flushInterval
        endpoint = URL(string: settings.collector + "/e") ?? URL(string: "https://invalid.invalid/e")!
        stateKey = "weldpanel:\(settings.token)"
        restore()
        if foreground { emit(PanelWire.appOpened) }
    }

    /// The user id once identified, else the anonymous id; nil without consent.
    public var distinctID: String? { ids.map { $0.userID ?? $0.anonID } }

    public var sessionID: String? { ids?.sessionID }

    // MARK: What the app calls

    /// The person is on this screen now: a route's name (`invoice`), never a record's name or id.
    public func screen(_ name: String) {
        let clean = PanelWire.cut(name.trimmingCharacters(in: .whitespacesAndNewlines), to: PanelWire.maxScreen)
        guard !clean.isEmpty else { return }
        screenName = clean
        emit(PanelWire.screen)
    }

    /// A custom event: a name like `Invoice sent`, flat properties (strings, numbers, booleans, nil).
    public func track(_ name: String, _ props: [String: PanelProperty?] = [:]) {
        let clean = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard PanelWire.isCustomEventName(clean) else { return }
        emit(clean, PanelWire.cleanProps(props))
    }

    /// Follows the session (`AppEnvironment.state`): signed in, consent is
    /// granted and the person identified, with their workspace as group
    /// `workspace`; signed out, everything stored goes.
    public func sessionChanged(_ state: SessionState) {
        switch state {
        case let .ready(person, workspace, _):
            signedIn(person.panel, PanelWorkspace(id: workspace.id, name: workspace.name))
        case let .choosingWorkspace(person, _, _):
            signedIn(person.panel, nil)
        case .signedOut:
            signedOut()
        case .booting, .serverUnavailable, .updateRequired:
            break
        }
    }

    /// A sign-in just completed: "Signed in" is sent once the person is
    /// identified, straight away when the session got there first.
    public func signInCompleted() {
        if ids?.userID != nil { emit(Self.signedInEvent) } else { signInPending = true }
    }

    /// Someone is signed in (and in `workspace`, if any): grant, identify, profile and group, each only when it changed.
    public func signedIn(_ person: PanelPerson, _ workspace: PanelWorkspace?) {
        grantConsent()
        identify(person.id)
        guard ids?.userID != nil else { return }
        if profileSent != person {
            var profile: [String: PanelProperty?] = [:]
            if let email = person.email { profile["email"] = PanelProperty.string(email) }
            if let name = person.name { profile["name"] = PanelProperty.string(name) }
            setProfile(profile)
            profileSent = person
        }
        if let workspace {
            if workspaceSent != workspace {
                group(Self.workspaceGroup, key: workspace.id, ["name": .string(workspace.name)])
                workspaceSent = workspace
            }
        } else {
            if !memberships.isEmpty { resetGroups() }
            workspaceSent = nil
        }
        if signInPending {
            signInPending = false
            emit(Self.signedInEvent)
        }
    }

    /// Signed out: forget the person, their workspace and the ids, and send what is waiting.
    public func signedOut() {
        memberships = [:]
        profileSent = nil
        workspaceSent = nil
        signInPending = false
        revokeConsent()
    }

    public func onForeground() {
        guard !foreground else { return }
        foreground = true
        emit(PanelWire.appOpened)
    }

    /// The app may not come back: send what is waiting now. The send, to wait for in a background task.
    @discardableResult
    public func onBackground() -> Task<Void, Never>? {
        guard foreground else { return nil }
        foreground = false
        emit(PanelWire.appBackgrounded)
        return flush()
    }

    /// Send what is waiting now.
    @discardableResult
    public func flush() -> Task<Void, Never> {
        if let draining { return draining }
        timer?.cancel()
        timer = nil
        retry?.cancel()
        retry = nil
        let task = Task { await self.drain() }
        draining = task
        return task
    }

    /// Waits for the send in flight, if any (for the tests).
    func idle() async {
        while let sending = draining { await sending.value }
    }

    // MARK: Consent, identity, profile, groups

    /// Keep and send an anonymous id and a session from now on.
    public func grantConsent() {
        guard ids == nil else { return }
        ids = newIDs()
        save()
    }

    /// Delete what is stored and send without ids from now on; what was collected with consent still leaves as it was.
    public func revokeConsent() {
        let had = ids != nil
        ids = nil
        people.removeAll()
        store.remove(stateKey)
        if had, !queue.isEmpty { flush() }
    }

    /// Who the person is: links the anonymous id to them and adds `user_id` to every later event. Needs consent.
    public func identify(_ userID: String) {
        guard let id = PanelWire.cleanUserID(userID), let current = ids, current.userID != id else { return }
        var base = current
        if current.userID != nil {
            // Someone else was signed in on this phone: don't join their history to this person.
            memberships = [:]
            workspaceSent = nil
            base = newIDs()
        }
        base.userID = id
        ids = base
        profileSent = nil
        save()
        emit(PanelWire.identify)
    }

    /// Forget the user id and groups, and start a new anonymous id and session.
    public func reset() {
        memberships = [:]
        profileSent = nil
        workspaceSent = nil
        if ids != nil { ids = newIDs() }
        save()
    }

    /// `people.set`: the identified person's profile (`email` and `name` are the profile's own).
    public func setProfile(_ props: [String: PanelProperty?]) {
        guard let userID = ids?.userID else { return }
        let clean = PanelWire.profileProps(props)
        guard !clean.isEmpty else { return }
        people.append(QueuedOp(PanelObject([
            ("op", .string("set")),
            ("user_id", .string(userID)),
            ("ts", .string(PanelWire.isoTime(clock()))),
            ("props", .object(clean)),
        ])))
        if people.count > Self.maxPendingOps { people.removeFirst() }
        schedule()
    }

    /// The person belongs to this group: later events carry `$group_<type>`, and the group's profile gets `props`. Needs consent.
    public func group(_ type: String, key: String, _ props: [String: PanelProperty?] = [:]) {
        guard ids != nil, PanelWire.isGroupType(type), let cleanKey = PanelWire.cleanGroupKey(key) else { return }
        memberships[type] = cleanKey
        save()
        groupOps.append(QueuedOp(PanelObject([
            ("op", .string("set")),
            ("type", .string(type)),
            ("key", .string(cleanKey)),
            ("props", .object(PanelWire.profileProps(props))),
        ])))
        if groupOps.count > Self.maxPendingOps { groupOps.removeFirst() }
        schedule()
    }

    public func resetGroups() {
        memberships = [:]
        save()
    }

    // MARK: Events

    private func emit(_ name: String, _ own: PanelObject = PanelObject()) {
        let now = clock()
        let info = device()
        var event = PanelObject()
        event["event_id"] = .string(newID())
        event["name"] = .string(name)
        event["ts"] = .string(PanelWire.isoTime(now))
        if let current = ids {
            let touched = touch(current, now: now)
            ids = touched
            event["anon_id"] = .string(touched.anonID)
            event["session_id"] = .string(touched.sessionID)
            if let userID = touched.userID { event["user_id"] = .string(userID) }
        }
        event["url"] = .string(PanelWire.screenURL(appID: app.id, screen: screenName))
        if let screenName { event["title"] = .string(screenName) }
        if let width = info?.windowWidth { event["viewport_w"] = .int(Int64(min(max(width, 0), 20_000))) }
        let props = PanelWire.mergeProps([own, groupProps(), deviceProps(info)])
        if !props.isEmpty { event["props"] = .object(props) }
        queue.append(QueuedEvent(event, consent: ids != nil))
        if queue.count > Self.maxQueue { queue.removeFirst(queue.count - Self.maxQueue) }
        if ids != nil { save() }
        if queue.count >= flushAt, retry == nil { flush() } else { schedule() }
    }

    private func groupProps() -> PanelObject {
        // Memberships tie events together across people: only sent with consent, like the ids.
        var props = PanelObject()
        guard ids != nil else { return props }
        for type in memberships.keys.sorted() { props["$group_\(type)"] = .string(memberships[type]!) }
        return props
    }

    private func deviceProps(_ device: PanelDevice?) -> PanelObject {
        var props = PanelObject()
        func text(_ key: String, _ value: String?) {
            guard let value, !value.isEmpty else { return }
            props[key] = .string(PanelWire.cut(value, to: PanelWire.maxString))
        }
        text("$screen_name", screenName)
        text("$os", device?.os)
        text("$os_version", device?.osVersion)
        text("$device_type", device?.deviceType)
        text("$device_model", device?.deviceModel)
        text("$app_id", app.id)
        text("$app_version", app.version)
        text("$app_build", app.build)
        if let width = device?.screenWidth, let height = device?.screenHeight {
            props["$screen_width"] = .int(Int64(width))
            props["$screen_height"] = .int(Int64(height))
        }
        text("$locale", device?.locale)
        return props
    }

    // MARK: Sending

    /// A flush in `flushInterval`, unless one (or a retry) is already due.
    private func schedule() {
        guard timer == nil, retry == nil, !queue.isEmpty else { return }
        timer = scheduler.after(milliseconds: flushInterval) { [weak self] in
            self?.timer = nil
            self?.flush()
        }
    }

    /// Sends the queue one batch at a time, oldest first, until it is empty or a send fails.
    private func drain() async {
        defer { draining = nil }
        while let plan = nextBatch(
            token: settings.token,
            events: queue,
            people: people,
            groups: groupOps,
            sentAt: PanelWire.isoTime(clock())
        ) {
            let outcome: Outcome
            if let body = plan.body { outcome = await post(body) } else { outcome = .refused }
            if outcome == .retry {
                backoff = backoff == 0 ? Self.retryBase : min(backoff * 2, Self.retryMax)
                retry = scheduler.after(milliseconds: backoff) { [weak self] in
                    self?.retry = nil
                    self?.flush()
                }
                return
            }
            backoff = 0
            // The queues may have changed while the batch was in flight: take out exactly what it carried.
            let events = Set(plan.events.map(ObjectIdentifier.init))
            let ops = Set((plan.people + plan.groups).map(ObjectIdentifier.init))
            queue.removeAll { events.contains(ObjectIdentifier($0)) }
            people.removeAll { ops.contains(ObjectIdentifier($0)) }
            groupOps.removeAll { ops.contains(ObjectIdentifier($0)) }
        }
    }

    private func post(_ body: String) async -> Outcome {
        do {
            let status = try await transport.post(endpoint, body: Data(body.utf8))
            switch status {
            case 200..<300: return .sent
            // Busy or broken: try again later. Any other answer won't change on a retry.
            case 408, 429, 500...: return .retry
            default: return .refused
            }
        } catch {
            return .retry
        }
    }

    // MARK: Storage

    /// Rolls the session after `sessionTimeout` of silence and records this event's time.
    private func touch(_ current: Ids, now: Int64) -> Ids {
        var touched = current
        if now - current.lastEventAt > Self.sessionTimeout { touched.sessionID = "s_\(newID())" }
        touched.lastEventAt = now
        return touched
    }

    private func newIDs() -> Ids {
        Ids(anonID: "a_\(newID())", sessionID: "s_\(newID())", lastEventAt: clock(), userID: nil)
    }

    /// The stored ids and groups, kept while someone was signed in.
    private func restore() {
        guard let text = store.string(for: stateKey) else { return }
        guard let record = (try? JSONSerialization.jsonObject(with: Data(text.utf8))) as? [String: Any],
              let anon = record["anonId"] as? String,
              let session = record["sessionId"] as? String,
              let last = (record["lastEventAt"] as? NSNumber)?.int64Value
        else {
            store.remove(stateKey)
            return
        }
        ids = Ids(anonID: anon, sessionID: session, lastEventAt: last, userID: PanelWire.cleanUserID(record["userId"] as? String))
        for (type, key) in record["groups"] as? [String: Any] ?? [:] {
            if PanelWire.isGroupType(type), let clean = PanelWire.cleanGroupKey(key as? String) { memberships[type] = clean }
        }
    }

    /// Writes the ids and groups: only with consent.
    private func save() {
        guard let current = ids else { return }
        var groups = PanelObject()
        for type in memberships.keys.sorted() { groups[type] = .string(memberships[type]!) }
        var record = PanelObject([
            ("anonId", .string(current.anonID)),
            ("sessionId", .string(current.sessionID)),
            ("lastEventAt", .int(current.lastEventAt)),
            ("granted", .bool(true)),
        ])
        if let userID = current.userID { record["userId"] = .string(userID) }
        record["groups"] = .object(groups)
        store.set(record.text, for: stateKey)
    }

    private enum Outcome { case sent, refused, retry }

    private struct Ids {
        var anonID: String
        var sessionID: String
        var lastEventAt: Int64
        var userID: String?
    }
}

private extension Person {
    var panel: PanelPerson { PanelPerson(id: id, email: email, name: name) }
}

/// Timers on `Task.sleep`.
public struct TaskPanelScheduler: PanelScheduler {
    public init() {}

    public func after(milliseconds: Int, _ action: @escaping @MainActor () -> Void) -> PanelTimer {
        TaskTimer(task: Task { @MainActor in
            try? await Task.sleep(nanoseconds: UInt64(max(milliseconds, 0)) * 1_000_000)
            if !Task.isCancelled { action() }
        })
    }

    private struct TaskTimer: PanelTimer {
        let task: Task<Void, Never>
        func cancel() { task.cancel() }
    }
}

/// A route as a screen name: its enum case, in kebab case
/// (`Route.invoiceDetail(id)` → `invoice-detail`), or for a struct its type's
/// name without `Route` (`ItemRoute` → `item`). Never a value: only the case
/// label or the type is read.
public func panelScreenName(of route: Any) -> String {
    let mirror = Mirror(reflecting: route)
    var name: String?
    if mirror.displayStyle == .enum {
        if let label = mirror.children.first?.label {
            name = label
        } else if !(route is CustomStringConvertible || route is CustomDebugStringConvertible || route is TextOutputStreamable) {
            // A case without values prints as its name.
            name = String(describing: route)
        }
    }
    if let found = name, !isIdentifier(found) { name = nil }
    if name == nil {
        var typeName = String(describing: type(of: route))
        if let generic = typeName.firstIndex(of: "<") { typeName = String(typeName[..<generic]) }
        if typeName.hasSuffix("Route"), typeName.count > "Route".count { typeName.removeLast("Route".count) }
        name = typeName
    }
    return kebabCase(name ?? "screen")
}

private func isIdentifier(_ text: String) -> Bool {
    guard let first = text.unicodeScalars.first, !("0"..."9").contains(first) else { return false }
    return text.unicodeScalars.allSatisfy { ("a"..."z").contains($0) || ("A"..."Z").contains($0) || ("0"..."9").contains($0) || $0 == "_" }
}

/// `invoiceDetail` → `invoice-detail`, `HTMLView` → `html-view`, `new_item` → `new-item`.
func kebabCase(_ name: String) -> String {
    let chars = Array(name)
    var out = ""
    for (index, char) in chars.enumerated() {
        if char == "_" {
            if !out.isEmpty, !out.hasSuffix("-") { out += "-" }
            continue
        }
        if char.isUppercase, index > 0 {
            let previous = chars[index - 1]
            let nextIsLower = index + 1 < chars.count && chars[index + 1].isLowercase
            if previous.isLowercase || previous.isNumber || (previous.isUppercase && nextIsLower) {
                if !out.isEmpty, !out.hasSuffix("-") { out += "-" }
            }
        }
        out += char.lowercased()
    }
    while out.hasSuffix("-") { out.removeLast() }
    return out
}
