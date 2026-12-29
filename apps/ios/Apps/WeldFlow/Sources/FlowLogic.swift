import Foundation
import WeldCore

/// A day on the calendar, without a time or a zone: a due date, a time entry's day.
struct Day: Hashable, Comparable, CustomStringConvertible {
    let year: Int
    let month: Int
    let day: Int

    init(year: Int, month: Int, day: Int) {
        self.year = year
        self.month = month
        self.day = day
    }

    /// The day `date` falls on in `calendar`'s time zone.
    init(_ date: Date, calendar: Calendar = .current) {
        let parts = calendar.dateComponents([.year, .month, .day], from: date)
        self.init(year: parts.year ?? 1970, month: parts.month ?? 1, day: parts.day ?? 1)
    }

    /// `2026-12-03`, or nil for anything else (including a day that doesn't exist).
    init?(iso text: String) {
        let parts = text.split(separator: "-")
        guard text.count == 10, parts.count == 3,
              let year = Int(parts[0]), let month = Int(parts[1]), let day = Int(parts[2]) else { return nil }
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "UTC") ?? .current
        guard let date = calendar.date(from: DateComponents(year: year, month: month, day: day)),
              calendar.component(.day, from: date) == day, calendar.component(.month, from: date) == month else { return nil }
        self.init(year: year, month: month, day: day)
    }

    /// `2026-12-03`, as the server takes a day.
    var description: String {
        String(format: "%04d-%02d-%02d", year, month, day)
    }

    /// Midnight of this day in `calendar`'s time zone.
    func date(in calendar: Calendar = .current) -> Date {
        calendar.date(from: DateComponents(year: year, month: month, day: day)) ?? Date(timeIntervalSince1970: 0)
    }

    func adding(days: Int, calendar: Calendar = .current) -> Day {
        Day(calendar.date(byAdding: .day, value: days, to: date(in: calendar)) ?? date(in: calendar), calendar: calendar)
    }

    static func < (lhs: Day, rhs: Day) -> Bool {
        (lhs.year, lhs.month, lhs.day) < (rhs.year, rhs.month, rhs.day)
    }
}

/// WeldFlow's rules, without UI: what the screens ask for and how they show
/// it. The same as `FlowLogic.kt` in the Android app.
enum FlowLogic {
    static let projectsPage = 25
    /// The project picker's page (Expo: 50 active projects a page).
    static let pickerPage = 50
    static let tasksPage = 50
    /// Tasks per page of the sprint board, which loads the whole sprint: the API's cap.
    static let sprintPage = 200
    /// Most pages the sprint board loads.
    static let sprintMaxPages = 10
    static let boardsLimit = 100
    /// The colour of a board column without one, as the platform's.
    static let stageRGB: UInt32 = 0x94A3B8
    static let labelsLimit = 100
    /// A week of entries fits one page: the API caps a page at 500 rows.
    static let timeLimit = 500
    static let boardRenderWidth = 2048
    static let searchDebounce: Duration = .milliseconds(300)
    static let openExcluded = "done,cancelled"
    static let maxLoggedMinutes = 24 * 60
    static let loggableDayCount = 7

    static let taskStatuses = ["backlog", "todo", "in_progress", "review", "testing", "done", "cancelled"]
    static let formPriorities = ["critical", "high", "medium", "low", "none"]
    static let myTaskFilters = ["open", "todo", "in_progress", "review", "done"]
    static let projectTaskFilters = ["all", "todo", "in_progress", "review", "done"]
    static let projectFilters = ["all", "Planning", "Active", "OnHold", "Completed"]
    static let hourPresets = ["0.25", "0.5", "0.75", "1", "1.5", "2", "4", "8"]
    static let labelColors = ["#ef4444", "#f97316", "#f59e0b", "#22c55e", "#3b82f6", "#8b5cf6", "#ec4899", "#6b7280"]
    static let defaultLabelColor = "#3b82f6"
    static let boardZooms: [Double] = [1, 1.5, 2, 3, 4]

    // MARK: Lists and queries

