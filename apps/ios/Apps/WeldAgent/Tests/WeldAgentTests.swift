import WeldAgentAPI
import XCTest
@testable import WeldAgent

final class WeldAgentTests: XCTestCase {
    func testTheAppHasAName() {
        XCTAssertFalse(AgentStrings.appName.isEmpty)
    }
}

/// The same cases as `AgentLogicTest.kt`.
final class AgentLogicTests: XCTestCase {
    private func agent(status: String = "active", prompt: String = "Do things", description: String? = nil, name: String = "Lead helper") -> AgentItem {
        AgentItem(
            id: "agt_1",
            name: name,
            description: description,
            status: status,
            systemPrompt: prompt,
            permissions: [],
            eventSubscriptions: [],
            totalRuns: 0,
            lastRunAt: nil,
            canEdit: true
        )
    }

    private let iso = ISO8601DateFormatter()

    func testLinksOpenTheExpoAppsRoutes() {
        XCTAssertEqual(AgentLogic.route(forLink: "weldagent://chat/conv_1"), .chat("conv_1"))
        XCTAssertEqual(AgentLogic.route(forLink: "weldagent://chat/new"), .newChat)
        XCTAssertEqual(AgentLogic.route(forLink: "weldagent://agent/agt_9?from=push"), .agent("agt_9"))
        XCTAssertEqual(AgentLogic.route(forLink: "weldagent://agent/new"), .newAgent)
        XCTAssertEqual(AgentLogic.route(forLink: "weldagent://credits"), .credits)
        XCTAssertEqual(AgentLogic.route(forLink: "weldagent://settings"), .settings)
        XCTAssertEqual(AgentLogic.route(forLink: "weldagent://agents"), .agents)
        XCTAssertEqual(AgentLogic.route(forLink: "weldagent://activity"), .activity)
        XCTAssertEqual(AgentLogic.route(forLink: "weldagent://more"), .more)
        XCTAssertEqual(AgentLogic.route(forLink: "weldagent://"), .home)
        XCTAssertNil(AgentLogic.route(forLink: "weldagent://chat/../../etc"))
        XCTAssertNil(AgentLogic.route(forLink: "weldagent://sso-callback"))
        XCTAssertNil(AgentLogic.route(forLink: "https://weldsuite.eu/weldagent/chat/conv_1"))
        XCTAssertNil(AgentLogic.route(forLink: nil))
    }

    func testATappedPushOpensItsChatThenItsAgent() {
        XCTAssertEqual(AgentLogic.route(forPush: ["conversationId": "conv_1", "agentId": "agt_1"]), .chat("conv_1"))
        XCTAssertEqual(AgentLogic.route(forPush: ["agentId": "agt_1"]), .agent("agt_1"))
        XCTAssertEqual(AgentLogic.route(forPush: ["actionUrl": "/weldagent/chat/conv_2?x=1"]), .chat("conv_2"))
        XCTAssertEqual(AgentLogic.route(forPush: ["actionUrl": "https://app.weldsuite.eu/weldagent/agent/agt_3/run/run_1"]), .agent("agt_3"))
        // A malformed explicit id falls back to the link, and a malformed link is nothing.
        XCTAssertEqual(AgentLogic.route(forPush: ["conversationId": "bad id", "actionUrl": "/weldagent/chat/conv_4"]), .chat("conv_4"))
        XCTAssertNil(AgentLogic.route(forPush: ["actionUrl": "/weldagent/chat/bad%20id"]))
        XCTAssertNil(AgentLogic.route(forPush: ["notificationType": "other"]))
        XCTAssertEqual(AgentLogic.chatID(fromPush: ["conversationId": "conv_1"]), "conv_1")
    }

