import XCTest
@testable import WeldCore

/// WeldPanel against `apps/mobile-shared/panel/contract.json`, the file the
/// Android client and the collector's schema are tested against too.
@MainActor
final class PanelTests: XCTestCase {
    private let contract = loadContract()
    private var scenario: [String: Any] { contract["scenario"] as! [String: Any] }

    // MARK: The shared contract

    func testTheValidatorsAcceptAndRefuseWhatTheCollectorDoes() {
        let cases = contract["cases"] as! [String: Any]
        check(cases, "eventNames", PanelWire.isCustomEventName)
        check(cases, "eventKeys", PanelWire.isEventKey)
        check(cases, "profileKeys", PanelWire.isProfileKey)
        check(cases, "userIds") { PanelWire.cleanUserID($0) == $0 }
        check(cases, "groupTypes", PanelWire.isGroupType)
    }

    func testTheLimitsAndNamesAreTheCollectors() {
        let limits = contract["limits"] as! [String: Int]
        XCTAssertEqual(limits["maxEventsPerBatch"], PanelWire.maxEventsPerBatch)
        XCTAssertEqual(limits["maxBatchBytes"], PanelWire.maxBatchBytes)
        XCTAssertEqual(limits["maxProperties"], PanelWire.maxProperties)
        XCTAssertEqual(limits["maxString"], PanelWire.maxString)
        XCTAssertEqual(limits["maxTitle"], PanelWire.maxTitle)
        XCTAssertEqual(limits["maxId"], PanelWire.maxID)
        XCTAssertEqual(limits["maxPeopleOpsPerBatch"], PanelWire.maxPeopleOpsPerBatch)
        XCTAssertEqual(limits["maxGroupOpsPerBatch"], PanelWire.maxGroupOpsPerBatch)
        XCTAssertEqual(limits["maxGroupKey"], PanelWire.maxGroupKey)
        XCTAssertEqual(limits["maxToken"], PanelWire.maxToken)
        XCTAssertEqual(contract["lib"] as? String, PanelWire.lib)
        XCTAssertEqual(contract["libVersion"] as? String, PanelWire.libVersion)
        XCTAssertEqual(
            Set(contract["systemEvents"] as! [String]),
            [PanelWire.screen, PanelWire.identify, PanelWire.appOpened, PanelWire.appBackgrounded]
        )
    }

    func testTheScenarioSendsTheContractsBatches() async {
        let device = scenario["device"] as! [String: Any]
        let person = scenario["person"] as! [String: String]
        let workspace = scenario["workspace"] as! [String: String]
        let h = harness(os: device["os"] as! String)
        let panel = h.panel

        panel.screen("sign-in")
        await panel.flush().value
        panel.signInCompleted()
        panel.signedIn(
            PanelPerson(id: person["id"]!, email: person["email"], name: person["name"]),
            PanelWorkspace(id: workspace["id"]!, name: workspace["name"]!)
        )
        panel.screen("invoice/:id")
        panel.track("Invoice sent", ["channel": "email", "lines": 3, "draft": false, "note": nil])
        panel.onBackground()
        await panel.idle()
        panel.onForeground()
        panel.track(WeldPanel.signedOutEvent)
        panel.signedOut()
        await panel.idle()
        panel.screen("sign-in")
        await panel.flush().value

        let expected = (contract["batches"] as! [Any]).map(canonical)
        XCTAssertEqual(h.transport.sent.map { canonical(placeholders($0)) }, expected)
        // One person from sign-in to sign-out; nothing of them before or after.
        let anon = Set(h.transport.sent.dropFirst().prefix(2).flatMap(events).compactMap { $0["anon_id"] as? String })
        XCTAssertEqual(anon.count, 1)
        XCTAssertTrue(anon.first?.hasPrefix("a_") == true)
        XCTAssertNil(h.store.string(for: stateKey))
    }

    // MARK: No project, no tracking

    func testNoTokenMeansNoClient() {
        let server = URL(string: serverOrigin)!
        XCTAssertNil(PanelSettings(env: nil, server: server))
        XCTAssertNil(PanelSettings(env: [:], server: server))
        XCTAssertNil(PanelSettings(env: ["VITE_WELDPANEL_TOKEN": "  "], server: server))
        XCTAssertNil(PanelSettings(env: ["VITE_WELDPANEL_HOST": "https://collector.example"], server: server))
        XCTAssertNil(PanelSettings(env: ["VITE_WELDPANEL_TOKEN": "wpk_" + String(repeating: "x", count: 80)], server: server))
    }

