import CoreAPI
import XCTest
@testable import WeldCore

/// The realtime, push, account deletion and formatting helpers the apps share.
final class SharedLogicTests: XCTestCase {
    func testRealtimeBaseDropsTheWsSuffixAndFallsBackToTheServer() {
        let server = URL(string: "https://app.weldsuite.eu")!
        XCTAssertEqual(realtimeBase("wss://app.test.weldsuite.eu/ws", server: server).absoluteString, "wss://app.test.weldsuite.eu")
        XCTAssertEqual(realtimeBase("wss://rt.example.com/", server: server).absoluteString, "wss://rt.example.com")
        XCTAssertEqual(realtimeBase(nil, server: server).absoluteString, "wss://app.weldsuite.eu")
        XCTAssertEqual(realtimeBase("  ", server: server).absoluteString, "wss://app.weldsuite.eu")
    }

    func testTheDeletionStatusReadsTheServersAnswer() throws {
        let json = """
        {"canDelete":false,"blockers":[{"workspaceId":"ws_shared","name":"Acme","reason":"sole_admin_with_members",
        "otherMemberCount":2}],"workspacesToDelete":[{"workspaceId":"ws_solo","name":"Side project"}],"somethingNew":1}
        """
        let decoded = try JSONDecoder().decode(Components.Schemas.AccountDeletionStatus.self, from: Data(json.utf8))
        let status = AccountDeletionStatus(decoded)
        XCTAssertFalse(status.canDelete)
        XCTAssertEqual(status.blockers, [.init(id: "ws_shared", name: "Acme", otherMemberCount: 2)])
        XCTAssertEqual(status.workspacesToDelete, [.init(id: "ws_solo", name: "Side project")])
    }

    func testDeletingTheAccountNeedsNoBlockersAndDeleteTyped() {
        let free = AccountDeletionStatus(canDelete: true, blockers: [], workspacesToDelete: [])
        let blocked = AccountDeletionStatus(
            canDelete: false,
            blockers: [.init(id: "ws_shared", name: "Acme", otherMemberCount: 1)],
            workspacesToDelete: []
        )
        XCTAssertTrue(canConfirmAccountDeletion(free, typed: "DELETE"))
        XCTAssertTrue(canConfirmAccountDeletion(free, typed: " DELETE "))
        XCTAssertFalse(canConfirmAccountDeletion(free, typed: "delete"))
        XCTAssertFalse(canConfirmAccountDeletion(free, typed: "DELET"))
        XCTAssertFalse(canConfirmAccountDeletion(blocked, typed: "DELETE"))
        XCTAssertFalse(canConfirmAccountDeletion(nil, typed: "DELETE"))
    }

    func testAServerWithoutAccountDeletionAnswers404() {
        XCTAssertEqual(accountDeletionCheck(failure: APIError(status: 404, code: "NOT_FOUND")), .unavailable)
        XCTAssertEqual(accountDeletionCheck(failure: APIError(status: 500, code: nil)), .failed(APIError(status: 500, code: nil)))
        XCTAssertEqual(accountDeletionCheck(failure: APIError(status: nil, code: nil)), .failed(APIError(status: nil, code: nil)))
    }

    func testATopicMatchesItselfAndItsChildren() {
        XCTAssertTrue(realtimeTopic("ticket", matches: "ticket"))
        XCTAssertTrue(realtimeTopic("ticket.tkt_1", matches: "ticket"))
        XCTAssertFalse(realtimeTopic("tickets", matches: "ticket"))
        XCTAssertFalse(realtimeTopic("ticket", matches: "ticket.tkt_1"))
    }

    func testAPushPayloadReadsTheDataObjectAndSkipsEmptyValues() {
        let payload = PushPayload(userInfo: [
            "aps": ["alert": ["title": "Hi"]],
            "data": ["notificationType": "chat_dm", "entityId": "", "chatChannelId": "ch_1", "badge": 3],
        ])
        XCTAssertEqual(payload.notificationType, "chat_dm")
        XCTAssertNil(payload.entityID)
        XCTAssertEqual(payload["chatChannelId"], "ch_1")
        XCTAssertEqual(payload["badge"], "3")
    }

    func testAReadPushNamesTheNotificationsThatGo() {
        let push = PushPayload(userInfo: [
            "aps": ["content-available": 1],
            "data": ["notificationType": "notifications_read", "notificationIds": "notif_1,notif_2"],
        ])
        XCTAssertEqual(push.readNotificationIDs, ["notif_1", "notif_2"])
        XCTAssertNil(PushPayload(values: ["notificationType": "chat_dm", "notificationId": "notif_1"]).readNotificationIDs)
    }

    func testAPushPayloadWithoutDataReadsTheTopLevel() {
        let payload = PushPayload(userInfo: ["aps": ["badge": 1], "notificationType": "ticket_assigned", "server": "https://app.weldsuite.eu"])
        XCTAssertEqual(payload.notificationType, "ticket_assigned")
        XCTAssertEqual(payload.server, "https://app.weldsuite.eu")
        XCTAssertNil(payload["aps"])
    }

    func testTimestampsAndDaysParse() {
        XCTAssertEqual(WeldDate.parse("2026-11-27T09:30:00.000Z")?.timeIntervalSince1970, 1_795_771_800)
        XCTAssertEqual(WeldDate.parse("2026-11-27T09:30:00Z")?.timeIntervalSince1970, 1_795_771_800)
        XCTAssertNotNil(WeldDate.parse("2026-11-27"))
        XCTAssertNil(WeldDate.parse(""))
        XCTAssertNil(WeldDate.parse("not a date"))
        let day = WeldDate.day("2026-11-27T23:59:00Z")!
        XCTAssertEqual(WeldDate.dayString(day), "2026-11-27")
    }

    func testMoneyParsesDecimalStringsAndWritesTwoDecimals() {
        XCTAssertEqual(Money.parse("1250.50"), Decimal(string: "1250.5"))
        XCTAssertNil(Money.parse("abc"))
        XCTAssertNil(Money.parse(nil))
        XCTAssertEqual(Money.apiString(Decimal(string: "12.345")!), "12.35")
        XCTAssertEqual(Money.apiString(Decimal(10)), "10.00")
    }

    func testErrorMessagesFollowTheFailure() {
        XCTAssertEqual(apiErrorMessage(APIError(status: nil, code: nil)), CoreStrings.errorsOffline)
        XCTAssertEqual(apiErrorMessage(APIError(status: 403, code: nil)), CoreStrings.errorsForbidden)
        XCTAssertEqual(apiErrorMessage(APIError(status: 404, code: nil)), CoreStrings.errorsNotFound)
        XCTAssertEqual(apiErrorMessage(APIError(status: 500, code: nil)), CoreStrings.errorsGeneric)
        XCTAssertEqual(apiErrorMessage(nil), CoreStrings.errorsGeneric)
    }

    func testALoadStateIsAFirstLoadUntilDataOrAnErrorArrives() {
        XCTAssertTrue(LoadState<[Int]>().isFirstLoad)
        XCTAssertFalse(LoadState(data: [1]).isFirstLoad)
        XCTAssertFalse(LoadState<[Int]>(error: APIError(status: nil, code: nil)).isFirstLoad)
    }
}