    /// Pages joined in order, a row already seen dropped (a keyset page whose cursor row was deleted repeats page 1).
    static func merge<T>(_ current: [T], _ next: [T], id: (T) -> String) -> [T] {
        var seen = Set(current.map(id))
        return current + next.filter { seen.insert(id($0)).inserted }
    }

    /// My tasks' query for a filter: `status`, `excludeStatus`.
    static func myTaskStatus(_ filter: String) -> (status: String?, exclude: String?) {
        filter == "open" ? (nil, openExcluded) : (filter, nil)
    }

    // MARK: Dates

    /// A timestamp as a date; nil for anything else.
    static func instant(_ text: String?) -> Date? {
        guard let value = text?.trimmingCharacters(in: .whitespaces), !value.isEmpty else { return nil }
        let fractional = ISO8601DateFormatter()
        fractional.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        if let date = fractional.date(from: value) { return date }
        let plain = ISO8601DateFormatter()
        plain.formatOptions = [.withInternetDateTime]
        return plain.date(from: value)
    }

    /// A task's or project's date as a day in the workspace's time zone: a
    /// bare `yyyy-MM-dd` as it is, a timestamp at UTC midnight (a day sent
    /// without a time) as that day, any other timestamp in `calendar`. Nil
    /// for nil, empty or anything else.
    static func day(_ text: String?, calendar: Calendar = .workspace) -> Day? {
        guard let value = text?.trimmingCharacters(in: .whitespaces), !value.isEmpty else { return nil }
        if value.count == 10 { return Day(iso: value) }
        guard let instant = instant(value) else { return Day(iso: String(value.prefix(10))) }
        return Day(instant, calendar: WorkspaceClock.calendar(forDayOf: instant, otherwise: calendar))
    }

    /// Whether a task is overdue: its due day has passed, and it isn't done or
    /// cancelled. The server's `dueDateBucket=overdue` rule, so a row and the
    /// Overdue count agree.
    static func isOverdue(_ dueDate: String?, status: String?, today: Day = Day(Date(), calendar: .workspace)) -> Bool {
        if status == "done" || status == "cancelled" { return false }
        guard let due = day(dueDate) else { return false }
        return due < today
    }

    // MARK: Rows

    /// The non-empty parts of a row's subtitle, joined with " · ".
    static func joinSubtitle(_ parts: String?...) -> String? {
        let kept = parts.compactMap { $0 }.filter { !$0.trimmingCharacters(in: .whitespaces).isEmpty }
        return kept.isEmpty ? nil : kept.joined(separator: " · ")
    }

    /// A task's number as the platform shows it: the bare number.
    static func taskNumber(_ number: Int?) -> String? {
        number.map(String.init)
    }

    /// `"42.5"` → 42.5; 0 for anything else.
    static func progress(_ text: String?) -> Double {
        guard let value = text.flatMap({ Double($0.trimmingCharacters(in: .whitespaces)) }), value.isFinite else { return 0 }
        return value
    }

    /// A whole percentage, as the rows show it.
    static func percent(_ value: Double) -> String {
        String(Int((value).rounded(.toNearestOrAwayFromZero)))
    }

    // MARK: Colours

    /// The 500 shades the web app's project colour picker stores as `bg-<name>-500`.
    private static let tailwind500: [String: UInt32] = [
        "red": 0xEF4444, "pink": 0xEC4899, "purple": 0xA855F7, "indigo": 0x6366F1,
        "blue": 0x3B82F6, "cyan": 0x06B6D4, "teal": 0x14B8A6, "green": 0x22C55E,
        "yellow": 0xEAB308, "orange": 0xF97316, "amber": 0xF59E0B, "gray": 0x6B7280,
    ]

    /// WeldFlow's coral, for a project without a colour the app can read.
    static let brandRGB: UInt32 = 0xE84C3D