    func testAgoCountsMinutesHoursAndDays() throws {
        let now = try XCTUnwrap(iso.date(from: "2026-12-03T12:00:00Z"))
        XCTAssertEqual(AgentLogic.ago(nil, now: now), .never)
        XCTAssertEqual(AgentLogic.ago("not a date", now: now), .never)
        XCTAssertEqual(AgentLogic.ago("2026-12-03T11:59:30Z", now: now), .justNow)
        XCTAssertEqual(AgentLogic.ago("2026-12-03T11:55:00.000Z", now: now), .minutes(5))
        XCTAssertEqual(AgentLogic.ago("2026-12-03T08:30:00Z", now: now), .hours(3))
        XCTAssertEqual(AgentLogic.ago("2026-12-01T11:00:00Z", now: now), .days(2))
    }

    func testTheBadgeSaysSettingUpUntilTheAgentHasInstructions() {
        XCTAssertEqual(AgentLogic.badge(agent(prompt: "  ")), .setup)
        XCTAssertEqual(AgentLogic.badge(agent()), .active)
        XCTAssertEqual(AgentLogic.badge(agent(status: "paused")), .paused)
        XCTAssertEqual(AgentLogic.badge(agent(status: "draft")), .draft)
    }

    func testTriggersReadAsTheirKind() {
        XCTAssertEqual(AgentLogic.trigger(nil), .manual)
        XCTAssertEqual(AgentLogic.trigger("manual"), .manual)
        XCTAssertEqual(AgentLogic.trigger("event"), .event)
        XCTAssertEqual(AgentLogic.trigger("chat"), .chat)
        XCTAssertEqual(AgentLogic.trigger("routine"), .routine)
        XCTAssertEqual(AgentLogic.trigger("routineTest"), .routine)
    }

    func testToolsUnlockWithEveryPermissionOrAWildcard() {
        let leads = ToolItem(id: "t1", name: "List leads", description: nil, requiredPermissions: ["leads:read"])
        let both = ToolItem(id: "t2", name: "Update lead", description: nil, requiredPermissions: ["leads:read", "leads:update"])
        let catalog = [leads, both]
        XCTAssertEqual(AgentLogic.unlockedTools(catalog, permissions: ["leads:read"]), [leads])
        XCTAssertEqual(AgentLogic.unlockedTools(catalog, permissions: ["leads:*"]), catalog)
        XCTAssertEqual(AgentLogic.unlockedTools(catalog, permissions: ["*"]), catalog)
        XCTAssertEqual(AgentLogic.unlockedTools(catalog, permissions: []), [])
    }

    func testSearchLooksAtNameAndDescription() {
        let a = agent(name: "Lead helper")
        let b = agent(description: "Answers LEADS questions", name: "Support")
        XCTAssertEqual(AgentLogic.search([a, b], query: "lead"), [a, b])
        XCTAssertEqual(AgentLogic.search([a, b], query: "  "), [a, b])
        XCTAssertEqual(AgentLogic.search([a, b], query: "answers"), [b])
    }

    func testRunsOfSeveralAgentsAreMergedNewestFirst() {
        func run(_ id: String, _ at: String) -> RunItem {
            RunItem(id: id, agentID: "a", agentName: "A", status: "completed", triggerType: nil, summary: nil, error: nil, createdAt: at)
        }
        let merged = AgentLogic.newestRuns(
            [[run("1", "2026-12-01T10:00:00Z"), run("2", "2026-12-03T10:00:00Z")], [run("3", "2026-12-02T10:00:00Z")]],
            limit: 2
        )
        XCTAssertEqual(merged.map(\.id), ["2", "3"])
    }

    func testOutOfCreditsOnlyWhenTheWalletSaysSo() {
        func credits(_ balance: Int, exhausted: Bool = false) -> Credits {
            Credits(currentBalance: balance, monthlyAllocation: 1000, usagePercentage: 0, isLow: false, isExhausted: exhausted, daysRemaining: nil)
        }
        XCTAssertFalse(AgentLogic.outOfCredits(nil))
        XCTAssertFalse(AgentLogic.outOfCredits(credits(10)))
        XCTAssertTrue(AgentLogic.outOfCredits(credits(0)))
        XCTAssertTrue(AgentLogic.outOfCredits(credits(10, exhausted: true)))
    }