    func testEventsGoToTheServerUnlessACollectorIsNamed() {
        let server = URL(string: serverOrigin)!
        XCTAssertEqual(
            PanelSettings(env: ["VITE_WELDPANEL_TOKEN": " \(token) "], server: URL(string: serverOrigin + "/")!),
            PanelSettings(token: token, collector: serverOrigin)
        )
        XCTAssertEqual(
            PanelSettings(env: ["VITE_WELDPANEL_TOKEN": token, "VITE_WELDPANEL_HOST": "https://collector.example//"], server: server),
            PanelSettings(token: token, collector: "https://collector.example")
        )
        XCTAssertEqual(
            PanelSettings(env: ["VITE_WELDPANEL_TOKEN": token, "VITE_WELDPANEL_HOST": "collector.example"], server: server),
            PanelSettings(token: token, collector: serverOrigin)
        )
    }

    // MARK: Batching and retries

    func testEventsWaitForTheIntervalOrGoAtOnceWhenEnoughAreWaiting() async {
        let h = harness(foreground: false)
        h.panel.track("One")
        await h.panel.idle()
        XCTAssertTrue(h.transport.sent.isEmpty)
        h.scheduler.advance(by: WeldPanel.defaultFlushInterval + 1)
        await h.panel.idle()
        XCTAssertEqual(h.transport.sent.map(names), [["One"]])

        for _ in 0..<WeldPanel.defaultFlushAt { h.panel.track("Many") }
        await h.panel.idle()
        XCTAssertEqual(h.transport.sent.last.map(names)?.count, WeldPanel.defaultFlushAt)
    }

    func testABatchHoldsAtMost100EventsAnd64KiB() async {
        let h = harness(foreground: false, flushAt: 10_000)
        for _ in 0..<150 { h.panel.track("Small") }
        await h.panel.flush().value
        XCTAssertEqual(h.transport.sent.map { events($0).count }, [100, 50])

        let big = PanelProperty.string(String(repeating: "x", count: PanelWire.maxString))
        var props: [String: PanelProperty?] = [:]
        for i in 1...10 { props["p\(i)"] = big }
        for _ in 0..<60 { h.panel.track("Big", props) }
        await h.panel.flush().value
        let bigBatches = h.transport.sent.dropFirst(2)
        XCTAssertGreaterThan(bigBatches.count, 1)
        XCTAssertEqual(bigBatches.map { events($0).count }.reduce(0, +), 60)
        for body in h.transport.bodies.dropFirst(2) { XCTAssertLessThanOrEqual(body.count, PanelWire.maxBatchBytes) }
    }

    func testAFailedSendIsRetriedWithBackOffARefusedOneDropped() async {
        let h = harness(foreground: false)
        h.transport.answer([.status(503), .offline, .status(200)])
        h.panel.track("Kept")
        await h.panel.flush().value
        XCTAssertEqual(h.transport.attempts.count, 1)
        h.scheduler.advance(by: WeldPanel.retryBase + 1)
        await h.panel.idle()
        XCTAssertEqual(h.transport.attempts.count, 2)
        // The second wait is twice as long.
        h.scheduler.advance(by: WeldPanel.retryBase + 1)
        await h.panel.idle()
        XCTAssertEqual(h.transport.attempts.count, 2)
        h.scheduler.advance(by: WeldPanel.retryBase)
        await h.panel.idle()
        XCTAssertEqual(h.transport.attempts.count, 3)
        // The same event each time, so the collector counts it once.
        XCTAssertEqual(Set(h.transport.attempts.flatMap(events).compactMap { $0["event_id"] as? String }).count, 1)

        h.transport.answer([.status(400)])
        h.panel.track("Refused")
        await h.panel.flush().value
        h.scheduler.advance(by: WeldPanel.retryMax * 2)
        await h.panel.idle()
        XCTAssertEqual(h.transport.sent.flatMap(names), ["Kept"])
        XCTAssertEqual(h.transport.attempts.count, 4)
    }