    /// A stored project or label colour as `0xRRGGBB`: hex (`#abc`,
    /// `#aabbcc`, `#aabbccdd`) or a Tailwind `bg-<name>-500` class; anything
    /// else is `fallback`.
    static func colorRGB(_ value: String?, fallback: UInt32 = brandRGB) -> UInt32 {
        let color = (value ?? "").trimmingCharacters(in: .whitespaces)
        if color.hasPrefix("#") {
            let hex = String(color.dropFirst())
            let isHex = !hex.isEmpty && hex.allSatisfy(\.isHexDigit)
            if isHex, [3, 6, 8].contains(hex.count) {
                let six = hex.count == 3 ? hex.map { "\($0)\($0)" }.joined() : String(hex.prefix(6))
                if let rgb = UInt32(six, radix: 16) { return rgb }
            }
            return fallback
        }
        var name = color
        if name.hasPrefix("bg-") { name = String(name.dropFirst(3)) }
        guard name.hasSuffix("-500") else { return fallback }
        name = String(name.dropLast(4))
        guard !name.isEmpty, name.allSatisfy({ $0.isLetter && $0.isLowercase }) else { return fallback }
        return tailwind500[name] ?? fallback
    }

    // MARK: Assignees and labels

    /// A person's name, else their email, else their id.
    private static func personLabel(name: String?, email: String?, id: String) -> String {
        if let name, !name.trimmingCharacters(in: .whitespaces).isEmpty { return name }
        if let email, !email.trimmingCharacters(in: .whitespaces).isEmpty { return email }
        return id
    }

    /// The ids a task is assigned to: `assigneeIds`, else `assigneeId`.
    static func assigneeIDs(_ task: TaskItem) -> [String] {
        if !task.assigneeIDs.isEmpty { return task.assigneeIDs }
        if let id = task.assigneeID { return [id] }
        return []
    }

    /// Whom a task is assigned to, by name: the server's enriched people,
    /// else the project members, else the ids. Nil when unassigned.
    static func assigneeDisplay(_ task: TaskItem, members: [ProjectMember]) -> String? {
        if !task.assignees.isEmpty {
            let names = task.assignees.map { personLabel(name: $0.name, email: $0.email, id: $0.id) }.filter { !$0.isEmpty }
            return names.isEmpty ? nil : names.joined(separator: ", ")
        }
        let ids = assigneeIDs(task)
        if ids.isEmpty { return nil }
        return ids.map { id in
            let member = members.first { $0.userID == id }
            return personLabel(name: member?.name, email: member?.email, id: id)
        }.joined(separator: ", ")
    }

    /// A member's name in the assignee sheet: name, else email, else the user id.
    static func memberName(_ member: ProjectMember) -> String {
        personLabel(name: member.name, email: member.email, id: member.userID)
    }

    /// The entries stored on a task as label ids: an id stays, a label name
    /// (written by an older build) becomes that label's id, anything else is
    /// kept, so a save before the labels load never drops one.
    static func resolveLabelIDs(_ stored: [String], labels: [TaskLabel]) -> [String] {
        let ids = Set(labels.map(\.id))
        var byName: [String: String] = [:]
        for label in labels where byName[label.name] == nil { byName[label.name] = label.id }
        var resolved: [String] = []
        for entry in stored {
            let id = ids.contains(entry) ? entry : (byName[entry] ?? entry)
            if !resolved.contains(id) { resolved.append(id) }
        }
        return resolved
    }

    /// The labels with these ids, in the labels' order.
    static func labels(for ids: [String], in labels: [TaskLabel]) -> [TaskLabel] {
        labels.filter { ids.contains($0.id) }
    }

    enum LabelProblem: Equatable {
        case empty, duplicate
    }

    /// Why a new label's name can't be used: empty, or a label already has it (any case). Nil when it can.
    static func newLabelProblem(_ name: String, labels: [TaskLabel]) -> LabelProblem? {
        let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmed.isEmpty { return .empty }
        return labels.contains { $0.name.caseInsensitiveCompare(trimmed) == .orderedSame } ? .duplicate : nil
    }

    static func toggle<T: Equatable>(_ list: [T], _ item: T) -> [T] {
        list.contains(item) ? list.filter { $0 != item } : list + [item]
    }

    // MARK: The task form