    func testAnUnnamedChatHasNoNameOfItsOwn() {
        XCTAssertNil(AgentLogic.chatName("New Conversation"))
        XCTAssertNil(AgentLogic.chatName(" "))
        XCTAssertNil(AgentLogic.chatName(nil))
        XCTAssertEqual(AgentLogic.chatName("Which leads came in today?"), "Which leads came in today?")
    }

    func testAReplyFollowsTheUsersMessage() {
        func msg(_ id: String, _ role: String) -> ChatMessage {
            ChatMessage(id: id, role: role, content: "", createdAt: "", questions: [])
        }
        let list = [msg("u1", "user"), msg("a1", "assistant"), msg("u2", "user")]
        XCTAssertTrue(AgentLogic.hasReplyAfter(list, userMessageID: "u1"))
        XCTAssertFalse(AgentLogic.hasReplyAfter(list, userMessageID: "u2"))
        XCTAssertFalse(AgentLogic.hasReplyAfter(list, userMessageID: "missing"))
        XCTAssertEqual(AgentLogic.appendIfMissing(list, msg("u2", "user")).count, 3)
        XCTAssertEqual(AgentLogic.appendIfMissing(list, msg("a2", "assistant")).count, 4)
    }

    func testAskUserStepsBecomeQuestions() {
        let steps = JSON.parse("""
        [
          {"toolName":"ask_user","state":"result","args":{"question":"How often?","options":[{"label":"Daily"},{"label":"Weekly","description":"Mondays"}]}},
          {"toolName":"ask_user","state":"call","args":{"question":"Not yet run","options":[{"label":"a"},{"label":"b"}]}},
          {"toolName":"list_leads","state":"result","args":{}},
          {"toolName":"ask_user","state":"result","args":{"question":"Only one?","options":[{"label":"a"}]}}
        ]
        """)
        let questions = AgentLogic.questions(role: "assistant", toolInvocations: steps)
        XCTAssertEqual(questions.count, 1)
        XCTAssertEqual(questions.first?.question, "How often?")
        XCTAssertEqual(questions.first?.options.map(\.label), ["Daily", "Weekly"])
        XCTAssertEqual(questions.first?.options.last?.description, "Mondays")
        XCTAssertEqual(AgentLogic.questions(role: "user", toolInvocations: steps), [])
        XCTAssertEqual(AgentLogic.questions(role: "assistant", toolInvocations: nil), [])
    }