    func testGoingToTheBackgroundSendsWhatIsWaiting() async {
        let h = harness()
        h.panel.screen("home")
        await h.panel.onBackground()?.value
        XCTAssertEqual(h.transport.sent.map(names), [[PanelWire.appOpened, PanelWire.screen, PanelWire.appBackgrounded]])
        // Only once per trip to the background.
        XCTAssertNil(h.panel.onBackground())
        h.panel.onForeground()
        h.panel.onForeground()
        await h.panel.flush().value
        XCTAssertEqual(h.transport.sent.last.map(names), [PanelWire.appOpened])
    }

    // MARK: Identify and reset

    func testNobodyIsIdentifiedWithoutConsent() async {
        let h = harness(foreground: false)
        h.panel.identify("user-1")
        h.panel.setProfile(["email": "a@b.co"])
        h.panel.group("workspace", key: "ws_1")
        h.panel.track("Anonymous")
        await h.panel.flush().value
        XCTAssertEqual(h.transport.sent.count, 1)
        let batch = h.transport.sent[0]
        XCTAssertEqual(batch["consent"] as? Bool, false)
        XCTAssertEqual(names(batch), ["Anonymous"])
        let event = events(batch)[0]
        XCTAssertNil(event["anon_id"] ?? event["session_id"] ?? event["user_id"])
        XCTAssertNil(batch["people"] ?? batch["groups"])
        XCTAssertNil(h.panel.distinctID)
        XCTAssertNil(h.store.string(for: stateKey))
    }

    func testIdentifyLinksTheAnonymousIDToThePersonAndAnotherPersonStartsOver() async {
        let h = harness(foreground: false)
        h.panel.grantConsent()
        let anonymous = h.panel.distinctID
        XCTAssertNotNil(anonymous)
        h.panel.identify("user-1")
        h.panel.identify("user-1")
        XCTAssertEqual(h.panel.distinctID, "user-1")
        h.panel.identify("user-2")
        await h.panel.flush().value
        let identifies = events(h.transport.sent[0])
        XCTAssertEqual(identifies.map { $0["user_id"] as? String }, ["user-1", "user-2"])
        XCTAssertEqual(identifies[0]["anon_id"] as? String, anonymous)
        XCTAssertNotEqual(identifies[0]["anon_id"] as? String, identifies[1]["anon_id"] as? String)
    }

    func testResetForgetsThePersonButKeepsConsentSignOutForgetsEverything() async {
        let h = harness(foreground: false)
        h.panel.signedIn(PanelPerson(id: "user-1", email: "a@b.co", name: "Ann"), PanelWorkspace(id: "ws_1", name: "Acme"))
        let before = h.panel.distinctID
        h.panel.reset()
        XCTAssertNotNil(h.panel.distinctID)
        XCTAssertNotEqual(h.panel.distinctID, before)
        h.panel.track("After reset")

        h.panel.signedOut()
        XCTAssertNil(h.panel.distinctID)
        XCTAssertNil(h.store.string(for: stateKey))
        h.panel.track("Signed out later")
        await h.panel.idle()
        await h.panel.flush().value
        let all = h.transport.sent.flatMap(events)
        let afterReset = all.first { $0["name"] as? String == "After reset" }!
        XCTAssertNil(afterReset["user_id"])
        XCTAssertNil((afterReset["props"] as? [String: Any])?["$group_workspace"])
        let later = all.first { $0["name"] as? String == "Signed out later" }!
        XCTAssertNil(later["anon_id"] ?? later["user_id"])
    }