    /// A custom estimate as typed (`"2.5"`, `"2,5"`): the hours, empty for none, nil when it isn't a number.
    static func parseHours(_ text: String) -> String? {
        let trimmed = text.trimmingCharacters(in: .whitespaces).replacingOccurrences(of: ",", with: ".")
        if trimmed.isEmpty { return "" }
        guard let value = Double(trimmed), value.isFinite, value >= 0 else { return nil }
        return trimmed
    }

    /// An estimate as the form shows it.
    enum HoursText: Equatable {
        case notSet
        case minutes(Int)
        case oneHour
        case hours(String)
        case raw(String)
    }

    static func hoursText(_ raw: String) -> HoursText {
        let value = raw.trimmingCharacters(in: .whitespaces)
        if value.isEmpty { return .notSet }
        guard let number = Double(value) else { return .raw(value) }
        if [0.25, 0.5, 0.75].contains(number), hourPresets.contains(value) { return .minutes(Int((number * 60).rounded())) }
        if number == 1 { return .oneHour }
        return .hours(trimNumber(number))
    }

    /// `1.50` → `1.5`, `2.0` → `2`.
    static func trimNumber(_ value: Double) -> String {
        if value == value.rounded(), abs(value) < 1e15 { return String(Int64(value)) }
        // Swift's shortest form ("1.5"), unless it would be exponent notation.
        let shortest = String(value)
        if !shortest.contains("e") { return shortest }
        var text = String(format: "%.10f", value)
        while text.hasSuffix("0") { text.removeLast() }
        if text.hasSuffix(".") { text.removeLast() }
        return text
    }

    /// The form's values for an existing task.
    static func draft(of task: TaskItem) -> TaskDraft {
        TaskDraft(
            title: task.title,
            description: task.description ?? "",
            status: task.status,
            priority: task.priority,
            startDate: day(task.startDate),
            dueDate: day(task.dueDate),
            estimatedHours: task.estimatedHours.map { raw in Double(raw).map(trimNumber) ?? raw } ?? "",
            labels: task.labels,
            assigneeIDs: assigneeIDs(task)
        )
    }

    /// Whether an estimate is one of the presets (the hours sheet opens on the list) or custom.
    static func isPresetHours(_ raw: String) -> Bool {
        raw.isEmpty || hourPresets.contains(raw)
    }

    // MARK: Time tracking

    /// The Monday of the week holding `day`.
    static func weekStart(_ day: Day, calendar: Calendar = .current) -> Day {
        let date = day.date(in: calendar)
        // Calendar weekday: 1 is Sunday, 2 Monday.
        let weekday = calendar.component(.weekday, from: date)
        let back = (weekday + 5) % 7
        return day.adding(days: -back, calendar: calendar)
    }

    /// The Monday-to-Sunday week holding `day`.
    static func week(of day: Day, calendar: Calendar = .current) -> (start: Day, end: Day) {
        let monday = weekStart(day, calendar: calendar)
        return (monday, monday.adding(days: 6, calendar: calendar))
    }

    /// A running timer as a clock: "4:07", "1:04:07".
    static func elapsed(since start: Date, now: Date) -> String {
        let total = max(0, Int(now.timeIntervalSince(start)))
        let hours = total / 3600
        let minutes = (total % 3600) / 60
        let seconds = String(format: "%02d", total % 60)
        return hours == 0 ? "\(minutes):\(seconds)" : "\(hours):\(String(format: "%02d", minutes)):\(seconds)"
    }

    /// Whole hours and the minutes left, rounded to the minute.
    static func splitMinutes(_ minutes: Double) -> (hours: Int, minutes: Int) {
        let total = max(0, Int(minutes.rounded(.toNearestOrAwayFromZero)))
        return (total / 60, total % 60)
    }

    /// An entry's minutes (sent as a decimal string); 0 for anything else.
    static func minutes(_ text: String?) -> Double {
        guard let value = text.flatMap({ Double($0.trimmingCharacters(in: .whitespaces)) }), value.isFinite else { return 0 }
        return value
    }

