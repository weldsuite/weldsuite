import SwiftUI
import XCTest
@testable import WeldCRM

final class WeldCRMTests: XCTestCase {
    func testTheAppHasAName() {
        XCTAssertFalse(CRMStrings.appName.isEmpty)
    }
}

/// The People and Companies grid.
final class RecordTableTests: XCTestCase {
    private struct Row: Identifiable {
        let id: String
        var phone: String?
        var status: String?
    }

    /// A column nobody has a value for would otherwise vanish, and the values
    /// after it slide under the wrong column names.
    @MainActor
    func testAColumnWithoutValuesKeepsItsWidth() async throws {
        let size = try await columnsSize(
            [
                RecordTableColumn(id: "phone", title: "Phone", icon: "lucide-phone", width: 300) { $0.phone },
                RecordTableColumn(id: "status", title: "Status", icon: "lucide-circle-check", width: 400, style: .status) { $0.status },
            ],
            rows: [Row(id: "1", status: "active"), Row(id: "2", status: "prospect")]
        )
        XCTAssertEqual(size.width, 700, accuracy: 1)
        XCTAssertEqual(size.height, 80, accuracy: 1)
    }

    /// Values below an empty cell would otherwise move up, beside another record.
    @MainActor
    func testAnEmptyCellKeepsItsRowsHeight() async throws {
        let size = try await columnsSize(
            [RecordTableColumn(id: "phone", title: "Phone", icon: "lucide-phone", width: 700) { $0.phone }],
            rows: [Row(id: "1"), Row(id: "2", phone: "+31 20 555 01 42")]
        )
        XCTAssertEqual(size.width, 700, accuracy: 1)
        XCTAssertEqual(size.height, 80, accuracy: 1)
    }

    /// The size of the columns that slide sideways, in a table on a phone's screen.
    @MainActor
    private func columnsSize(_ columns: [RecordTableColumn<Row>], rows: [Row]) async throws -> CGSize {
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 400, height: 800))
        window.rootViewController = UIHostingController(rootView: RecordTable(
            nameTitle: "Name", nameWidth: 260, name: { $0.id }, initials: { $0.id },
            columns: columns, rows: rows, actions: { _ in [] }, onOpen: { _ in }, onLastRow: {}
        ))
        window.isHidden = false
        defer { window.isHidden = true }
        for _ in 0..<50 {
            window.layoutIfNeeded()
            // The columns' scroll view is the one inside the page's.
            if let columns = Self.scrollViews(in: window).first(where: { Self.isInsideScrollView($0) }), columns.contentSize.width > 0 {
                return columns.contentSize
            }
            try await Task.sleep(for: .milliseconds(100))
        }
        return try XCTUnwrap(nil, "The table has no columns that slide sideways")
    }

    @MainActor
    private static func scrollViews(in view: UIView) -> [UIScrollView] {
        view.subviews.flatMap { [$0 as? UIScrollView].compactMap { $0 } + scrollViews(in: $0) }
    }

    @MainActor
    private static func isInsideScrollView(_ view: UIView) -> Bool {
        var parent = view.superview
        while let current = parent {
            if current is UIScrollView { return true }
            parent = current.superview
        }
        return false
    }
}

/// A built-in status reads in the user's language until the workspace renames it.
final class CRMStatusTests: XCTestCase {
    func testABuiltInStatusIsTranslatedUntilRenamed() {
        XCTAssertTrue(CRMLogic.isUnrenamedBuiltIn(slug: "prospect", name: "Prospect"))
        XCTAssertFalse(CRMLogic.isUnrenamedBuiltIn(slug: "prospect", name: "Lead in"))
        XCTAssertFalse(CRMLogic.isUnrenamedBuiltIn(slug: "on_hold", name: "Active"))
        XCTAssertEqual(statusLabel(StatusOption(value: "on_hold", label: "On hold", color: nil)), "On hold")
        XCTAssertEqual(Set(CRMLogic.builtInStatuses.map(\.value)), Set(CRMLogic.builtInStatusNames.keys))
    }
}