    func testTheSessionFollowsTheAppsStateSendingTheProfileAndWorkspaceOnce() async {
        let h = harness(foreground: false)
        let person = Person(id: "user-1", name: "Ann", email: "a@b.co")
        let acme = WorkspaceRef(id: "ws_1", name: "Acme", slug: "acme")
        let other = WorkspaceRef(id: "ws_2", name: "Other", slug: "other")
        h.panel.sessionChanged(.choosingWorkspace(person: person, loading: true, workspaces: []))
        h.panel.sessionChanged(.ready(person: person, workspace: acme, workspaces: [acme]))
        h.panel.sessionChanged(.ready(person: person, workspace: acme, workspaces: [acme, other]))
        h.panel.sessionChanged(.ready(person: person, workspace: other, workspaces: [acme, other]))
        h.panel.track("In other")
        await h.panel.flush().value
        XCTAssertEqual(h.transport.sent.count, 1)
        let batch = h.transport.sent[0]
        XCTAssertEqual((batch["people"] as? [Any])?.count, 1)
        XCTAssertEqual((batch["groups"] as? [[String: Any]])?.map { $0["key"] as? String }, ["ws_1", "ws_2"])
        XCTAssertEqual(names(batch), [PanelWire.identify, "In other"])
        XCTAssertEqual((events(batch).last?["props"] as? [String: Any])?["$group_workspace"] as? String, "ws_2")
        XCTAssertEqual(h.panel.distinctID, "user-1")

        h.panel.sessionChanged(.signedOut)
        XCTAssertNil(h.panel.distinctID)
        XCTAssertNil(h.store.string(for: stateKey))
    }

    func testSignedInGoesOutOnceAfterIdentifyWhicheverOfSignInAndSessionComesFirst() async {
        let person = PanelPerson(id: "user-1", email: nil, name: nil)
        let workspace = PanelWorkspace(id: "ws_1", name: "Acme")
        for sessionFirst in [false, true] {
            let h = harness(foreground: false)
            if sessionFirst {
                h.panel.signedIn(person, workspace)
                h.panel.signInCompleted()
            } else {
                h.panel.signInCompleted()
                h.panel.signedIn(person, workspace)
            }
            h.panel.signedIn(person, workspace)
            await h.panel.flush().value
            XCTAssertEqual(h.transport.sent.map(names), [[PanelWire.identify, WeldPanel.signedInEvent]])
        }
    }

    func testASignedInPersonKeepsTheirIDsAcrossLaunches() async {
        let first = harness(foreground: false)
        first.panel.signedIn(PanelPerson(id: "user-1", email: nil, name: nil), PanelWorkspace(id: "ws_1", name: "Acme"))
        let anonymous = first.panel.distinctID
        let second = harness(foreground: true, store: first.store)
        XCTAssertEqual(second.panel.distinctID, anonymous)
        await second.panel.flush().value
        let opened = events(second.transport.sent[0])[0]
        XCTAssertEqual(opened["user_id"] as? String, "user-1")
        XCTAssertEqual((opened["props"] as? [String: Any])?["$group_workspace"] as? String, "ws_1")
    }

    func testCustomEventsKeepOnlyWhatTheCollectorTakes() async {
        let h = harness(foreground: false)
        h.panel.track("$screen")
        h.panel.track("not ok!")
        h.panel.track(" Kept ", [
            "ok": 1, "nan": .double(.nan), "bad key": 1, "$os": "forged",
            "long": .string(String(repeating: "y", count: 3000)),
        ])
        await h.panel.flush().value
        let event = events(h.transport.sent[0])
        XCTAssertEqual(event.count, 1)
        XCTAssertEqual(event[0]["name"] as? String, "Kept")
        let props = event[0]["props"] as! [String: Any]
        XCTAssertEqual(props["ok"] as? Int, 1)
        XCTAssertNil(props["nan"] ?? props["bad key"])
        XCTAssertEqual(props["$os"] as? String, "ios-test")
        XCTAssertEqual((props["long"] as? String)?.count, PanelWire.maxString)
    }

    // MARK: Screens and the JSON

    func testRoutesAreNamedByTheirCaseNeverTheirValues() {
        XCTAssertEqual(panelScreenName(of: TestRoute.invoiceDetail(id: "inv_secret")), "invoice-detail")
        XCTAssertEqual(panelScreenName(of: TestRoute.settings), "settings")
        XCTAssertEqual(panelScreenName(of: TestRoute.newHTMLItem("Acme")), "new-html-item")
        XCTAssertEqual(panelScreenName(of: DescribedRoute.secret), "described")
        XCTAssertEqual(panelScreenName(of: ItemRoute(id: "itm_secret")), "item")
        XCTAssertEqual(kebabCase("snake_case_name"), "snake-case-name")
    }