    /// Minutes from "Log time"'s fields, or nil unless a whole duration of 1 minute to 24 hours.
    static func parseLoggedMinutes(hours: String, minutes: String) -> Int? {
        let h = hours.trimmingCharacters(in: .whitespaces)
        let m = minutes.trimmingCharacters(in: .whitespaces)
        guard let hourValue = Int(h.isEmpty ? "0" : h), let minuteValue = Int(m.isEmpty ? "0" : m),
              hourValue >= 0, minuteValue >= 0, hourValue < 1_000_000, minuteValue < 1_000_000 else { return nil }
        let total = hourValue * 60 + minuteValue
        return (1...maxLoggedMinutes).contains(total) ? total : nil
    }

    /// A day's entries and their total.
    struct EntryDay: Identifiable, Equatable {
        let date: Day
        let minutes: Double
        let entries: [TimeEntry]
        var id: String { date.description }
    }

    /// Entries by day, newest first, each with its total.
    static func groupByDay(_ entries: [TimeEntry]) -> [EntryDay] {
        var order: [Day] = []
        var byDay: [Day: [TimeEntry]] = [:]
        for entry in entries {
            if byDay[entry.date] == nil { order.append(entry.date) }
            byDay[entry.date, default: []].append(entry)
        }
        return order
            .map { day in EntryDay(date: day, minutes: (byDay[day] ?? []).reduce(0) { $0 + $1.minutes }, entries: byDay[day] ?? []) }
            .sorted { $0.date > $1.date }
    }

    /// The days "Log time" offers, today first.
    static func loggableDays(today: Day, calendar: Calendar = .current) -> [Day] {
        (0..<loggableDayCount).map { today.adding(days: -$0, calendar: calendar) }
    }

    // MARK: The board viewer

    /// The next zoom step up or down, staying within the steps.
    static func nextZoom(_ zoom: Double, up: Bool) -> Double {
        if up { return boardZooms.first { $0 > zoom + 0.001 } ?? boardZooms[boardZooms.count - 1] }
        return boardZooms.last { $0 < zoom - 0.001 } ?? boardZooms[0]
    }

    /// The width and height an SVG's root says it has, or nil.
    static func svgSize(_ svg: String) -> (width: Double, height: Double)? {
        guard let start = svg.range(of: "<svg", options: .caseInsensitive),
              let end = svg[start.upperBound...].firstIndex(of: ">") else { return nil }
        let root = String(svg[start.lowerBound...end])
        func attribute(_ name: String) -> Double? {
            guard let range = root.range(of: " \(name)=\"") else { return nil }
            let rest = root[range.upperBound...]
            guard let close = rest.firstIndex(of: "\"") else { return nil }
            return Double(rest[..<close])
        }
        guard let width = attribute("width"), let height = attribute("height"), width > 0, height > 0 else { return nil }
        return (width, height)
    }

    /// The page the board viewer's web view loads: the SVG as an image
    /// scaled to `zoom` times the view's width, scrolling both ways, nothing
    /// else on it (no script, no links).
    static func boardPage(svg: String, zoom: Double, background: String) -> String {
        let width = "\(Int((zoom * 100).rounded(.toNearestOrAwayFromZero)))vw"
        let encoded = Data(svg.utf8).base64EncodedString()
        return """
        <!doctype html><html><head><meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1, user-scalable=yes">
        <style>html,body{margin:0;padding:0;background:\(background)}img{display:block;width:\(width);height:auto}</style>
        </head><body><img alt="" src="data:image/svg+xml;base64,\(encoded)"></body></html>
        """
    }

    // MARK: Links and notifications

    private static func validID(_ text: String?) -> String? {
        guard let value = text?.trimmingCharacters(in: .whitespaces), !value.isEmpty,
              value.unicodeScalars.allSatisfy({ CharacterSet.alphanumerics.contains($0) && $0.isASCII || $0 == "_" || $0 == "-" })
        else { return nil }
        return value
    }

