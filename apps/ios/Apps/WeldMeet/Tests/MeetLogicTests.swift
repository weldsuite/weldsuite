import WeldCall
import XCTest
@testable import WeldMeet

final class WeldMeetTests: XCTestCase {
    func testTheAppHasAName() {
        XCTAssertFalse(MeetStrings.appName.isEmpty)
    }
}

/// The same cases as the Android app's `MeetLogicTest.kt`.
final class MeetLogicTests: XCTestCase {
    private let utc = TimeZone(identifier: "UTC") ?? .gmt
    private let now = date("2026-12-03T10:10:00Z")

    /// A task's due date is a day in the workspace's time zone, shown on the phone's calendar.
    func testADueDateIsADayInTheWorkspacesTimeZone() throws {
        var newYork = Calendar(identifier: .gregorian)
        newYork.timeZone = try XCTUnwrap(TimeZone(identifier: "America/New_York"))
        func shown(_ value: String) throws -> Int {
            Calendar.current.component(.day, from: try XCTUnwrap(TaskFormat.dueDay(value, calendar: newYork)))
        }
        XCTAssertEqual(try shown("2026-12-22"), 22)
        XCTAssertEqual(try shown("2026-12-22T00:00:00.000Z"), 22)
        XCTAssertEqual(try shown("2026-12-22T02:00:00.000Z"), 21)
        XCTAssertNil(TaskFormat.dueDay("soon"))
    }

    /// After a lost connection the room is joined again until the server refuses.
    func testOnlyARefusalStopsTheRejoin() {
        XCTAssertTrue(CallRecovery.isFinal(status: 400))
        XCTAssertTrue(CallRecovery.isFinal(status: 403))
        XCTAssertTrue(CallRecovery.isFinal(status: 404))
        XCTAssertFalse(CallRecovery.isFinal(status: nil))
        XCTAssertFalse(CallRecovery.isFinal(status: 429))
        XCTAssertFalse(CallRecovery.isFinal(status: 503))
        XCTAssertEqual(CallRecovery.rejoinDelays.first, .zero)
    }

    private func meeting(
        _ id: String,
        status: MeetingStatus = .scheduled,
        start: Date? = nil,
        createdAt: Date? = date("2026-12-01T09:00:00Z")
    ) -> Meeting {
        Meeting(
            id: id,
            title: "Weekly",
            description: nil,
            organizerID: "usr_1",
            organizerName: "Ann",
            organizerAvatar: nil,
            attendees: [],
            audioOnly: false,
            status: status,
            waitingRoom: false,
            joinCode: "wm-abc-def",
            activeSessionID: nil,
            start: start,
            end: nil,
            createdAt: createdAt,
            lastSession: nil
        )
    }

    private func message(_ id: String, at: String?, content: String = "hi") -> ChatMessage {
        ChatMessage(id: id, authorID: "usr_1", authorName: "Ann", authorAvatar: nil, content: content, createdAt: at.map(date))
    }

    func testParsesCodesAndLinks() {
        XCTAssertEqual(MeetLogic.parseJoinInput("  wm-abc-def-ghi "), JoinTarget(code: "wm-abc-def-ghi", workspaceID: nil))
        XCTAssertEqual(
            MeetLogic.parseJoinInput("https://weldsuite.eu/w/ws_1/weldmeet/join/wm-abc"),
            JoinTarget(code: "wm-abc", workspaceID: "ws_1")
        )
        XCTAssertEqual(MeetLogic.parseJoinInput("weldsuite.eu/weldmeet/join/wm-abc"), JoinTarget(code: "wm-abc", workspaceID: nil))
        XCTAssertEqual(MeetLogic.parseJoinInput("https://meet.example.com/acme/wm-abc"), JoinTarget(code: "wm-abc", workspaceID: "acme"))
        XCTAssertEqual(MeetLogic.parseJoinInput("weldmeet://join/wm-abc"), JoinTarget(code: "wm-abc", workspaceID: nil))
    }

    func testRejectsWhatIsNoCode() {
        XCTAssertNil(MeetLogic.parseJoinInput(nil))
        XCTAssertNil(MeetLogic.parseJoinInput("   "))
        XCTAssertNil(MeetLogic.parseJoinInput("a b"))
        XCTAssertNil(MeetLogic.parseJoinInput("x"))
        XCTAssertNil(MeetLogic.parseJoinInput("weldmeet://meeting/mtg_1"))
    }

    func testBuildsTheShareLink() {
        XCTAssertEqual(
            MeetLogic.shareLink(origin: "https://weldsuite.eu/", workspaceID: "ws_1", code: "wm-abc"),
            "https://weldsuite.eu/w/ws_1/weldmeet/join/wm-abc"
        )
    }