    func testAScreensURLIsTheReactNativeSDKs() {
        XCTAssertEqual(PanelWire.screenURL(appID: "com.acme.shop", screen: nil), "app://com.acme.shop/")
        XCTAssertEqual(PanelWire.screenURL(appID: "com.acme.shop", screen: "invoice/:id"), "app://com.acme.shop/invoice/:id")
        XCTAssertEqual(PanelWire.screenURL(appID: "", screen: " Product \t Detail #? "), "app://app/Product-Detail-%23%3F")
        XCTAssertEqual(PanelWire.screenURL(appID: "a b", screen: "ü"), "app://a-b/%C3%BC")
    }

    func testTheJSONIsWrittenAsJavaScriptWritesIt() {
        let object = PanelObject([
            ("text", .string("a\"b\\c\n\t\u{01}é😀")),
            ("whole", .double(3)),
            ("half", .double(0.5)),
            ("list", .array([.null, .bool(true), .int(-7)])),
        ])
        XCTAssertEqual(object.text, #"{"text":"a\"b\\c\n\t\u0001é😀","whole":3,"half":0.5,"list":[null,true,-7]}"#)
        XCTAssertEqual(PanelWire.isoTime(1_767_323_045_678), "2026-01-02T03:04:05.678Z")
        XCTAssertEqual(PanelWire.isoTime(0), "1970-01-01T00:00:00.000Z")
        XCTAssertEqual(PanelWire.cut("ab😀", to: 3), "ab")
    }

    // MARK: Harness

    private let serverOrigin = "https://app.weldsuite.eu"
    private let token = "wpk_0123456789abcdef0123456789abcdef"
    private var stateKey: String { "weldpanel:\(token)" }

    private struct Harness {
        let panel: WeldPanel
        let transport: FakeTransport
        let store: MemoryStore
        let scheduler: ManualScheduler
    }

    private func harness(
        foreground: Bool = true,
        flushAt: Int = WeldPanel.defaultFlushAt,
        store: MemoryStore = MemoryStore(),
        os: String = "ios-test"
    ) -> Harness {
        let transport = FakeTransport(endpoint: serverOrigin + "/e")
        let scheduler = ManualScheduler()
        let app = scenario["app"] as! [String: String]
        let device = scenario["device"] as! [String: Any]
        let now = (scenario["now"] as! NSNumber).int64Value
        var n = 0
        let panel = WeldPanel(
            settings: PanelSettings(token: scenario["token"] as! String, collector: scenario["collector"] as! String),
            app: PanelApp(id: app["id"]!, version: app["version"], build: app["build"]),
            device: {
                PanelDevice(
                    os: os,
                    osVersion: device["osVersion"] as? String,
                    deviceType: device["deviceType"] as? String,
                    deviceModel: device["deviceModel"] as? String,
                    locale: device["locale"] as? String,
                    screenWidth: device["screenWidth"] as? Int,
                    screenHeight: device["screenHeight"] as? Int,
                    windowWidth: device["windowWidth"] as? Int
                )
            },
            store: store,
            transport: transport,
            scheduler: scheduler,
            foreground: foreground,
            clock: { now },
            newID: {
                n += 1
                return String(format: "00000000-0000-4000-8000-%012ld", n)
            },
            flushAt: flushAt
        )
        return Harness(panel: panel, transport: transport, store: store, scheduler: scheduler)
    }

    private func check(_ cases: [String: Any], _ name: String, _ accepts: (String) -> Bool) {
        let set = cases[name] as! [String: [String]]
        for value in set["valid"]! { XCTAssertTrue(accepts(value), "\(name) accepts \(value)") }
        for value in set["invalid"]! { XCTAssertFalse(accepts(value), "\(name) refuses \(value)") }
    }
}

// MARK: Helpers

private enum TestRoute {
    case invoiceDetail(id: String)
    case settings
    case newHTMLItem(String)
}

private enum DescribedRoute: CustomStringConvertible {
    case secret
    var description: String { "a record's name" }
}

private struct ItemRoute: Hashable {
    let id: String
}

/// `apps/mobile-shared/panel/contract.json`, next to this file's folder of apps.
private func loadContract() -> [String: Any] {
    let apps = URL(fileURLWithPath: #filePath)
        .deletingLastPathComponent() // WeldCoreTests
        .deletingLastPathComponent() // Tests
        .deletingLastPathComponent() // WeldKit
        .deletingLastPathComponent() // ios
        .deletingLastPathComponent() // apps
    let data = try! Data(contentsOf: apps.appendingPathComponent("mobile-shared/panel/contract.json"))
    return try! JSONSerialization.jsonObject(with: data) as! [String: Any]
}

private func events(_ batch: [String: Any]) -> [[String: Any]] {
    batch["events"] as? [[String: Any]] ?? []
}

private func names(_ batch: [String: Any]) -> [String] {
    events(batch).compactMap { $0["name"] as? String }
}

/// The ids the scenario can't fix, as the contract writes them.
private func placeholders(_ batch: [String: Any]) -> [String: Any] {
    var out = batch
    out["events"] = events(batch).map { event in
        var copy = event
        for field in ["event_id", "anon_id", "session_id"] where copy[field] != nil { copy[field] = "<\(field)>" }
        return copy
    }
    return out
}

/// Parsed JSON written with sorted keys, booleans told apart from numbers.
private func canonical(_ value: Any) -> String {
    if let object = value as? [String: Any] {
        return "{" + object.keys.sorted().map { "\"\($0)\":\(canonical(object[$0]!))" }.joined(separator: ",") + "}"
    }
    if let array = value as? [Any] {
        return "[" + array.map(canonical).joined(separator: ",") + "]"
    }
    if let text = value as? String {
        return "\"\(text)\""
    }
    if let number = value as? NSNumber {
        if CFGetTypeID(number) == CFBooleanGetTypeID() { return number.boolValue ? "true" : "false" }
        return number.stringValue
    }
    return "null"
}

private final class MemoryStore: PanelStore {
    private var values: [String: String] = [:]

    func string(for key: String) -> String? { values[key] }
    func set(_ string: String, for key: String) { values[key] = string }
    func remove(_ key: String) { values.removeValue(forKey: key) }
}

/// Answers each send as told (200 when nothing is left), and keeps what was sent.
private final class FakeTransport: PanelTransport, @unchecked Sendable {
    enum Answer {
        case status(Int)
        case offline
    }

    private let endpoint: String
    private let lock = NSLock()
    private var answers: [Answer] = []
    private var attemptsStore: [[String: Any]] = []
    private var sentStore: [[String: Any]] = []
    private var bodiesStore: [Data] = []

    init(endpoint: String) {
        self.endpoint = endpoint
    }

    var attempts: [[String: Any]] { lock.withLock { attemptsStore } }
    var sent: [[String: Any]] { lock.withLock { sentStore } }
    var bodies: [Data] { lock.withLock { bodiesStore } }

    func answer(_ next: [Answer]) {
        lock.withLock { answers += next }
    }

    func post(_ url: URL, body: Data) async throws -> Int {
        XCTAssertEqual(url.absoluteString, endpoint)
        let batch = (try JSONSerialization.jsonObject(with: body)) as! [String: Any]
        let answer: Answer = lock.withLock {
            attemptsStore.append(batch)
            let next = answers.isEmpty ? .status(200) : answers.removeFirst()
            if case .status(200) = next {
                sentStore.append(batch)
                bodiesStore.append(body)
            }
            return next
        }
        switch answer {
        case let .status(code): return code
        case .offline: throw URLError(.notConnectedToInternet)
        }
    }
}

/// Time moved by hand: `advance(by:)` fires what falls due, in order.
@MainActor
private final class ManualScheduler: PanelScheduler {
    private(set) var now = 0
    private var timers: [ManualTimer] = []

    func after(milliseconds: Int, _ action: @escaping @MainActor () -> Void) -> PanelTimer {
        let timer = ManualTimer(due: now + milliseconds, action: action)
        timers.append(timer)
        return timer
    }

    func advance(by milliseconds: Int) {
        let target = now + milliseconds
        while let next = timers.filter({ !$0.done && $0.due <= target }).min(by: { $0.due < $1.due }) {
            now = next.due
            next.done = true
            next.action()
        }
        timers.removeAll { $0.done }
        now = target
    }
}

@MainActor
private final class ManualTimer: PanelTimer {
    let due: Int
    let action: @MainActor () -> Void
    var done = false

    init(due: Int, action: @escaping @MainActor () -> Void) {
        self.due = due
        self.action = action
    }

    func cancel() { done = true }
}