    /// Where a notification opens, as the Expo app: its task (`taskId`, or
    /// `entityId` of a `task`), else its project (`projectId`, or the
    /// `/weldflow/project/<id>` in its `actionUrl`). Nil when it names neither.
    static func route(forPush values: [String: String]) -> FlowRoute? {
        var projectID = values["projectId"].flatMap { $0.trimmingCharacters(in: .whitespaces).isEmpty ? nil : $0 }
        if projectID == nil, let url = values["actionUrl"], let range = url.range(of: "/weldflow/project/") {
            let rest = url[range.upperBound...]
            let end = rest.firstIndex { $0 == "/" || $0 == "?" || $0 == "#" } ?? rest.endIndex
            projectID = String(rest[..<end])
        }
        guard let project = validID(projectID) else { return nil }
        var taskID = values["taskId"].flatMap { $0.trimmingCharacters(in: .whitespaces).isEmpty ? nil : $0 }
        if taskID == nil, values["entityType"] == "task" { taskID = values["entityId"] }
        if let task = validID(taskID) { return .task(projectID: project, taskID: task) }
        return .project(projectID: project)
    }

    /// The task a notification is about, to keep it from popping up over that task's screen.
    static func taskID(fromPush values: [String: String]) -> String? {
        if case let .task(_, taskID) = route(forPush: values) { return taskID }
        return nil
    }

    /// A `weldflow://` link, as the Expo app's routes; nil for another link
    /// (the sign-in callback) or one that names no valid id.
    static func route(forLink link: String?) -> FlowRoute? {
        guard let text = link?.trimmingCharacters(in: .whitespaces) else { return nil }
        let prefix = "weldflow://"
        guard text.lowercased().hasPrefix(prefix) else { return nil }
        var path = String(text.dropFirst(prefix.count))
        if let hash = path.firstIndex(of: "#") { path = String(path[..<hash]) }
        let pieces = path.split(separator: "?", maxSplits: 1, omittingEmptySubsequences: false)
        let parts = (pieces.first.map(String.init) ?? "").split(separator: "/").map(String.init).filter { $0 != "(tabs)" }
        var params: [String: String] = [:]
        if pieces.count == 2 {
            for pair in pieces[1].split(separator: "&") {
                let kv = pair.split(separator: "=", maxSplits: 1)
                guard kv.count == 2, let value = String(kv[1]).replacingOccurrences(of: "+", with: " ").removingPercentEncoding else { continue }
                params[String(kv[0])] = value
            }
        }
        func part(_ index: Int) -> String? { parts.indices.contains(index) ? parts[index] : nil }
        switch parts.first ?? "" {
        case "", "index": return .home
        case "projects": return .projects
        case "my-tasks": return params["new"] == "1" ? .pickProjectForTask : .myTasks
        case "more": return .more
        case "time": return .time
        case "settings": return part(1) == "privacy" ? .privacy : .settings
        case "project":
            guard parts.count == 2, let id = validID(part(1)) else { return nil }
            return .project(projectID: id)
        case "sprint":
            guard parts.count == 2, let id = validID(part(1)) else { return nil }
            return .sprintBoard(projectID: id)
        case "boards":
            guard parts.count == 2, let id = validID(part(1)) else { return nil }
            return .boards(projectID: id)
        case "board":
            guard parts.count == 2, let id = validID(part(1)) else { return nil }
            let name = params["name"].flatMap { $0.trimmingCharacters(in: .whitespaces).isEmpty ? nil : $0 }
            return .board(boardID: id, name: name, legacy: params["legacy"] == "1")
        case "task":
            switch part(1) ?? "" {
            case "new":
                guard parts.count == 3, let project = validID(part(2)) else { return nil }
                return .newTask(projectID: project)
            case "edit":
                guard parts.count == 4, let project = validID(part(2)), let task = validID(part(3)) else { return nil }
                return .editTask(projectID: project, taskID: task)
            default:
                guard parts.count == 3, let project = validID(part(1)), let task = validID(part(2)) else { return nil }
                return .task(projectID: project, taskID: task)
            }
        default:
            return nil
        }
    }

    // MARK: Agile

    /// A task status in its current spelling: older tasks and columns hold `in_review`.
    static func taskStatusKey(_ status: String) -> String {
        status == "in_review" ? "review" : status
    }