/// The rules of `CRMLogic` (the Android app's `CrmLogic.kt`).
final class CRMLogicTests: XCTestCase {
    private var utc: Calendar {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "UTC") ?? .current
        return calendar
    }

    private let today = Day(year: 2026, month: 12, day: 3)

    private func task(_ id: String, due: String?, completed: Bool = false) -> CRMTask {
        CRMTask(
            id: id, number: nil, title: "Task \(id)", description: nil, status: completed ? "done" : "todo",
            completed: completed, priority: nil, dueDate: due, labels: [], repeat: nil, assignees: [], record: nil,
            createdAt: "2026-11-01T09:00:00.000Z"
        )
    }

    private func deal(_ value: String?, _ currency: String?) -> Deal {
        Deal(
            id: "opp_\(value ?? "none")", name: "Deal", value: value, currency: currency, stageId: nil, pipelineId: nil,
            status: "open", companyId: nil, companyName: nil, primaryContactId: nil, expectedCloseDate: nil,
            actualCloseDate: nil, probability: nil, description: nil, ownerId: nil, leadSource: nil, type: nil,
            nextStep: nil, tags: [], customFields: [:], createdAt: "2026-11-01T09:00:00.000Z", updatedAt: "2026-11-01T09:00:00.000Z"
        )
    }

    private func field(_ type: String, options: [CustomFieldOption] = []) -> CustomFieldDefinition {
        CustomFieldDefinition(id: "cf_1", slug: "field", name: "Field", fieldType: type, options: options, required: false)
    }

    // MARK: Links

    func testARecordLinkOpensTheRecordWithItsTab() {
        XCTAssertEqual(
            CRMLogic.routeForLink("weldcrm://company/comp_1?name=Acme&tab=deals"),
            .company(id: "comp_1", name: "Acme", tab: "deals", edit: false)
        )
        XCTAssertEqual(CRMLogic.routeForLink("weldcrm://person/pers_1?edit=true"), .person(id: "pers_1", edit: true))
    }

    func testNewLinksOpenTheForms() {
        XCTAssertEqual(CRMLogic.routeForLink("weldcrm://company/new"), .newCompany)
        XCTAssertEqual(
            CRMLogic.routeForLink("weldcrm://person/new?companyId=comp_1&companyName=Acme%20BV"),
            .newPerson(companyId: "comp_1", companyName: "Acme BV")
        )
        XCTAssertEqual(
            CRMLogic.routeForLink("weldcrm://note/new?recordKind=person&recordId=pers_1&recordName=Ann"),
            .note(id: nil, record: RecordRef(kind: .person, id: "pers_1", name: "Ann"))
        )
        XCTAssertEqual(CRMLogic.routeForLink("weldcrm://activity/new?opportunityId=opp_1"), .newActivity(record: nil, opportunityId: "opp_1"))
        XCTAssertEqual(
            CRMLogic.routeForLink("weldcrm://deal/new?pipelineId=pipe_1&stageId=stage_2"),
            .newDeal(NewDealRoute(pipelineId: "pipe_1", stageId: "stage_2"))
        )
    }

    func testTabLinksCarryTheirRequests() {
        XCTAssertEqual(CRMLogic.routeForLink("weldcrm://"), .home)
        XCTAssertEqual(CRMLogic.routeForLink("weldcrm://companies?filter=leads"), .companies(filter: "leads"))
        XCTAssertEqual(CRMLogic.routeForLink("weldcrm://tasks?new=1"), .tasks(create: true))
        XCTAssertEqual(CRMLogic.routeForLink("weldcrm://deals?new=1"), .deals(create: true))
        XCTAssertEqual(CRMLogic.routeForLink("/(tabs)/people"), .people(filter: nil))
        XCTAssertEqual(CRMLogic.routeForLink("weldcrm://lists/list_1?kind=company"), .listDetail(id: "list_1", name: nil, kind: .company))
        XCTAssertEqual(CRMLogic.routeForLink("weldcrm://sequences/seq_1?name=Welcome"), .sequenceDetail(id: "seq_1", name: "Welcome"))
    }

    func testOtherLinksOpenNothing() {
        XCTAssertNil(CRMLogic.routeForLink("weldcrm://sso-callback?code=abc"))
        XCTAssertNil(CRMLogic.routeForLink("https://weldsuite.eu/weldcrm"))
        XCTAssertNil(CRMLogic.routeForLink("weldcrm://deal/opp%201"))
        XCTAssertNil(CRMLogic.routeForLink(nil))
        XCTAssertNil(CRMLogic.routeForLink("   "))
    }

    // MARK: Pushes

    func testAPushOpensItsRoute() {
        XCTAssertEqual(CRMLogic.routeForPush(["route": "weldcrm://deal/opp_1"]), .deal(id: "opp_1"))
    }

    func testAPushOpensTheRecordItNames() {
        XCTAssertEqual(CRMLogic.routeForPush(["entityType": "customer", "entityId": "comp_1"]), .company(id: "comp_1"))
        XCTAssertEqual(CRMLogic.routeForPush(["entityType": "contact", "entityId": "pers_1"]), .person(id: "pers_1"))
        XCTAssertEqual(CRMLogic.routeForPush(["entityType": "opportunity", "entityId": "opp_1"]), .deal(id: "opp_1"))
        XCTAssertEqual(CRMLogic.routeForPush(["entityType": "crm_sequence", "entityId": "seq_1"]), .sequenceDetail(id: "seq_1"))
    }

    func testAPushFallsBackToItsPlatformLink() {
        XCTAssertEqual(
            CRMLogic.routeForPush(["actionUrl": "https://weldsuite.eu/weldcrm/companies?stack=company:comp_9"]),
            .company(id: "comp_9")
        )
        XCTAssertEqual(CRMLogic.routeForPush(["actionUrl": "https://weldsuite.eu/weldcrm/sequences/seq_2"]), .sequenceDetail(id: "seq_2"))
        XCTAssertEqual(CRMLogic.routeForPush(["actionUrl": "/weldcrm/tasks"]), .tasks())
        XCTAssertEqual(CRMLogic.routeForPush(["entityType": "task", "entityId": "task_1"]), .tasks())
        XCTAssertEqual(CRMLogic.routeForPush([:]), .home)
    }

    // MARK: Validation

    func testAPersonNeedsAName() {
        XCTAssertEqual(CRMLogic.validatePerson(firstName: " ", lastName: "", email: ""), ["firstName": .required])
        XCTAssertEqual(CRMLogic.validatePerson(firstName: "", lastName: "de Vries", email: "ann@"), ["email": .invalidEmail])
        XCTAssertEqual(CRMLogic.validatePerson(firstName: "Ann", lastName: "", email: "ann@example.com"), [:])
    }

    func testEmailAddresses() {
        XCTAssertTrue(CRMLogic.isValidEmail("ann@example.com"))
        XCTAssertTrue(CRMLogic.isValidEmail("  ann@sub.example.nl "))
        XCTAssertFalse(CRMLogic.isValidEmail("ann@example"))
        XCTAssertFalse(CRMLogic.isValidEmail("ann@.com"))
        XCTAssertFalse(CRMLogic.isValidEmail("ann@x.c"))
        XCTAssertFalse(CRMLogic.isValidEmail("a b@example.com"))
        XCTAssertFalse(CRMLogic.isValidEmail("@example.com"))
    }

    func testACompanysDetails() {
        XCTAssertEqual(
            CRMLogic.validateCompanyDetails(name: "", email: "nope", website: "weldsuite", employees: "ten"),
            ["name": .required, "email": .invalidEmail, "website": .invalidUrl, "employeeCount": .invalidEmployees]
        )
        XCTAssertEqual(CRMLogic.validateCompanyDetails(name: "Acme", email: "", website: "https://acme.eu/about", employees: "10-50"), [:])
        XCTAssertNil(CRMLogic.checkEmployeeCount("1000+"))
        XCTAssertEqual(CRMLogic.checkWebsite("http://.com"), .invalidUrl)
    }

    func testAmounts() {
        XCTAssertEqual(CRMLogic.parseAmountInput("12,50"), 12.5)
        XCTAssertEqual(CRMLogic.parseAmountInput(" 99.9 "), 99.9)
        XCTAssertNil(CRMLogic.parseAmountInput(""))
        XCTAssertNil(CRMLogic.parseAmountInput("abc"))
        XCTAssertEqual(CRMLogic.validateDeal(name: "Renewal", value: "-1"), ["value": .invalidNumber])
        XCTAssertEqual(CRMLogic.validateDeal(name: "", value: ""), ["name": .required])
    }

    func testTypedDays() {
        XCTAssertEqual(CRMLogic.parseDayInput("2026-12-03"), .success(today))
        XCTAssertEqual(CRMLogic.parseDayInput(""), .success(nil))
        XCTAssertEqual(CRMLogic.parseDayInput("2026-02-30"), .failure(.invalidDate))
        XCTAssertEqual(CRMLogic.parseDayInput("3 Dec"), .failure(.invalidDate))
    }

    // MARK: Tasks

    func testTasksFallInTheirSectionsInOrder() {
        let tasks = [
            task("later", due: "2026-12-20"),
            task("none", due: nil),
            task("done", due: "2026-12-01", completed: true),
            task("week", due: "2026-12-08"),
            task("tomorrow", due: "2026-12-04"),
            task("today", due: "2026-12-03"),
            task("overdue", due: "2026-12-01"),
        ]
        let groups = CRMLogic.groupTasks(tasks, today: today, calendar: utc)
        XCTAssertEqual(groups.map(\.section), [.overdue, .today, .tomorrow, .thisWeek, .later, .noDate, .completed])
        XCTAssertEqual(groups.map { $0.tasks.map(\.id) }, [["overdue"], ["today"], ["tomorrow"], ["week"], ["later"], ["none"], ["done"]])
    }

    func testEmptySectionsAreLeftOut() {
        let groups = CRMLogic.groupTasks([task("a", due: nil), task("b", due: nil)], today: today, calendar: utc)
        XCTAssertEqual(groups.map(\.section), [.noDate])
        XCTAssertEqual(groups.first?.tasks.map(\.id), ["a", "b"])
    }

    func testATimestampDueDateFallsOnItsDay() {
        XCTAssertEqual(CRMLogic.sectionFor(task("t", due: "2026-12-03T12:00:00.000Z"), today: today, calendar: utc), .today)
    }

    func testADueDateIsADayInTheWorkspacesTimeZone() throws {
        var newYork = Calendar(identifier: .gregorian)
        newYork.timeZone = try XCTUnwrap(TimeZone(identifier: "America/New_York"))
        // A day sent without a time stays that day west of UTC.
        XCTAssertEqual(CRMLogic.dueDay("2026-12-03T00:00:00.000Z", calendar: newYork), Day(year: 2026, month: 12, day: 3))
        XCTAssertEqual(CRMLogic.dueDay("2026-12-03T02:00:00.000Z", calendar: newYork), Day(year: 2026, month: 12, day: 2))
        XCTAssertEqual(CRMLogic.dueDateString(Day(year: 2026, month: 12, day: 3), calendar: newYork), "2026-12-03T17:00:00.000Z")
    }

    func testDueTodayIsTheOpenTasksUpToToday() {
        let tasks = [
            task("today", due: "2026-12-03"),
            task("tomorrow", due: "2026-12-04"),
            task("overdue", due: "2026-12-01"),
            task("done", due: "2026-12-02", completed: true),
            task("none", due: nil),
        ]
        XCTAssertEqual(CRMLogic.dueToday(tasks, today: today, calendar: utc).map(\.id), ["overdue", "today"])
    }

    func testOldStatusesAreMapped() {
        XCTAssertEqual(CRMLogic.normalizeTaskStatus("in-progress"), "in_progress")
        XCTAssertEqual(CRMLogic.normalizeTaskStatus("completed"), "done")
        XCTAssertEqual(CRMLogic.normalizeTaskStatus("weird"), "todo")
        XCTAssertEqual(CRMLogic.normalizeTaskStatus(nil), "todo")
    }

    func testAnUnchangedRepeatKeepsItsInterval() {
        let custom = TaskRepeat(frequency: "weekly", interval: 3, unit: "week")
        XCTAssertEqual(CRMLogic.repeatInput(frequency: "weekly", original: custom), custom)
        XCTAssertEqual(CRMLogic.repeatInput(frequency: "daily", original: custom), TaskRepeat(frequency: "daily"))
        XCTAssertNil(CRMLogic.repeatInput(frequency: nil, original: custom))
    }

    // MARK: Notes

    func testTheFirstHeadingIsTheTitle() {
        let parts = CRMLogic.splitNote("<h1>Call Ann</h1><p>About the renewal</p><p>Next week</p>")
        XCTAssertEqual(parts, NoteParts(title: "Call Ann", text: "About the renewal\nNext week"))
    }

    func testANoteWithoutHeadingIsAllText() {
        XCTAssertEqual(CRMLogic.splitNote("<p>Just text &amp; more</p>"), NoteParts(title: "", text: "Just text & more"))
        XCTAssertEqual(CRMLogic.splitNote(nil), NoteParts(title: "", text: ""))
    }

    func testANoteIsBuiltAsTheEditorWritesIt() {
        XCTAssertEqual(
            CRMLogic.buildNoteHtml(NoteParts(title: "A <b>", text: "One\n\nTwo")),
            "<h1>A &lt;b&gt;</h1><p>One</p><p></p><p>Two</p>"
        )
        XCTAssertEqual(CRMLogic.buildNoteHtml(NoteParts(title: " ", text: "")), "")
    }

    func testANoteSurvivesARoundTrip() {
        let parts = NoteParts(title: "Call Ann", text: "Line 1\nLine 2")
        XCTAssertEqual(CRMLogic.splitNote(CRMLogic.buildNoteHtml(parts)), parts)
    }

    func testANotesSubject() {
        XCTAssertEqual(CRMLogic.noteSubject(NoteParts(title: "", text: "\n  First line\nSecond")), "First line")
        XCTAssertEqual(CRMLogic.noteSubject(NoteParts(title: "", text: "")), CRMLogic.defaultNoteSubject)
        XCTAssertEqual(CRMLogic.noteSubject(NoteParts(title: String(repeating: "a", count: 300), text: "")).count, 255)
    }

    func testOnlySimpleHtmlIsPlain() {
        XCTAssertTrue(CRMLogic.isPlainNoteHtml("<p>a</p><br/><h2>b</h2>"))
        XCTAssertFalse(CRMLogic.isPlainNoteHtml("<ul><li>a</li></ul>"))
        XCTAssertTrue(CRMLogic.isPlainNoteHtml(nil))
    }

    // MARK: Money

    func testDealsInAnotherCurrencyAreCountedNotAdded() {
        let total = CRMLogic.sumInCurrency([deal("100.50", "EUR"), deal("200", nil), deal("50", "usd")], currency: "eur")
        XCTAssertEqual(total, CurrencyTotal(total: 300.5, included: 2, excluded: 1))
    }

    func testCurrencies() {
        XCTAssertEqual(CRMLogic.resolveCurrency("gbp"), "GBP")
        XCTAssertEqual(CRMLogic.resolveCurrency("euro"), "EUR")
        XCTAssertEqual(CRMLogic.resolveCurrency(nil), "EUR")
    }

    func testAmountsGoOutWithTwoDecimals() {
        XCTAssertEqual(CRMLogic.amountString(1250.5), "1250.50")
        XCTAssertEqual(CRMLogic.amountString(0.125), "0.13")
        XCTAssertEqual(CRMLogic.amountString(3), "3.00")
    }

    // MARK: Custom fields

    private func shown(_ def: CustomFieldDefinition, _ value: JSONValue?, member: String? = nil) -> String {
        CRMLogic.formatCustomValue(def, value, yes: "Yes", no: "No", formatDay: { $0.description }, memberName: { _ in member })
    }

    func testCustomValuesAsThePlatformShowsThem() {
        let options = [CustomFieldOption(label: "Hot", value: "hot", color: nil), CustomFieldOption(label: "Cold", value: "cold", color: "#3B82F6")]
        XCTAssertEqual(shown(field("boolean"), .bool(true)), "Yes")
        XCTAssertEqual(shown(field("boolean"), .string("false")), "No")
        XCTAssertEqual(shown(field("single_select", options: options), .string("hot")), "Hot")
        XCTAssertEqual(shown(field("single_select", options: options), .string("warm")), "warm")
        XCTAssertEqual(shown(field("multi_select", options: options), .array([.string("hot"), .string("cold")])), "Hot, Cold")
        XCTAssertEqual(shown(field("date"), .string("2026-12-03T00:00:00.000Z")), "2026-12-03")
        XCTAssertEqual(shown(field("rating"), .number(3)), "★★★")
        XCTAssertEqual(shown(field("user_ref"), .string("user_1"), member: "Ann"), "Ann")
        XCTAssertEqual(shown(field("user_ref"), .string("user_1")), "user_1")
        XCTAssertEqual(shown(field("text"), .null), "")
        XCTAssertEqual(shown(field("text"), nil), "")
    }

    func testTypedCustomValues() {
        XCTAssertEqual(CRMLogic.customInputToValue(field("number"), "12,5"), .number(12.5))
        XCTAssertNil(CRMLogic.customInputToValue(field("number"), "abc"))
        XCTAssertEqual(CRMLogic.customInputToValue(field("number"), "  "), .null)
        XCTAssertEqual(CRMLogic.customInputToValue(field("date"), "2026-12-03"), .string("2026-12-03"))
        XCTAssertNil(CRMLogic.customInputToValue(field("date"), "2026-02-30"))
        XCTAssertEqual(CRMLogic.customInputToValue(field("text"), "  hi "), .string("hi"))
    }

    func testStoredCustomValuesAsText() {
        XCTAssertEqual(CRMLogic.customValueToInput(field("date"), .string("2026-12-03T10:00:00.000Z")), "2026-12-03")
        XCTAssertEqual(CRMLogic.customValueToInput(field("currency"), .object(["amount": .number(12.5), "currency": .string("EUR")])), "12.5")
        XCTAssertEqual(CRMLogic.customValueToInput(field("number"), .number(4)), "4")
        XCTAssertEqual(CRMLogic.customValueToInput(field("text"), .null), "")
    }

    func testEditsGoOnTopAndEmptyValuesAreDropped() {
        let merged = CRMLogic.mergeCustomValues(
            ["a": .string("x"), "b": .number(1), "c": .string("keep")],
            ["a": .null, "d": .string(""), "e": .array([]), "c": .string("new")]
        )
        XCTAssertEqual(merged, ["b": .number(1), "c": .string("new")])
    }

    @MainActor
    func testSavingKeepsAnUntouchedCurrencyFieldAndAnEditedOnesCurrency() {
        let currency = CustomFieldDefinition(id: "cf_c", slug: "budget", name: "Budget", fieldType: "currency", options: [], required: false)
        let phone = CustomFieldDefinition(id: "cf_p", slug: "phone", name: "Phone", fieldType: "phone", options: [], required: false)
        let stored: CustomFieldValues = [
            "budget": .object(["amount": .number(100), "currency": .string("USD")]),
            "phone": .string("0612345678"),
        ]
        let defs = [currency, phone]

        // Editing only the phone sends the currency field as it was stored.
        let untouched = CustomFieldEdits(defs: defs, stored: stored)
        untouched.drafts["phone"] = "0687654321"
        var expected = stored
        expected["phone"] = .string("0687654321")
        XCTAssertEqual(untouched.result(defs: defs, stored: stored), expected)

        // A new amount keeps the stored currency.
        let edited = CustomFieldEdits(defs: defs, stored: stored)
        edited.drafts["budget"] = "250"
        XCTAssertEqual(edited.result(defs: defs, stored: stored)?["budget"], .object(["amount": .number(250), "currency": .string("USD")]))

        // A currency field stored as a bare number stays a number.
        XCTAssertEqual(CRMLogic.customEditedValue(currency, stored: .number(3), edited: .number(5)), .number(5))
    }
}