    func testFollowsLinks() {
        XCTAssertEqual(MeetLogic.route(forLink: "weldmeet://"), .upcoming)
        XCTAssertEqual(MeetLogic.route(forLink: "weldmeet://(tabs)"), .upcoming)
        XCTAssertEqual(MeetLogic.route(forLink: "weldmeet://recordings"), .history)
        XCTAssertEqual(MeetLogic.route(forLink: "weldmeet://settings"), .settings)
        XCTAssertEqual(MeetLogic.route(forLink: "weldmeet://join"), .join(nil))
        XCTAssertEqual(MeetLogic.route(forLink: "weldmeet://join/wm-abc"), .join("wm-abc"))
        XCTAssertEqual(MeetLogic.route(forLink: "weldmeet://meeting/new"), .new)
        XCTAssertEqual(MeetLogic.route(forLink: "weldmeet://meeting/mtg_1?x=1"), .meeting("mtg_1"))
        XCTAssertEqual(MeetLogic.route(forLink: "weldmeet://meeting/mtg_1/room"), .room("mtg_1"))
        XCTAssertNil(MeetLogic.route(forLink: "weldmeet://sso-callback?code=1"))
        XCTAssertNil(MeetLogic.route(forLink: "https://weldsuite.eu"))
        XCTAssertNil(MeetLogic.route(forLink: nil))
    }

    func testOpensThePushedMeeting() {
        XCTAssertEqual(MeetLogic.route(forPush: ["meetingId": "mtg_1"]), .meeting("mtg_1"))
        XCTAssertEqual(MeetLogic.route(forPush: ["entityId": "mtg_2"]), .meeting("mtg_2"))
        XCTAssertEqual(MeetLogic.route(forPush: ["entityId": "tsk_1"]), .upcoming)
        XCTAssertEqual(MeetLogic.route(forPush: [:]), .upcoming)
    }

    func testGroupsUpcomingMeetings() {
        let live = meeting("live", status: .live, start: date("2026-12-03T09:00:00Z"))
        let today = meeting("today", start: date("2026-12-03T15:00:00Z"))
        let earlier = meeting("earlier", start: date("2026-12-03T11:00:00Z"))
        let tomorrow = meeting("tomorrow", start: date("2026-12-04T08:00:00Z"))
        let later = meeting("later", start: date("2026-12-10T08:00:00Z"))
        let undated = meeting("undated")
        let groups = MeetLogic.groupUpcoming([later, undated, today, tomorrow, live, earlier], now: now, timeZone: utc)
        XCTAssertEqual(groups.map(\.group), [.live, .today, .tomorrow, .later, .noDate])
        XCTAssertEqual(groups[1].meetings.map(\.id), ["earlier", "today"])
        XCTAssertTrue(MeetLogic.groupUpcoming([], now: now, timeZone: utc).isEmpty)
    }

    func testSaysHowLong() {
        func parts(_ seconds: Int?) -> [Int]? {
            MeetLogic.durationParts(seconds).map { [$0.hours, $0.minutes] }
        }
        XCTAssertNil(parts(nil))
        XCTAssertNil(parts(0))
        XCTAssertEqual(parts(10), [0, 1])
        XCTAssertEqual(parts(45 * 60), [0, 45])
        XCTAssertEqual(parts(65 * 60 + 10), [1, 5])
    }

    func testRunsTheClock() {
        XCTAssertEqual(MeetLogic.clock(-3), "0:00")
        XCTAssertEqual(MeetLogic.clock(245), "4:05")
        XCTAssertEqual(MeetLogic.clock(3723), "1:02:03")
    }

    func testLaysOutTheGrid() {
        XCTAssertEqual(MeetLogic.gridColumns(1), 1)
        XCTAssertEqual(MeetLogic.gridColumns(2), 1)
        XCTAssertEqual(MeetLogic.gridColumns(3), 2)
        XCTAssertEqual(MeetLogic.gridColumns(6), 2)
    }

    func testGivesRecentSpeakersAPlace() {
        let keys = ["a", "b", "c", "d"]
        XCTAssertEqual(MeetLogic.stageOrder(keys, recentSpeakers: ["d"], limit: 4), keys)
        XCTAssertEqual(MeetLogic.stageOrder(keys, recentSpeakers: ["d", "gone"], limit: 3), ["d", "a", "b"])
        XCTAssertEqual(MeetLogic.rememberSpeakers(["a", "c"], speaking: ["c"]), ["c", "a"])
        XCTAssertEqual(MeetLogic.rememberSpeakers(["a", "b"], speaking: ["x"], keep: 2), ["x", "a"])
    }

    func testMergesChatMessages() {
        let first = message("m1", at: "2026-12-03T10:00:00Z")
        let second = message("m2", at: "2026-12-03T10:01:00Z")
        let edited = message("m1", at: "2026-12-03T10:00:00Z", content: "hello")
        let merged = MeetLogic.mergeMessages([second, first], [edited])
        XCTAssertEqual(merged.map(\.id), ["m1", "m2"])
        XCTAssertEqual(merged.first?.content, "hello")
    }