    /// A task's stored `type` as an item type, by the platform's rules: a task
    /// with a parent is a subtask, a feature without the feature level is a
    /// story, and an empty or unknown type is a task.
    static func itemType(_ task: TaskItem, delivery: Delivery) -> ItemType {
        if task.parentTaskID != nil { return .subtask }
        switch task.type?.trimmingCharacters(in: .whitespaces).lowercased() {
        case "epic": return .epic
        case "feature": return delivery.featureLevel ? .feature : .story
        case "story", "pbi", "user_story", "requirement": return .story
        case "bug": return .bug
        case "spike": return .spike
        case "subtask": return .subtask
        default: return .task
        }
    }

    /// The letter of an item type's badge: a story is P (PBI) or U (user story).
    static func itemTypeLetter(_ type: ItemType, delivery: Delivery) -> String {
        switch type {
        case .epic: "E"
        case .feature: "F"
        case .story: delivery.userStories ? "U" : "P"
        case .bug: "B"
        case .task: "T"
        case .spike: "S"
        case .subtask: "↳"
        }
    }

    /// The column an item is in: its own, else the first one of its status.
    static func stage(of item: TaskItem, in stages: [Stage]) -> Stage? {
        stages.first { $0.id == item.stageID } ?? stages.first { taskStatusKey($0.status) == taskStatusKey(item.status) }
    }

    /// The sprint's items in the board's columns. An item sits in its own
    /// column, else in the first one of its status, else in the first column
    /// (a cancelled one is left out then). A cancelled column shows only while
    /// it holds something. `userID` keeps only that person's items.
    static func boardColumns(_ board: SprintBoard, userID: String? = nil) -> [BoardColumn] {
        guard let first = board.stages.first else { return [] }
        var byColumn: [String: [TaskItem]] = [:]
        for item in board.items {
            if let userID, item.assigneeID != userID, !item.assigneeIDs.contains(userID) { continue }
            guard let column = stage(of: item, in: board.stages)?.id ?? (item.status == "cancelled" ? nil : first.id) else { continue }
            byColumn[column, default: []].append(item)
        }
        return board.stages
            .map { BoardColumn(stage: $0, items: byColumn[$0.id] ?? []) }
            .filter { $0.stage.status != "cancelled" || !$0.items.isEmpty }
    }

    /// What is done of the sprint, cancelled items left out.
    static func sprintProgress(_ items: [TaskItem]) -> SprintProgress {
        let counted = items.filter { $0.status != "cancelled" }
        let done = counted.filter { $0.status == "done" }
        let total = counted.reduce(0) { $0 + ($1.storyPoints ?? 0) }
        if total > 0 {
            return SprintProgress(done: done.reduce(0) { $0 + ($1.storyPoints ?? 0) }, total: total, inPoints: true)
        }
        return SprintProgress(done: done.count, total: counted.count, inPoints: false)
    }

    /// Which day of the sprint it is (from 1) of how many; nil without dates.
    static func sprintDay(_ sprint: Sprint, today: Day = Day(Date(), calendar: .workspace)) -> (day: Int, total: Int)? {
        guard let start = day(sprint.startDate), let end = day(sprint.endDate), end >= start else { return nil }
        let total = days(from: start, to: end) + 1
        return (min(max(days(from: start, to: today) + 1, 1), total), total)
    }

    private static func days(from: Day, to: Day) -> Int {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "UTC") ?? .current
        return calendar.dateComponents([.day], from: from.date(in: calendar), to: to.date(in: calendar)).day ?? 0
    }

    /// Whether a column still has the English name the server gives a new project's: it then shows in the app's language.
    static func isDefaultStage(_ stage: Stage) -> Bool {
        stage.name.trimmingCharacters(in: .whitespaces).lowercased() == defaultStageNames[taskStatusKey(stage.status)]
    }

    private static let defaultStageNames = [
        "backlog": "backlog",
        "todo": "to do",
        "in_progress": "in progress",
        "review": "in review",
        "testing": "testing",
        "done": "done",
        "cancelled": "cancelled",
    ]

    // MARK: Status

    /// A project status in one spelling: `On Hold`, `OnHold` and `on_hold` are all `onhold`.
    static func projectStatusKey(_ status: String) -> String {
        String(status.lowercased().filter(\.isLetter))
    }
}
