import WeldFlowAPI
import XCTest
@testable import WeldFlow

final class WeldFlowTests: XCTestCase {
    func testTheAppHasAName() {
        XCTAssertFalse(FlowStrings.appName.isEmpty)
    }
}

/// The same cases as FlowLogicTest.kt in the Android app.
final class FlowLogicTests: XCTestCase {
    private func calendar(_ zone: String) -> Calendar {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: zone) ?? .current
        return calendar
    }

    private func task(assigneeID: String? = nil, assigneeIDs: [String] = [], assignees: [TaskPerson] = [], labels: [String] = []) -> TaskItem {
        TaskItem(
            id: "task_1", title: "Ship it", status: "todo", priority: "high", projectID: "proj_1", projectName: "Launch",
            number: 7, description: nil, labels: labels, tags: [], assigneeID: assigneeID, assigneeIDs: assigneeIDs,
            assignees: assignees, startDate: nil, dueDate: nil, estimatedHours: nil, subtaskCount: 0, completedSubtaskCount: 0
        )
    }

    private func day(_ year: Int, _ month: Int, _ day: Int) -> Day {
        Day(year: year, month: month, day: day)
    }

    // MARK: Agile

    private let scrum = Delivery(approach: "scrum")
    private let stages = [
        Stage(id: "stg_todo", name: "To Do", color: "#c4b5fd", status: "todo"),
        Stage(id: "stg_build", name: "Building", color: nil, status: "in_progress"),
        Stage(id: "stg_blocked", name: "Blocked", color: nil, status: "in_progress"),
        Stage(id: "stg_review", name: "In Review", color: nil, status: "in_review"),
        Stage(id: "stg_done", name: "Done", color: nil, status: "done"),
        Stage(id: "stg_cancelled", name: "Cancelled", color: nil, status: "cancelled"),
    ]

    private func item(_ id: String, _ status: String = "todo", points: Int? = nil, stageID: String? = nil, assigneeID: String? = nil, assigneeIDs: [String] = []) -> TaskItem {
        TaskItem(
            id: id, title: "Ship it", status: status, priority: "high", projectID: "proj_1", projectName: nil,
            number: 7, description: nil, labels: [], tags: [], assigneeID: assigneeID, assigneeIDs: assigneeIDs,
            assignees: [], startDate: nil, dueDate: nil, estimatedHours: nil, subtaskCount: 0, completedSubtaskCount: 0,
            storyPoints: points, stageID: stageID
        )
    }

    private func board(_ items: TaskItem...) -> SprintBoard {
        SprintBoard(delivery: scrum, sprint: Sprint(id: "spr_1", name: "Sprint 1", goal: nil, startDate: nil, endDate: nil), stages: stages, items: items)
    }

    func testTheDeliverySettingDecidesTypesAndSprints() {
        XCTAssertFalse(Delivery().usesItemTypes)
        XCTAssertFalse(Delivery(approach: "predictive").usesSprints)
        XCTAssertTrue(Delivery(approach: "kanban").usesItemTypes)
        XCTAssertFalse(Delivery(approach: "kanban").usesSprints)
        XCTAssertTrue(scrum.usesSprints)
        XCTAssertTrue(Delivery(approach: "hybrid").usesSprints)
    }

    func testAStoredTypeReadsAsAnItemType() {
        func type(_ text: String?, _ delivery: Delivery, parent: String? = nil) -> ItemType {
            var task = self.task()
            task.type = text
            task.parentTaskID = parent
            return FlowLogic.itemType(task, delivery: delivery)
        }
        XCTAssertEqual(type("epic", scrum), .epic)
        XCTAssertEqual(type(" Bug ", scrum), .bug)
        XCTAssertEqual(type("spike", scrum), .spike)
        XCTAssertEqual(type("requirement", scrum), .story)
        XCTAssertEqual(type("improvement", scrum), .task)
        XCTAssertEqual(type(nil, scrum), .task)
        XCTAssertEqual(type("feature", scrum), .story)
        XCTAssertEqual(type("feature", Delivery(approach: "scrum", featureLevel: true)), .feature)
        XCTAssertEqual(type("bug", scrum, parent: "task_0"), .subtask)
        let userStories = Delivery(approach: "scrum", userStories: true)
        XCTAssertEqual(FlowLogic.itemTypeLetter(.story, delivery: scrum), "P")
        XCTAssertEqual(FlowLogic.itemTypeLetter(.story, delivery: userStories), "U")
        XCTAssertEqual(FlowLogic.itemTypeLetter(.bug, delivery: userStories), "B")
    }

    func testItemsSitInTheirColumnElseTheFirstOfTheirStatus() {
        let columns = FlowLogic.boardColumns(board(
            item("own", "in_progress", stageID: "stg_blocked"),
            item("status", "in_progress"),
            item("gone", "review", points: 3, stageID: "stg_removed"),
            item("odd", "waiting")
        ))
        // The empty Cancelled column stays out.
        XCTAssertEqual(columns.map(\.id), ["stg_todo", "stg_build", "stg_blocked", "stg_review", "stg_done"])
        XCTAssertEqual(columns[0].items.map(\.id), ["odd"])
        XCTAssertEqual(columns[1].items.map(\.id), ["status"])
        XCTAssertEqual(columns[2].items.map(\.id), ["own"])
        XCTAssertEqual(columns[3].points, 3)
        XCTAssertEqual(FlowLogic.boardColumns(board(item("no", "cancelled"))).last?.id, "stg_cancelled")
        XCTAssertEqual(FlowLogic.boardColumns(SprintBoard(delivery: scrum, sprint: nil)), [])
    }

    func testMyItemsLeavesTheOthersOut() {
        let columns = FlowLogic.boardColumns(
            board(item("mine", assigneeID: "u1"), item("theirs", assigneeID: "u2"), item("both", assigneeIDs: ["u2", "u1"])),
            userID: "u1"
        )
        XCTAssertEqual(columns[0].items.map(\.id), ["mine", "both"])
    }

    func testProgressCountsPointsElseItems() {
        XCTAssertEqual(
            FlowLogic.sprintProgress([item("a", "done", points: 3), item("b", points: 5), item("c", "cancelled", points: 8), item("d", "done")]),
            SprintProgress(done: 3, total: 8, inPoints: true)
        )
        XCTAssertEqual(
            FlowLogic.sprintProgress([item("a", "done"), item("b"), item("c", "cancelled")]),
            SprintProgress(done: 1, total: 2, inPoints: false)
        )
        XCTAssertEqual(FlowLogic.sprintProgress([]), SprintProgress(done: 0, total: 0, inPoints: false))
    }

    func testTheSprintDayStaysWithinTheSprint() {
        func sprint(_ end: String?) -> Sprint { Sprint(id: "spr_1", name: "Sprint 1", goal: nil, startDate: "2026-11-30", endDate: end) }
        XCTAssertEqual(FlowLogic.sprintDay(sprint("2026-12-13"), today: day(2026, 12, 3))?.day, 4)
        XCTAssertEqual(FlowLogic.sprintDay(sprint("2026-12-13"), today: day(2026, 12, 3))?.total, 14)
        XCTAssertEqual(FlowLogic.sprintDay(sprint("2026-12-13"), today: day(2026, 11, 1))?.day, 1)
        XCTAssertEqual(FlowLogic.sprintDay(sprint("2026-12-13"), today: day(2026, 12, 20))?.day, 14)
        XCTAssertNil(FlowLogic.sprintDay(sprint(nil), today: day(2026, 12, 3)))
        XCTAssertNil(FlowLogic.sprintDay(sprint("2026-11-01"), today: day(2026, 12, 3)))
    }

    func testARenamedColumnKeepsItsName() {
        XCTAssertTrue(FlowLogic.isDefaultStage(stages[0]))
        XCTAssertTrue(FlowLogic.isDefaultStage(stages[3]))
        XCTAssertFalse(FlowLogic.isDefaultStage(stages[1]))
    }

    // MARK: Dates

    func testABareDayIsThatDay() {
        XCTAssertEqual(FlowLogic.day("2026-12-05", calendar: calendar("America/New_York")), day(2026, 12, 5))
    }

    func testMidnightUTCIsTheCalendarDayEverywhere() {
        XCTAssertEqual(FlowLogic.day("2026-12-05T00:00:00.000Z", calendar: calendar("America/New_York")), day(2026, 12, 5))
        XCTAssertEqual(FlowLogic.day("2026-12-05T00:00:00+00:00", calendar: calendar("Europe/Amsterdam")), day(2026, 12, 5))
    }

    func testAnyOtherTimestampIsTheLocalDay() {
        XCTAssertEqual(FlowLogic.day("2026-12-05T02:00:00Z", calendar: calendar("America/New_York")), day(2026, 12, 4))
        XCTAssertEqual(FlowLogic.day("2026-12-05T23:30:00Z", calendar: calendar("Europe/Amsterdam")), day(2026, 12, 6))
    }

    func testNothingReadableIsNoDay() {
        XCTAssertNil(FlowLogic.day(nil))
        XCTAssertNil(FlowLogic.day(""))
        XCTAssertNil(FlowLogic.day("soon"))
        XCTAssertNil(Day(iso: "2026-02-30"))
        XCTAssertEqual(day(2026, 12, 3).description, "2026-12-03")
    }

    func testOverdueIsAPastDueDayOnAnOpenTask() {
        let today = day(2026, 12, 3)
        XCTAssertTrue(FlowLogic.isOverdue("2026-12-02", status: "todo", today: today))
        XCTAssertFalse(FlowLogic.isOverdue("2026-12-03", status: "todo", today: today))
        XCTAssertFalse(FlowLogic.isOverdue("2026-12-02", status: "done", today: today))
        XCTAssertFalse(FlowLogic.isOverdue("2026-12-02", status: "cancelled", today: today))
        XCTAssertFalse(FlowLogic.isOverdue(nil, status: "todo", today: today))
    }

    // MARK: Lists and rows

    func testPagesMergeWithoutRepeats() {
        XCTAssertEqual(FlowLogic.merge(["a", "b"], ["b", "c"], id: { $0 }), ["a", "b", "c"])
    }

    func testTheOpenFilterExcludesDoneAndCancelled() {
        XCTAssertNil(FlowLogic.myTaskStatus("open").status)
        XCTAssertEqual(FlowLogic.myTaskStatus("open").exclude, "done,cancelled")
        XCTAssertEqual(FlowLogic.myTaskStatus("review").status, "review")
        XCTAssertNil(FlowLogic.myTaskStatus("review").exclude)
    }

    func testSubtitlesSkipEmptyParts() {
        XCTAssertEqual(FlowLogic.joinSubtitle("7", nil, " ", "Launch"), "7 · Launch")
        XCTAssertNil(FlowLogic.joinSubtitle(nil, ""))
    }

    func testProgressReadsTheDecimalString() {
        XCTAssertEqual(FlowLogic.progress("42.5"), 42.5)
        XCTAssertEqual(FlowLogic.progress(nil), 0)
        XCTAssertEqual(FlowLogic.progress("NaN"), 0)
        XCTAssertEqual(FlowLogic.percent(42.5), "43")
    }

    func testProjectStatusesShareOneSpelling() {
        XCTAssertEqual(FlowLogic.projectStatusKey("On Hold"), "onhold")
        XCTAssertEqual(FlowLogic.projectStatusKey("OnHold"), "onhold")
        XCTAssertEqual(FlowLogic.projectStatusKey("on_hold"), "onhold")
    }

    // MARK: Colours

    func testColoursReadHexAndTailwind() {
        XCTAssertEqual(FlowLogic.colorRGB("#3b82f6"), 0x3B82F6)
        XCTAssertEqual(FlowLogic.colorRGB("#abc"), 0xAABBCC)
        XCTAssertEqual(FlowLogic.colorRGB("#112233ff"), 0x112233)
        XCTAssertEqual(FlowLogic.colorRGB("bg-green-500"), 0x22C55E)
        XCTAssertEqual(FlowLogic.colorRGB("chartreuse"), FlowLogic.brandRGB)
        XCTAssertEqual(FlowLogic.colorRGB(nil), FlowLogic.brandRGB)
    }

    // MARK: Assignees and labels

    func testAssigneeIDsPreferTheList() {
        XCTAssertEqual(FlowLogic.assigneeIDs(task(assigneeID: "u9", assigneeIDs: ["u1", "u2"])), ["u1", "u2"])
        XCTAssertEqual(FlowLogic.assigneeIDs(task(assigneeID: "u9")), ["u9"])
        XCTAssertEqual(FlowLogic.assigneeIDs(task()), [])
    }

    func testAssigneesShowByName() {
        let members = [
            ProjectMember(id: "pm1", userID: "u1", name: "Ann", email: nil),
            ProjectMember(id: "pm2", userID: "u2", name: nil, email: "bob@example.test"),
        ]
        XCTAssertEqual(FlowLogic.assigneeDisplay(task(assigneeIDs: ["u1", "u2", "u3"]), members: members), "Ann, bob@example.test, u3")
        XCTAssertEqual(
            FlowLogic.assigneeDisplay(task(assigneeIDs: ["u1"], assignees: [TaskPerson(id: "u1", name: "Cleo", email: nil, avatar: nil)]), members: members),
            "Cleo"
        )
        XCTAssertNil(FlowLogic.assigneeDisplay(task(), members: members))
    }

    func testLabelNamesFromAnOlderBuildBecomeIDs() {
        let labels = [TaskLabel(id: "lbl_1", name: "Bug", color: "#ef4444"), TaskLabel(id: "lbl_2", name: "UX", color: "#3b82f6")]
        XCTAssertEqual(FlowLogic.resolveLabelIDs(["lbl_1", "UX", "Gone", "Bug"], labels: labels), ["lbl_1", "lbl_2", "Gone"])
        XCTAssertEqual(FlowLogic.labels(for: ["lbl_2"], in: labels), [labels[1]])
    }

    func testANewLabelNeedsAFreshName() {
        let labels = [TaskLabel(id: "lbl_1", name: "Bug", color: "#ef4444")]
        XCTAssertEqual(FlowLogic.newLabelProblem("  ", labels: labels), .empty)
        XCTAssertEqual(FlowLogic.newLabelProblem(" bug ", labels: labels), .duplicate)
        XCTAssertNil(FlowLogic.newLabelProblem("Feature", labels: labels))
    }

    func testToggleAddsAndRemoves() {
        XCTAssertEqual(FlowLogic.toggle(["a"], "b"), ["a", "b"])
        XCTAssertEqual(FlowLogic.toggle(["a", "b"], "b"), ["a"])
    }

    // MARK: The task form

    func testCustomHoursAcceptNumbersOnly() {
        XCTAssertEqual(FlowLogic.parseHours(" 2.5 "), "2.5")
        XCTAssertEqual(FlowLogic.parseHours("2,5"), "2.5")
        XCTAssertEqual(FlowLogic.parseHours(""), "")
        XCTAssertNil(FlowLogic.parseHours("two"))
        XCTAssertNil(FlowLogic.parseHours("-1"))
    }

    func testEstimatesShowAsThePresetsDo() {
        XCTAssertEqual(FlowLogic.hoursText(""), .notSet)
        XCTAssertEqual(FlowLogic.hoursText("0.25"), .minutes(15))
        XCTAssertEqual(FlowLogic.hoursText("1"), .oneHour)
        XCTAssertEqual(FlowLogic.hoursText("1.5"), .hours("1.5"))
        XCTAssertEqual(FlowLogic.hoursText("3.00"), .hours("3"))
        XCTAssertEqual(FlowLogic.hoursText("lots"), .raw("lots"))
        XCTAssertTrue(FlowLogic.isPresetHours("4"))
        XCTAssertFalse(FlowLogic.isPresetHours("3"))
    }

    func testAnEditStartsFromTheTask() {
        var item = task(assigneeID: "u1", labels: ["lbl_1"])
        item.description = "Notes"
        item.startDate = "2026-12-01"
        item.dueDate = "2026-12-05T00:00:00.000Z"
        item.estimatedHours = "2.50"
        let draft = FlowLogic.draft(of: item)
        XCTAssertEqual(draft.title, "Ship it")
        XCTAssertEqual(draft.description, "Notes")
        XCTAssertEqual(draft.startDate, day(2026, 12, 1))
        XCTAssertEqual(draft.dueDate, day(2026, 12, 5))
        XCTAssertEqual(draft.estimatedHours, "2.5")
        XCTAssertEqual(draft.assigneeIDs, ["u1"])
        XCTAssertEqual(draft.labels, ["lbl_1"])
    }

    // MARK: Time

    func testAWeekRunsMondayToSunday() {
        let week = FlowLogic.week(of: day(2026, 12, 3))
        XCTAssertEqual(week.start, day(2026, 11, 30))
        XCTAssertEqual(week.end, day(2026, 12, 6))
        XCTAssertEqual(FlowLogic.weekStart(day(2026, 12, 6)), day(2026, 11, 30))
        XCTAssertEqual(FlowLogic.weekStart(day(2026, 11, 30)), day(2026, 11, 30))
    }

    func testElapsedReadsAsAClock() {
        let start = Date(timeIntervalSince1970: 1_796_288_400)
        XCTAssertEqual(FlowLogic.elapsed(since: start, now: start.addingTimeInterval(247)), "4:07")
        XCTAssertEqual(FlowLogic.elapsed(since: start, now: start.addingTimeInterval(3847)), "1:04:07")
        XCTAssertEqual(FlowLogic.elapsed(since: start, now: start.addingTimeInterval(-5)), "0:00")
    }

    func testMinutesSplitIntoHours() {
        XCTAssertEqual(FlowLogic.splitMinutes(65).hours, 1)
        XCTAssertEqual(FlowLogic.splitMinutes(65).minutes, 5)
        XCTAssertEqual(FlowLogic.splitMinutes(44.6).minutes, 45)
        XCTAssertEqual(FlowLogic.minutes("30.5"), 30.5)
        XCTAssertEqual(FlowLogic.minutes(nil), 0)
    }

    func testLoggedTimeIsOneMinuteToADay() {
        XCTAssertEqual(FlowLogic.parseLoggedMinutes(hours: "1", minutes: "30"), 90)
        XCTAssertEqual(FlowLogic.parseLoggedMinutes(hours: "", minutes: "45"), 45)
        XCTAssertEqual(FlowLogic.parseLoggedMinutes(hours: "24", minutes: ""), 1440)
        XCTAssertNil(FlowLogic.parseLoggedMinutes(hours: "", minutes: ""))
        XCTAssertNil(FlowLogic.parseLoggedMinutes(hours: "24", minutes: "1"))
        XCTAssertNil(FlowLogic.parseLoggedMinutes(hours: "x", minutes: "1"))
    }

    func testEntriesGroupByDayNewestFirst() {
        let monday = day(2026, 11, 30)
        let entries = [
            TimeEntry(id: "te_1", date: monday, minutes: 30, projectID: "p", taskID: "t", taskTitle: "Ship it", description: nil),
            TimeEntry(id: "te_2", date: monday.adding(days: 2), minutes: 60, projectID: nil, taskID: nil, taskTitle: nil, description: "Calls"),
            TimeEntry(id: "te_3", date: monday, minutes: 15, projectID: "p", taskID: nil, taskTitle: nil, description: nil),
        ]
        let days = FlowLogic.groupByDay(entries)
        XCTAssertEqual(days.map(\.date), [monday.adding(days: 2), monday])
        XCTAssertEqual(days[1].minutes, 45)
        XCTAssertEqual(days[1].entries.map(\.id), ["te_1", "te_3"])
    }

    func testLogTimeOffersTheLastSevenDays() {
        let days = FlowLogic.loggableDays(today: day(2026, 12, 3))
        XCTAssertEqual(days.count, 7)
        XCTAssertEqual(days.first, day(2026, 12, 3))
        XCTAssertEqual(days.last, day(2026, 11, 27))
    }

    // MARK: The board viewer

    func testZoomStepsStayInRange() {
        XCTAssertEqual(FlowLogic.nextZoom(1, up: true), 1.5)
        XCTAssertEqual(FlowLogic.nextZoom(4, up: true), 4)
        XCTAssertEqual(FlowLogic.nextZoom(1, up: false), 1)
        XCTAssertEqual(FlowLogic.nextZoom(3, up: false), 2)
    }

    func testTheSVGSizeComesFromItsRoot() {
        let size = FlowLogic.svgSize(#"<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600.5"><rect width="1" height="1"/></svg>"#)
        XCTAssertEqual(size?.width, 800)
        XCTAssertEqual(size?.height, 600.5)
        XCTAssertNil(FlowLogic.svgSize(#"<svg viewBox="0 0 10 10"></svg>"#))
        XCTAssertNil(FlowLogic.svgSize("not an svg"))
    }

    func testTheBoardPageCarriesOnlyTheImage() {
        let page = FlowLogic.boardPage(svg: #"<svg width="1" height="1"></svg>"#, zoom: 2, background: "#ffffff")
        XCTAssertTrue(page.contains("width:200vw"))
        XCTAssertTrue(page.contains("data:image/svg+xml;base64,"))
        XCTAssertFalse(page.contains("<script"))
    }

    // MARK: Links and notifications

    func testAPushOpensItsTaskOrProject() {
        XCTAssertEqual(FlowLogic.route(forPush: ["projectId": "proj_1", "taskId": "task_1"]), .task(projectID: "proj_1", taskID: "task_1"))
        XCTAssertEqual(
            FlowLogic.route(forPush: ["actionUrl": "/weldflow/project/proj_1?tab=tasks", "entityType": "task", "entityId": "task_2"]),
            .task(projectID: "proj_1", taskID: "task_2")
        )
        XCTAssertEqual(FlowLogic.route(forPush: ["projectId": "proj_1", "entityType": "comment", "entityId": "c_1"]), .project(projectID: "proj_1"))
        XCTAssertNil(FlowLogic.route(forPush: ["taskId": "task_1"]))
        XCTAssertNil(FlowLogic.route(forPush: ["projectId": "../etc"]))
        XCTAssertEqual(FlowLogic.taskID(fromPush: ["projectId": "proj_1", "taskId": "task_1"]), "task_1")
    }

    func testLinksFollowTheExpoRoutes() {
        XCTAssertEqual(FlowLogic.route(forLink: "weldflow://"), .home)
        XCTAssertEqual(FlowLogic.route(forLink: "weldflow://(tabs)/projects"), .projects)
        XCTAssertEqual(FlowLogic.route(forLink: "weldflow://my-tasks"), .myTasks)
        XCTAssertEqual(FlowLogic.route(forLink: "weldflow://my-tasks?new=1"), .pickProjectForTask)
        XCTAssertEqual(FlowLogic.route(forLink: "weldflow://more"), .more)
        XCTAssertEqual(FlowLogic.route(forLink: "weldflow://time"), .time)
        XCTAssertEqual(FlowLogic.route(forLink: "weldflow://settings"), .settings)
        XCTAssertEqual(FlowLogic.route(forLink: "weldflow://settings/privacy"), .privacy)
        XCTAssertEqual(FlowLogic.route(forLink: "weldflow://project/proj_1"), .project(projectID: "proj_1"))
        XCTAssertEqual(FlowLogic.route(forLink: "weldflow://sprint/proj_1"), .sprintBoard(projectID: "proj_1"))
        XCTAssertEqual(FlowLogic.route(forLink: "weldflow://boards/proj_1"), .boards(projectID: "proj_1"))
        XCTAssertEqual(FlowLogic.route(forLink: "weldflow://board/wb_1?name=Road%20map&legacy=1"), .board(boardID: "wb_1", name: "Road map", legacy: true))
        XCTAssertEqual(FlowLogic.route(forLink: "weldflow://task/proj_1/task_1"), .task(projectID: "proj_1", taskID: "task_1"))
        XCTAssertEqual(FlowLogic.route(forLink: "weldflow://task/new/proj_1"), .newTask(projectID: "proj_1"))
        XCTAssertEqual(FlowLogic.route(forLink: "weldflow://task/edit/proj_1/task_1"), .editTask(projectID: "proj_1", taskID: "task_1"))
    }

    func testOtherLinksAreIgnored() {
        XCTAssertNil(FlowLogic.route(forLink: "weldflow://sso-callback?code=x"))
        XCTAssertNil(FlowLogic.route(forLink: "https://weldsuite.eu/weldflow"))
        XCTAssertNil(FlowLogic.route(forLink: "weldflow://project/a%2Fb"))
        XCTAssertNil(FlowLogic.route(forLink: "weldflow://task/proj_1"))
        XCTAssertEqual(FlowLogic.route(forLink: "weldflow://board/wb_1?name=%zz"), .board(boardID: "wb_1", name: nil, legacy: false))
        XCTAssertNil(FlowLogic.route(forLink: nil))
    }
}

/// The server's JSON read by the generated types and mapped; the requests the
/// app sends. The same cases as FlowRepositoryTest.kt in the Android app.
final class FlowStoreMappingTests: XCTestCase {
    private func decode<T: Decodable>(_ type: T.Type, _ json: String) throws -> T {
        try JSONDecoder().decode(type, from: Data(json.utf8))
    }

    private func object(_ value: some Encodable) throws -> [String: Any] {
        let data = try JSONEncoder().encode(value)
        return try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
    }

    func testAProjectPageMaps() throws {
        let page = try decode(Components.Schemas.ProjectList.self, """
        {"data":[{"id":"proj_1","name":"Launch","code":"LCH","description":" ","status":"On Hold","startDate":null,
        "endDate":"2026-12-20","isActive":true,"color":"bg-blue-500","totalTasks":4,"completedTasks":1,"openTasks":3,
        "progress":"25.00","createdAt":"2026-11-01T10:00:00.000Z","updatedAt":"2026-11-02T10:00:00.000Z"}],
        "pagination":{"totalCount":1,"hasMore":false,"cursor":null}}
        """)
        let project = FlowStore.project(page.data[0])
        XCTAssertEqual(project.code, "LCH")
        XCTAssertNil(project.description)
        XCTAssertEqual(FlowLogic.day(project.endDate), Day(year: 2026, month: 12, day: 20))
        XCTAssertEqual(project.progress, 25)
        XCTAssertEqual(project.openTasks, 3)
        XCTAssertNil(page.pagination.cursor)
    }

    func testATaskPageMaps() throws {
        let page = try decode(Components.Schemas.TaskList.self, """
        {"data":[{"id":"task_1","projectId":null,"title":"Ship it","status":"in_progress","priority":"high","number":7,
        "labels":["lbl_1"],"tags":["", "beta"],"assigneeId":"u1","assigneeIds":null,"assignee":{"id":"u1","name":"Ann","email":null,"avatar":null},
        "dueDate":"2026-12-05","estimatedHours":"2.50","subtaskCount":3,"completedSubtaskCount":1,
        "project":{"id":"proj_1","name":"Launch","color":null,"status":"Active"}}],
        "pagination":{"totalCount":12,"hasMore":true,"cursor":"c1"}}
        """)
        let task = FlowStore.task(page.data[0])
        XCTAssertEqual(task.projectID, "proj_1")
        XCTAssertEqual(task.projectName, "Launch")
        XCTAssertEqual(task.tags, ["beta"])
        XCTAssertEqual(task.assignees.map(\.name), ["Ann"])
        XCTAssertEqual(task.assigneeIDs, [])
        XCTAssertEqual(task.subtaskCount, 3)
        XCTAssertEqual(page.pagination.cursor, "c1")
    }

    func testTheAgileFieldsMap() throws {
        let project = try decode(Components.Schemas.ProjectResponse.self, """
        {"data":{"id":"proj_1","name":"Launch","status":"Active","isActive":true,"totalTasks":0,"completedTasks":0,"openTasks":0,"progress":"0.00",
        "settings":{"tabs":{"hidden":[]},"delivery":{"approach":"hybrid","sprintLengthDays":14,
        "itemTypes":{"naming":"story","featureLevel":true,"enabled":["epic"]},"wipLimits":{"stg_1":3},"definitionOfDone":[]}}}}
        """)
        XCTAssertEqual(FlowStore.project(project.data).delivery, Delivery(approach: "hybrid", userStories: true, featureLevel: true))

        let task = try decode(Components.Schemas.TaskResponse.self, """
        {"data":{"id":"task_1","title":"Ship it","status":"todo","priority":"high","type":"bug","storyPoints":5,"epicId":"task_9","sprintId":"spr_1","stageId":""}}
        """)
        let item = FlowStore.task(task.data)
        XCTAssertEqual(item.type, "bug")
        XCTAssertEqual(item.storyPoints, 5)
        XCTAssertEqual(item.epicID, "task_9")
        XCTAssertNil(item.stageID)

        let sprints = try decode(Components.Schemas.SprintList.self, """
        {"data":[{"id":"spr_1","projectId":"proj_1","name":"Sprint 1","goal":" ","status":"active","startDate":"2026-11-30T00:00:00.000Z",
        "endDate":null,"velocity":null}],"pagination":{"totalCount":1,"hasMore":false,"cursor":null}}
        """)
        XCTAssertEqual(FlowStore.sprint(sprints.data[0]), Sprint(id: "spr_1", name: "Sprint 1", goal: nil, startDate: "2026-11-30T00:00:00.000Z", endDate: nil))

        let stages = try decode(Components.Schemas.StageList.self, """
        {"data":[{"id":"stg_1","name":"Building","color":null,"position":1,"systemStatus":"in_progress","usageCount":2}]}
        """)
        XCTAssertEqual(FlowStore.stage(stages.data[0]), Stage(id: "stg_1", name: "Building", color: nil, status: "in_progress"))
    }

    func testAMoveSendsOnlyTheColumn() throws {
        let body = try object(Components.Schemas.UpdateTaskRequest(stageId: "stg_1"))
        XCTAssertEqual(Set(body.keys), ["stageId"])
    }

    func testMembersTimersEntriesAndBoardsMap() throws {
        let members = try decode(Components.Schemas.ProjectMemberListResponse.self, """
        {"data":[{"id":"pm_1","projectId":"proj_1","userId":"u1","role":"member","user":{"id":"u1","name":"Ann","email":"ann@example.test","avatar":null}}]}
        """)
        XCTAssertEqual(FlowStore.member(members.data[0]), ProjectMember(id: "pm_1", userID: "u1", name: "Ann", email: "ann@example.test"))

        let running = try decode(Components.Schemas.RunningTimerResponse.self, """
        {"data":{"id":"tmr_1","projectId":"proj_1","taskId":"task_1","userId":"u1","startedAt":"2026-12-03T09:00:00.000Z","description":null,"billable":true}}
        """)
        let timer = try XCTUnwrap(running.data.flatMap { FlowStore.timer($0.value1) })
        XCTAssertEqual(timer.taskID, "task_1")
        XCTAssertNil(try decode(Components.Schemas.RunningTimerResponse.self, #"{"data":null}"#).data)

        let entries = try decode(Components.Schemas.TimeEntryList.self, """
        {"data":[{"id":"te_1","userId":"u1","date":"2026-12-01","duration":"90.00","task":{"id":"task_1","title":"Ship it"}},
        {"id":"te_2","userId":"u1","date":"someday","duration":"5"}],"pagination":{"totalCount":2,"hasMore":false,"cursor":null}}
        """)
        let mapped = entries.data.compactMap { FlowStore.timeEntry($0) }
        XCTAssertEqual(mapped.map(\.id), ["te_1"])
        XCTAssertEqual(mapped[0].minutes, 90)
        XCTAssertEqual(mapped[0].taskTitle, "Ship it")

        let boards = try decode(Components.Schemas.BoardList.self, """
        {"data":[{"id":"wb_1","name":"Road map","revision":0,"role":"editor","canEdit":true,"legacy":true,"updatedAt":"2026-12-01T10:00:00Z"}],
        "pagination":{"totalCount":1,"hasMore":false,"cursor":null}}
        """)
        let board = FlowStore.board(boards.data[0])
        XCTAssertTrue(board.legacy)
        XCTAssertNotNil(board.updatedAt)
    }

    func testANewTaskLeavesEmptyFieldsOut() throws {
        var draft = TaskDraft()
        draft.title = "  Ship it "
        let body = try object(FlowStore.createRequest(draft, labels: []))
        XCTAssertEqual(Set(body.keys), ["title", "status", "priority", "type", "isBillable"])
        XCTAssertEqual(body["title"] as? String, "Ship it")
        XCTAssertEqual(body["type"] as? String, "task")
    }

    func testAnEditAlwaysSendsLabelsAndAssignees() throws {
        var draft = TaskDraft()
        draft.title = "Ship it"
        let body = try object(FlowStore.updateRequest(draft, labels: []))
        XCTAssertEqual(Set(body.keys), ["title", "status", "priority", "labels", "assigneeIds"])
        XCTAssertEqual(body["labels"] as? [String], [])

        draft.dueDate = Day(year: 2026, month: 12, day: 5)
        draft.assigneeIDs = ["u1", "u2"]
        let full = try object(FlowStore.updateRequest(draft, labels: []))
        XCTAssertEqual(full["dueDate"] as? String, "2026-12-05")
        XCTAssertEqual(full["assigneeId"] as? String, "u1")
    }
}