/// How routes open: `navigate` in the Android app's `WeldCRMApp.kt`.
final class CRMNavigatorTests: XCTestCase {
    @MainActor
    func testATabRouteSwitchesTabAndLeavesItsRequest() {
        let navigator = CRMNavigator()
        navigator.open(.companies(filter: "leads"))
        XCTAssertEqual(navigator.tab, .companies)
        XCTAssertEqual(navigator.requests.companiesFilter, "leads")
        navigator.open(.tasks(create: true))
        XCTAssertEqual(navigator.tab, .tasks)
        XCTAssertTrue(navigator.requests.createTask)
    }

    @MainActor
    func testAPageIsPushedOnTheTabThatIsUpOnce() {
        let navigator = CRMNavigator()
        navigator.open(.deal(id: "opp_1"))
        navigator.open(.deal(id: "opp_1"))
        XCTAssertEqual(navigator.paths[.tasks], [.deal(id: "opp_1")])
    }

    @MainActor
    func testReplaceSwapsThePageOnTop() {
        let navigator = CRMNavigator()
        navigator.open(.lists)
        navigator.open(.newCompany)
        navigator.replace(.company(id: "comp_1", name: "Acme"))
        XCTAssertEqual(navigator.paths[.tasks], [.lists, .company(id: "comp_1", name: "Acme")])
        navigator.back()
        XCTAssertEqual(navigator.paths[.tasks], [.lists])
        navigator.back()
        navigator.back()
        XCTAssertEqual(navigator.paths[.tasks], [])
    }
}