    func testQuestionsAreCheckedAsTheToolTakesThem() {
        func parse(_ json: String) -> AgentQuestion? { AgentLogic.parseQuestion(JSON.parse(json)) }
        XCTAssertNil(parse(#"{"question":"Hi","options":[{"label":"a"},{"label":"b"}]}"#))
        XCTAssertNil(parse(#"{"question":"Which?","options":[{"label":""},{"label":"b"}]}"#))
        XCTAssertNil(parse(#"{"question":"Which?","options":[{"label":"a"},{"label":"b"},{"label":"c"},{"label":"d"},{"label":"e"}]}"#))
        XCTAssertNil(parse(#"{"question":"Which?","options":[{"label":"a"},{"label":"b"}],"multiSelect":"yes"}"#))
        XCTAssertEqual(parse(#"{"question":"Which?","options":[{"label":"a"},{"label":"b"}],"multiSelect":true}"#)?.multiSelect, true)
    }

    func testRecordsLinkToTheirPageOnTheWeb() {
        XCTAssertEqual(AgentLogic.recordPagePath(type: "invoice", id: "inv_1"), "/weldbooks/invoices/inv_1")
        XCTAssertEqual(AgentLogic.recordPagePath(type: "task", id: "a b"), "/weldflow/task/a%20b")
        XCTAssertNil(AgentLogic.recordPagePath(type: "lead", id: "lead_1"))
    }
}

/// The same cases as `VisualsTest.kt`.
final class VisualsTests: XCTestCase {
    private let m = "\u{1e}"
    private let chart = #"{"type":"chart","kind":"bar","title":" Open tickets ","labels":["Open","Solved"],"series":[{"name":"Tickets","values":[12,30]}]}"#

    private func parse(_ json: String) -> ChatVisual? { Visuals.parse(JSON.parse(json)) }

    func testAReplySplitsIntoTextVisualsAndQuestions() {
        let ask = #"{"question":"Which one?","options":[{"label":"a"},{"label":"b"}]}"#
        let reply = "Here you go:\n\n\n\n\(m)visual:\(chart)\(m)And more.\(m)ask:\(ask)\(m)\(m)visual:{broken\(m) done"
        let split = Visuals.splitReplyParts(reply)
        XCTAssertEqual(split.parts.count, 4)
        XCTAssertEqual(split.parts[0], .text("Here you go:"))
        guard case let .visual(.chart(visual)) = split.parts[1] else { return XCTFail("not a chart") }
        XCTAssertEqual(visual.title, "Open tickets")
        XCTAssertEqual(split.parts[2], .text("And more."))
        XCTAssertEqual(split.parts[3], .text("done"))
        XCTAssertEqual(split.questions.map(\.question), ["Which one?"])
    }

    func testAVisualStillStreamingIsPending() {
        XCTAssertEqual(Visuals.splitReplyParts("Look \(m)visual:{\"type\"").parts, [.text("Look"), .pendingVisual])
        XCTAssertEqual(Visuals.splitReplyParts("Look \(m)vis").parts, [.text("Look"), .pendingVisual])
        XCTAssertEqual(Visuals.splitReplyParts("Look \(m)ask:{").parts, [.text("Look")])
    }

    func testSpecsAreCheckedAsThePlatformDoes() {
        guard case .chart = parse(chart) else { return XCTFail("not a chart") }
        // One value per label.
        XCTAssertNil(parse(#"{"type":"chart","kind":"bar","title":"T","labels":["a","b"],"series":[{"name":"S","values":[1]}]}"#))
        // An unknown kind, a missing title.
        XCTAssertNil(parse(#"{"type":"chart","kind":"radar","title":"T","labels":["a"],"series":[{"name":"S","values":[1]}]}"#))
        XCTAssertNil(parse(#"{"type":"chart","kind":"bar","labels":["a"],"series":[{"name":"S","values":[1]}]}"#))
        // A bad format makes the whole visual invalid.
        XCTAssertNil(parse(#"{"type":"stats","items":[{"label":"Revenue","value":1,"format":{"style":"currency","currency":"eur"}}]}"#))
        // One cell per column.
        XCTAssertNil(parse(#"{"type":"table","columns":[{"label":"A"},{"label":"B"}],"rows":[["x"]]}"#))
        guard case let .table(table) = parse(#"{"type":"table","columns":[{"label":"Name"},{"label":"Open","align":"right"}],"rows":[["Acme",3],["Beta",null],[true,1.5]]}"#) else {
            return XCTFail("not a table")
        }
        XCTAssertEqual(table.rows[1][1], .empty)
        XCTAssertEqual(table.rows[2][0], .bool(true))
        guard case let .records(records) = parse(#"{"type":"records","items":[{"entityType":"invoice","id":"inv_1","label":"INV-1","fields":[{"label":"Total","value":"€ 10"}]}]}"#) else {
            return XCTFail("not records")
        }
        XCTAssertEqual(records.items.first?.fields.first?.label, "Total")
        XCTAssertNil(parse(#"{"type":"pie"}"#))
        XCTAssertNil(Visuals.parse(nil))
    }

    func testAVisualWithoutATitleIsNamedByItsLabels() throws {
        let stats = try XCTUnwrap(parse(#"{"type":"stats","items":[{"label":"Revenue","value":1200},{"label":"Costs","value":"n/a"}]}"#))
        XCTAssertEqual(Visuals.title(stats), "Revenue, Costs")
    }

    func testNumbersAreWrittenAsTheSpecAsks() {
        let en = Locale(identifier: "en_US")
        XCTAssertEqual(Visuals.formatNumber(1234.5, format: nil, locale: en), "1,234.5")
        XCTAssertEqual(Visuals.formatNumber(12.5, format: VisualFormat(style: "percent"), locale: en), "12.5%")
        XCTAssertEqual(Visuals.formatNumber(1234, format: VisualFormat(style: "compact"), locale: en), "1.2K")
        XCTAssertEqual(Visuals.formatNumber(3_500_000, format: nil, locale: en, compact: true), "3.5M")
        XCTAssertEqual(Visuals.formatNumber(1234.5, format: VisualFormat(style: "currency", currency: "EUR"), locale: en), "€1,234.50")
        XCTAssertEqual(Visuals.formatNumber(1234.5, format: VisualFormat(style: "number", decimals: 2), locale: en), "1,234.50")
        XCTAssertEqual(Visuals.formatNumber(1234.5, format: nil, locale: Locale(identifier: "nl_NL")), "1.234,5")
        XCTAssertEqual(Visuals.formatValue(.bool(true), format: nil, locale: en), "✓")
        XCTAssertEqual(Visuals.formatValue(.empty, format: nil, locale: en), "")
    }

    func testChangesAreSigned() {
        let en = Locale(identifier: "en_US")
        XCTAssertEqual(Visuals.formatChange(12.5, locale: en), "+12.5%")
        XCTAssertEqual(Visuals.formatChange(-3, locale: en), "-3%")
        XCTAssertEqual(Visuals.formatChange(0, locale: en), "0%")
        XCTAssertEqual(Visuals.formatChange(-0.04, locale: en), "0%")
    }

    func testCSVQuotesAndDefusesFormulas() throws {
        XCTAssertEqual(Visuals.csvCell(.text("=HYPERLINK(1)")), "'=HYPERLINK(1)")
        XCTAssertEqual(Visuals.csvCell(.text("a,b")), "\"a,b\"")
        XCTAssertEqual(Visuals.csvCell(.text("say \"hi\"")), "\"say \"\"hi\"\"\"")
        XCTAssertEqual(Visuals.csvCell(.number(-3)), "-3")
        XCTAssertEqual(Visuals.csvCell(.number(12.5)), "12.5")
        XCTAssertEqual(Visuals.csv(try XCTUnwrap(parse(chart))), "Label,Tickets\r\nOpen,12\r\nSolved,30")
    }

    func testRecordsExportTheirDetailsOnOneLine() throws {
        let records = try XCTUnwrap(parse(#"{"type":"records","items":[{"entityType":"task","id":"t1","label":"Fix it","subtitle":"Ann","status":"Open","fields":[{"label":"Due","value":"Fri"}]}]}"#))
        XCTAssertEqual(Visuals.csv(records), "Label,Type,Status,Details,Id\r\nFix it,task,Open,Ann · Due: Fri,t1")
    }

    func testAxisTicksAreRound() {
        XCTAssertEqual(Visuals.niceTicks(0, 30), [0, 10, 20, 30])
        XCTAssertEqual(Visuals.niceTicks(0, 0), [0, 1])
        XCTAssertEqual(Visuals.niceTicks(-5, -5), [-5, 0])
        XCTAssertEqual(Visuals.niceTicks(-12, 33), [-20, -10, 0, 10, 20, 30, 40])
        XCTAssertEqual(Visuals.niceStep(10, count: 4), 2)
    }

    func testStackedSeriesAddUpPerLabel() throws {
        guard case let .chart(stacked) = try XCTUnwrap(parse(#"{"type":"chart","kind":"bar","title":"T","stacked":true,"labels":["a","b"],"series":[{"name":"x","values":[5,-2]},{"name":"y","values":[7,null]}]}"#)) else {
            return XCTFail("not a chart")
        }
        let range = Visuals.valueRange(stacked)
        XCTAssertEqual(range.low, -2)
        XCTAssertEqual(range.high, 12)
    }

    func testPiesKeepTheLargestSlicesAndGroupTheRest() throws {
        let labels = (1...10).map { "\"L\($0)\"" }.joined(separator: ",")
        let values = (1...10).map(String.init).joined(separator: ",")
        guard case let .chart(pie) = try XCTUnwrap(parse(#"{"type":"chart","kind":"pie","title":"T","labels":["# + labels + #"],"series":[{"name":"s","values":["# + values + #"]}]}"#)) else {
            return XCTFail("not a chart")
        }
        let slices = Visuals.pieSlices(pie, otherLabel: "Other")
        XCTAssertEqual(slices.count, 8)
        XCTAssertEqual(slices.last?.label, "Other")
        XCTAssertEqual(slices.last?.index, -1)
        XCTAssertEqual(slices.last?.value, 6)
        XCTAssertEqual(try XCTUnwrap(slices.last?.endAngle), .pi * 2, accuracy: 1e-9)
        XCTAssertEqual(Visuals.slice(at: 0, in: slices), slices.first)
    }

    func testXLabelsAreThinnedAndCut() {
        XCTAssertEqual(Visuals.labelEvery(5, plotWidth: 300), 1)
        XCTAssertEqual(Visuals.labelEvery(20, plotWidth: 300), 4)
        XCTAssertEqual(Visuals.shortLabel("September 2026"), "September…")
        XCTAssertEqual(Visuals.shortLabel("Short"), "Short")
    }
}

/// The same cases as `WorkTest.kt`.
final class WorkTests: XCTestCase {
    private let m = "\u{1e}"
    private let sheet = """
    {"type":"work","kind":"sheet","id":"sht_1","title":"Renewals","finding":" Two are late. ","points":[{"label":"Acme","tab":"Q1 plan","range":"E3"},{"label":"No place","range":"nope"}],"next":[{"label":"Mail them","prompt":"Write the mails"},{"label":"Half"}],"preview":[["Name","Price"],["Acme",3200],[true,null]],"size":42}
    """
    private let change = """
    {"type":"work-change","changeId":"chg_1","kind":"sheet","id":"sht_1","range":"B2:C3","proposal":true,"after":[["x"]]}
    """

    private func json(_ text: String) throws -> Any {
        try JSONSerialization.jsonObject(with: Data(text.utf8))
    }

    private func cells(_ firstRow: Int, _ firstColumn: Int, _ lastRow: Int, _ lastColumn: Int) -> CellRange {
        CellRange(firstRow: firstRow, firstColumn: firstColumn, lastRow: lastRow, lastColumn: lastColumn)
    }

    private func message(_ id: String, _ role: String, _ content: String) -> String {
        let escaped = content.replacingOccurrences(of: "\\", with: "\\\\").replacingOccurrences(of: "\"", with: "\\\"").replacingOccurrences(of: m, with: "\\u001e")
        return """
        {"id":"\(id)","conversationId":"c1","role":"\(role)","content":"\(escaped)","createdAt":"2026-12-03T09:00:00Z"}
        """
    }

    func testColumnsAreNamedAsInTheGrid() {
        XCTAssertEqual([0, 25, 26, 51, 52].map(Work.columnName), ["A", "Z", "AA", "AZ", "BA"])
    }

    func testRangesReadInAnyDirectionAndNothingElseDoes() {
        XCTAssertEqual(Work.range("E3"), cells(2, 4, 2, 4))
        XCTAssertEqual(Work.range("C9:B2"), cells(1, 1, 8, 2))
        XCTAssertEqual(Work.range("C9:B2")?.name, "B2:C9")
        XCTAssertEqual(Work.range("AA10")?.name, "AA10")
        for bad in ["", "E0", "e3", "3E", "E3:", "Sheet!E3"] { XCTAssertNil(Work.range(bad), bad) }
    }

    func testLinksToCellsComeApartFromTheText() {
        XCTAssertEqual(Work.pieces("Acme pays [€ 3,200](#E3), see [these](#Q1%20plan!B2:C9) and [the site](https://x.eu)."), [
            TextPiece(text: "Acme pays ", place: nil),
            TextPiece(text: "€ 3,200", place: CellPlace(tab: nil, range: cells(2, 4, 2, 4))),
            TextPiece(text: ", see ", place: nil),
            TextPiece(text: "these", place: CellPlace(tab: "Q1 plan", range: cells(1, 1, 8, 2))),
            TextPiece(text: " and [the site](https://x.eu).", place: nil),
        ])
        XCTAssertEqual(Work.place(href: "#A+B!A1"), CellPlace(tab: "A+B", range: cells(0, 0, 0, 0)))
        XCTAssertNil(Work.place(href: "#chapter"))
    }

    func testAnswersLoseTheirMarks() {
        XCTAssertEqual(Work.pieces("## Tasks\nYou have **5 open tasks**:\n- *Late*: `T-1`\n* 2 * 3 is 5*3"), [
            TextPiece(text: "Tasks", place: nil, style: .bold),
            TextPiece(text: "\nYou have ", place: nil),
            TextPiece(text: "5 open tasks", place: nil, style: .bold),
            TextPiece(text: ":\n• ", place: nil),
            TextPiece(text: "Late", place: nil, style: .italic),
            TextPiece(text: ": ", place: nil),
            TextPiece(text: "T-1", place: nil, style: .code),
            TextPiece(text: "\n• 2 * 3 is 5*3", place: nil),
        ])
        XCTAssertEqual(Work.pieces("**[A1](#A1)** and **not yet"), [
            TextPiece(text: "A1", place: CellPlace(tab: nil, range: cells(0, 0, 0, 0)), style: .bold),
            TextPiece(text: " and **not yet", place: nil),
        ])
        XCTAssertEqual(Work.pieces("[**A1**](#A1), [`A1`](#A1)"), [
            TextPiece(text: "A1", place: CellPlace(tab: nil, range: cells(0, 0, 0, 0)), style: .bold),
            TextPiece(text: ", ", place: nil),
            TextPiece(text: "A1", place: CellPlace(tab: nil, range: cells(0, 0, 0, 0))),
        ])
        XCTAssertEqual(Work.pieces("__Due__ _to day_: `a_b_c`, due_at_day, _x"), [
            TextPiece(text: "Due", place: nil, style: .bold),
            TextPiece(text: " ", place: nil),
            TextPiece(text: "to day", place: nil, style: .italic),
            TextPiece(text: ": ", place: nil),
            TextPiece(text: "a_b_c", place: nil, style: .code),
            TextPiece(text: ", due_at_day, _x", place: nil),
        ])
    }

    /// Opened during the tab's tap, the new-chat screen stayed on the stack after going back.
    @MainActor
    func testTheNewChatTabOpensItsScreenAfterTheTap() async {
        let navigator = AgentNavigator()
        navigator.tab = .agents
        navigator.selection.wrappedValue = .newChat
        XCTAssertEqual(navigator.agents, [])
        for _ in 0..<100 where navigator.agents.isEmpty { await Task.yield() }
        XCTAssertEqual(navigator.agents, [.newChat])
        XCTAssertEqual(navigator.tab, .agents)
    }

    func testWorkReadsWithWhatFits() throws {
        let work = try XCTUnwrap(Work.parse(json(sheet)))
        XCTAssertEqual(work.finding, "Two are late.")
        XCTAssertEqual(work.points, [
            WorkPoint(label: "Acme", place: CellPlace(tab: "Q1 plan", range: cells(2, 4, 2, 4))),
            WorkPoint(label: "No place", place: nil),
        ])
        XCTAssertEqual(work.next, [WorkNext(label: "Mail them", prompt: "Write the mails")])
        XCTAssertEqual(work.preview[1], [.text("Acme"), .number(3200)])
        XCTAssertEqual(work.preview[2], [.bool(true), .empty])
        XCTAssertEqual(work.size, 42)
        XCTAssertNil(try Work.parse(json(#"{"type":"work","kind":"hologram","id":"x"}"#)))
        XCTAssertNil(try Work.parse(json(#"{"type":"work","kind":"sheet"}"#)))
    }

    func testAChangeNeedsItsCells() throws {
        XCTAssertEqual(
            try Work.parseChange(json(change)),
            WorkChange(id: "sht_1", title: nil, place: CellPlace(tab: nil, range: cells(1, 1, 2, 2)), proposal: true)
        )
        XCTAssertNil(try Work.parseChange(json(#"{"type":"work-change","kind":"sheet","id":"sht_1"}"#)))
    }

    func testAReplyShowsEachPieceOfWorkOnce() {
        let later = sheet.replacingOccurrences(of: "Two are late.", with: "Three are late.")
        let parts = Visuals.splitReplyParts("\(m)visual:\(sheet)\(m)Then\(m)visual:\(change)\(m)\(m)visual:\(later)\(m)").parts
        let once = Work.once(parts)
        XCTAssertEqual(parts.count, 4)
        XCTAssertEqual(once.count, 3)
        XCTAssertEqual(once.first, .text("Then"))
        guard case .change = once[1], case let .work(work) = once[2] else { return XCTFail("Not the change and the work") }
        XCTAssertEqual(work.finding, "Three are late.")
    }

    func testCellLinksBelongToTheSpreadsheetShownLast() throws {
        let rows = [
            message("m1", "assistant", "Before [this](#A1)"),
            message("m2", "assistant", "Look \(m)visual:\(sheet)\(m)"),
            message("m3", "user", "And [that](#A1)?"),
            message("m4", "assistant", "Yes, [that](#A1)"),
        ]
        let messages = try AgentStore.messageList(json: Data("{\"data\":[\(rows.joined(separator: ","))]}".utf8))
        XCTAssertEqual(Work.sheets(messages).mapValues(\.id), ["m2": "sht_1", "m4": "sht_1"])
        XCTAssertTrue(Work.shown(messages))
        XCTAssertFalse(Work.shown(Array(messages.prefix(1))))
    }
}

/// The server's answers, as the server sends them, read into the app's models (as `AgentRepositoryTest.kt`).
final class AgentStoreMappingTests: XCTestCase {
    func testMessagesKeepTheQuestionsTheirStepsAsked() throws {
        let json = Data("""
        {"data":[
          {"id":"m1","conversationId":"c1","role":"user","content":"Set up a digest","createdAt":"2026-12-03T09:00:00Z","toolInvocations":null},
          {"id":"m2","conversationId":"c1","role":"assistant","content":"Sure.","createdAt":"2026-12-03T09:00:05Z","unknownField":1,
           "toolInvocations":[{"toolName":"ask_user","state":"result","toolCallId":"x","args":{"question":"How often?","options":[{"label":"Daily"},{"label":"Weekly"}]},"result":"ok"}]}
        ]}
        """.utf8)
        let messages = try AgentStore.messageList(json: json)
        XCTAssertEqual(messages.map(\.id), ["m1", "m2"])
        XCTAssertTrue(messages[0].isUser)
        XCTAssertEqual(messages[0].questions, [])
        XCTAssertEqual(messages[1].questions.map(\.question), ["How often?"])
    }

    func testATurnInTheBackgroundHasNoReplyYet() throws {
        let json = Data("""
        {"data":{"status":"accepted","pending":true,"assistantMessage":null,
          "userMessage":{"id":"m3","conversationId":"c1","role":"user","content":"Hi","createdAt":"2026-12-03T09:01:00Z"}}}
        """.utf8)
        let turn = try AgentStore.turn(json: json)
        XCTAssertTrue(turn.pending)
        XCTAssertEqual(turn.userMessage.id, "m3")
        XCTAssertNil(turn.assistantMessage)
    }

    func testAnAgentReadsWithItsDefaults() {
        let agent = AgentStore.agent(Components.Schemas.Agent(
            id: "agt_1",
            name: "Lead helper",
            description: " ",
            status: "draft",
            systemPrompt: "",
            permissions: ["leads:read"],
            eventSubscriptions: [],
            createdAt: "2026-12-03T09:00:00Z",
            updatedAt: "2026-12-03T09:00:00Z",
            capabilities: .init(canEdit: false)
        ))
        XCTAssertNil(agent.description)
        XCTAssertEqual(agent.totalRuns, 0)
        XCTAssertFalse(agent.canEdit)
    }
}