    func testChecksEmailAddresses() {
        XCTAssertTrue(MeetLogic.isEmail(" ann@example.com "))
        XCTAssertFalse(MeetLogic.isEmail("ann@example"))
        XCTAssertFalse(MeetLogic.isEmail("ann example.com"))
    }

    func testStartsANewMeetingOnTheNextHalfHour() {
        XCTAssertEqual(MeetLogic.defaultStart(now: now, timeZone: utc), date("2026-12-03T10:30:00Z"))
        XCTAssertEqual(MeetLogic.defaultStart(now: date("2026-12-03T10:30:00Z"), timeZone: utc), date("2026-12-03T11:00:00Z"))
        XCTAssertEqual(MeetLogic.defaultStart(now: date("2026-12-03T10:45:30Z"), timeZone: utc), date("2026-12-03T11:00:00Z"))
    }

    func testReadsStatuses() {
        XCTAssertEqual(MeetingStatus(server: "in_progress"), .live)
        XCTAssertEqual(MeetingStatus(server: "archived"), .other)
        XCTAssertEqual(RecordingStatus(server: "uploading"), .processing)
        XCTAssertTrue(meeting("a", status: .live).canJoin)
        XCTAssertFalse(meeting("b", status: .completed).canJoin)
    }

    func testWaitingForTheHostRidesOutALostNetworkAndServerErrorsOnly() {
        XCTAssertTrue(MeetLogic.isPassing(status: nil))
        XCTAssertTrue(MeetLogic.isPassing(status: 502))
        XCTAssertFalse(MeetLogic.isPassing(status: 400))
        XCTAssertFalse(MeetLogic.isPassing(status: 403))
        XCTAssertFalse(MeetLogic.isPassing(status: 404))
    }
}

/// An instant written as ISO 8601 (`2026-12-03T10:10:00Z`); the epoch for a typo, which fails the test that uses it.
private func date(_ text: String) -> Date {
    ISO8601DateFormatter().date(from: text) ?? Date(timeIntervalSince1970: 0)
}

/// Answering a contact's email hands it to WeldMail, with a mailto for a phone without it.
final class MailAnswerTests: XCTestCase {
    private let erik = EmailAddress(email: "erik@vdm.example", name: "Erik van der Meer")
    private let me = EmailAddress(email: "daan@noorderlicht.example", name: "Daan")
    private let sanne = EmailAddress(email: "sanne@noorderlicht.example", name: "Sanne")

    private func message(from: EmailAddress, to: [EmailAddress], cc: [EmailAddress] = [], subject: String? = "Offerte") -> EmailMessage {
        EmailMessage(id: "msg_1", from: from, to: to, cc: cc, subject: subject, preview: nil, textBody: nil, htmlBody: nil, date: nil, attachments: [])
    }

    private func query(_ url: URL) -> [String: String] {
        let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? []
        return Dictionary(items.map { ($0.name, $0.value ?? "") }, uniquingKeysWith: { first, _ in first })
    }

    func testAReplyGoesToTheSenderWithTheMessagesID() throws {
        let links = try XCTUnwrap(MeetLogic.mailAnswer(message(from: erik, to: [me]), .reply, me: me.email))
        XCTAssertEqual(links.app.scheme, "weldmail")
        XCTAssertEqual(links.app.host, "compose")
        XCTAssertEqual(query(links.app), ["to": "erik@vdm.example", "subject": "Re: Offerte", "reply": "msg_1"])
        XCTAssertEqual(links.fallback.absoluteString, "mailto:erik@vdm.example?subject=Re:%20Offerte")
    }

    func testAReplyToOwnMailGoesToWhoItWentTo() throws {
        let links = try XCTUnwrap(MeetLogic.mailAnswer(message(from: me, to: [erik], subject: "Re: Offerte"), .reply, me: "DAAN@noorderlicht.example"))
        XCTAssertEqual(query(links.app)["to"], "erik@vdm.example")
        XCTAssertEqual(query(links.app)["subject"], "Re: Offerte")
    }

    func testReplyAllLeavesTheMemberOutAndForwardGoesToNobody() throws {
        let all = try XCTUnwrap(MeetLogic.mailAnswer(message(from: erik, to: [me, erik], cc: [sanne, me]), .replyAll, me: me.email))
        XCTAssertEqual(query(all.app)["to"], "erik@vdm.example,sanne@noorderlicht.example")
        XCTAssertEqual(query(all.app)["replyAll"], "msg_1")
        XCTAssertEqual(query(all.fallback)["cc"], "sanne@noorderlicht.example")
        let forward = try XCTUnwrap(MeetLogic.mailAnswer(message(from: erik, to: [me]), .forward, me: me.email))
        XCTAssertEqual(query(forward.app), ["to": "", "subject": "Fwd: Offerte", "forward": "msg_1"])
    }
}
