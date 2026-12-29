import Foundation
import WeldCore

/// A form's problem with one field, as the Expo app's `validation.ts` names them.
enum FieldError: Error, Hashable, Sendable {
    case required
    case invalidEmail
    case invalidDate
    case invalidNumber
    case invalidUrl
    case invalidEmployees
}

/// Where a task falls in the task list, in the list's order.
enum TaskSection: CaseIterable, Hashable, Sendable {
    case overdue
    case today
    case tomorrow
    case thisWeek
    case later
    case noDate
    case completed
}

/// Where a note falls in the notes list, in the list's order.
enum NoteSection: CaseIterable, Hashable, Sendable {
    case pinned
    case today
    case yesterday
    case earlier
}

/// One section of the task list.
struct TaskGroup: Identifiable, Hashable, Sendable {
    let section: TaskSection
    let tasks: [CRMTask]

    var id: TaskSection { section }
}

/// One section of the notes list.
struct NoteGroup: Identifiable, Hashable, Sendable {
    let section: NoteSection
    let notes: [Note]

    var id: NoteSection { section }
}

/// How long ago something happened, as the Expo app's `formatRelativeTime` words it.
enum Ago: Hashable, Sendable {
    case unknown
    case today
    case yesterday
    case days(Int)
    case week
    case weeks(Int)
    case month
    case months(Int)
    /// A year or more: the date itself.
    case on(Day)
}

/// The sum of deals in one currency (`CrmLogic.CurrencyTotal`).
struct CurrencyTotal: Hashable, Sendable {
    let total: Double
    let included: Int
    let excluded: Int
}

/// A calendar day without a time or time zone (`LocalDate` in the Android app).
struct Day: Hashable, Comparable, Sendable, CustomStringConvertible {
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

    static var today: Day { Day(Date()) }
    /// Today in the workspace's time zone, for task dates.
    static var workspaceToday: Day { Day(Date(), calendar: .workspace) }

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

/// WeldCRM's rules, without UI: ported from the Expo app's `lib/`. The same
/// as `CrmLogic.kt` in the Android app.
enum CRMLogic {
    static let pageSize = 25
    static let searchDebounce: Duration = .milliseconds(300)

    // MARK: Names

    /// displayName, fullName, first + last, name, email, else `fallback`.
    static func resolveName(
        displayName: String? = nil,
        fullName: String? = nil,
        firstName: String? = nil,
        lastName: String? = nil,
        name: String? = nil,
        email: String? = nil,
        fallback: String = ""
    ) -> String {
        let joined = [firstName, lastName].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " ").trimmed
        return text(displayName) ?? text(fullName) ?? (joined.isEmpty ? nil : joined) ?? text(name) ?? text(email) ?? fallback
    }

    // MARK: Tasks

    static let taskStatuses = ["backlog", "todo", "in_progress", "review", "testing", "done", "cancelled"]
    static let taskPriorities = ["low", "medium", "high"]
    static let repeatFrequencies = ["daily", "weekly", "biweekly", "monthly", "yearly"]

    /// The priority's colour (`urgent` only shows when a task already has it).
    static func priorityColor(_ priority: String?) -> String {
        switch priority {
        case "low": return "#6B7280"
        case "medium": return "#3B82F6"
        case "high": return "#F97316"
        case "urgent": return "#EF4444"
        default: return "#6B7280"
        }
    }

    /// Older spellings mapped onto `taskStatuses`; anything unknown is `todo`.
    static func normalizeTaskStatus(_ status: String?) -> String {
        switch status {
        case "in-progress": return "in_progress"
        case "in_review": return "review"
        case "blocked": return "backlog"
        case "completed": return "done"
        default:
            if let status, taskStatuses.contains(status) { return status }
            return "todo"
        }
    }

    static func isCompleted(_ status: String) -> Bool {
        status == "done" || status == "cancelled"
    }

    /// The repeat to send for a chosen frequency: the task's own when unchanged (keeps a custom interval).
    static func repeatInput(frequency: String?, original: TaskRepeat?) -> TaskRepeat? {
        guard let frequency else { return nil }
        if original?.frequency == frequency { return original }
        return TaskRepeat(frequency: frequency)
    }

    static func matchesTaskFilters(_ task: CRMTask, searchTerm: String, status: String?) -> Bool {
        let term = searchTerm.trimmed.lowercased()
        let matchesSearch = term.isEmpty
            || task.title.lowercased().contains(term)
            || (task.record?.name?.lowercased().contains(term) ?? false)
        return matchesSearch && (status == nil || task.status == status)
    }

    static func sectionFor(_ task: CRMTask, today: Day = .workspaceToday, calendar: Calendar = .workspace) -> TaskSection {
        if task.completed { return .completed }
        guard let due = dueDay(task.dueDate, calendar: calendar) else { return .noDate }
        if due == today { return .today }
        if due < today { return .overdue }
        if due == today.adding(days: 1, calendar: calendar) { return .tomorrow }
        if due > today, due <= today.adding(days: 7, calendar: calendar) { return .thisWeek }
        return .later
    }

    /// The task list's sections in order, the empty ones left out.
    static func groupTasks(_ tasks: [CRMTask], today: Day = .workspaceToday, calendar: Calendar = .workspace) -> [TaskGroup] {
        let groups = Dictionary(grouping: tasks) { sectionFor($0, today: today, calendar: calendar) }
        return TaskSection.allCases.compactMap { section in
            guard let items = groups[section], !items.isEmpty else { return nil }
            return TaskGroup(section: section, tasks: items)
        }
    }

    /// Open tasks due today or earlier, the oldest first: Home's "Today".
    static func dueToday(_ tasks: [CRMTask], today: Day = .workspaceToday, calendar: Calendar = .workspace) -> [CRMTask] {
        let open = tasks.filter { task in
            guard !task.completed, let due = dueDay(task.dueDate, calendar: calendar) else { return false }
            return due <= today
        }
        let epoch = Date(timeIntervalSince1970: 0)
        return open.enumerated()
            .sorted { lhs, rhs in
                let left = WeldDate.parse(lhs.element.dueDate) ?? epoch
                let right = WeldDate.parse(rhs.element.dueDate) ?? epoch
                return left == right ? lhs.offset < rhs.offset : left < right
            }
            .map(\.element)
    }

    // MARK: Dates

    /// The day a task's due date falls on, in the workspace's time zone. A
    /// timestamp at UTC midnight is a day sent without a time: that day.
    static func dueDay(_ value: String?, calendar: Calendar = .workspace) -> Day? {
        guard let trimmed = text(value) else { return nil }
        if trimmed.count == 10 { return Day(iso: trimmed) }
        return WeldDate.parse(trimmed).map { Day($0, calendar: WorkspaceClock.calendar(forDayOf: $0, otherwise: calendar)) }
    }

    /// A task's due date as the server takes it: noon on that day in the workspace, as a timestamp.
    static func dueDateString(_ day: Day, calendar: Calendar = .workspace) -> String {
        let noon = calendar.date(from: DateComponents(year: day.year, month: day.month, day: day.day, hour: 12)) ?? day.date(in: calendar)
        return WeldDate.timestampString(noon)
    }

    /// The day a deal closes, on the phone's calendar, as the web reads it on the browser's.
    static func closeDay(_ value: String?) -> Day? {
        dueDay(value, calendar: .current)
    }

    /// A deal's closing date as the server takes it: noon on that day on the phone's calendar.
    static func closeDateString(_ day: Day) -> String {
        dueDateString(day, calendar: .current)
    }

    static func dayFromToday(_ offset: Int, today: Day = .today, calendar: Calendar = .current) -> Day {
        today.adding(days: offset, calendar: calendar)
    }

    /// `2026-11-27` typed by hand: a real day, nil (empty), or `FieldError.invalidDate`.
    static func parseDayInput(_ input: String) -> Result<Day?, FieldError> {
        let trimmed = input.trimmed
        if trimmed.isEmpty { return .success(nil) }
        guard matches(trimmed, #"^\d{4}-\d{2}-\d{2}$"#), let day = Day(iso: trimmed) else { return .failure(.invalidDate) }
        return .success(day)
    }

    static func ago(_ value: String?, now: Date = Date(), calendar: Calendar = .current) -> Ago {
        guard let instant = WeldDate.parse(value) else { return .unknown }
        let seconds = now.timeIntervalSince(instant)
        guard seconds.isFinite else { return .unknown }
        let days = Int(max(min((seconds / 86_400).rounded(.down), 1e9), -1e9))
        if days <= 0 { return .today }
        if days == 1 { return .yesterday }
        if days < 7 { return .days(days) }
        if days < 30 { return days / 7 == 1 ? .week : .weeks(days / 7) }
        if days < 365 { return days / 30 == 1 ? .month : .months(days / 30) }
        return .on(Day(instant, calendar: calendar))
    }

    // MARK: Money

    static let defaultCurrency = "EUR"
    static let dealCurrencies = [
        "EUR", "USD", "GBP", "CHF", "SEK", "NOK", "DKK", "PLN", "CZK", "HUF",
        "CAD", "AUD", "NZD", "JPY", "CNY", "INR", "BRL", "MXN", "ZAR", "AED",
    ]

    static func toNumber(_ value: String?) -> Double {
        guard let value, let number = Double(value.trimmed), number.isFinite else { return 0 }
        return number
    }

    /// A three-letter code in capitals, or nil.
    static func usableCurrency(_ currency: String?) -> String? {
        guard let trimmed = currency?.trimmed, matches(trimmed, "^[A-Za-z]{3}$") else { return nil }
        return trimmed.uppercased()
    }

    static func resolveCurrency(_ currency: String?) -> String {
        usableCurrency(currency) ?? defaultCurrency
    }

    /// The sum of the deals in `currency`; deals in another currency are counted, not added.
    static func sumInCurrency(_ deals: [Deal], currency: String) -> CurrencyTotal {
        let target = resolveCurrency(currency)
        var total = 0.0
        var included = 0
        var excluded = 0
        for deal in deals {
            if let code = usableCurrency(deal.currency), code != target {
                excluded += 1
                continue
            }
            total += toNumber(deal.value)
            included += 1
        }
        return CurrencyTotal(total: total, included: included, excluded: excluded)
    }

    /// An amount as the server's decimal string: `1250.5` → `1250.50` (half up).
    static func amountString(_ amount: Double) -> String {
        let decimal = Decimal(string: "\(amount)", locale: Locale(identifier: "en_US_POSIX")) ?? Decimal(amount)
        return Money.apiString(decimal)
    }

    // MARK: Validation

    static func isBlank(_ value: String?) -> Bool {
        (value ?? "").trimmed.isEmpty
    }

    static func isValidEmail(_ value: String) -> Bool {
        let email = value.trimmed
        if email.contains(where: { $0.isWhitespace }) { return false }
        let parts = email.split(separator: "@", omittingEmptySubsequences: false)
        guard parts.count == 2 else { return false }
        let local = parts[0]
        let domain = Array(parts[1])
        if local.isEmpty { return false }
        guard domain.count > 1, let dot = domain[1...].firstIndex(of: ".") else { return false }
        return domain.count - dot - 1 >= 2
    }

    static func checkRequired(_ value: String?) -> FieldError? {
        isBlank(value) ? .required : nil
    }

    static func checkOptionalEmail(_ value: String?) -> FieldError? {
        isBlank(value) || isValidEmail(value ?? "") ? nil : .invalidEmail
    }

    static func checkWebsite(_ value: String?) -> FieldError? {
        if isBlank(value) { return nil }
        let text = (value ?? "").trimmed
        if text.contains(where: { $0.isWhitespace }) { return .invalidUrl }
        let bare = text.replacingOccurrences(of: "^https?://", with: "", options: [.regularExpression, .caseInsensitive])
        let host = Array(bare.split(omittingEmptySubsequences: false, whereSeparator: { $0 == "/" || $0 == "?" || $0 == "#" }).first ?? "")
        guard let dot = host.firstIndex(of: ".") else { return .invalidUrl }
        return dot > 0 && dot < host.count - 1 ? nil : .invalidUrl
    }

    static func checkEmployeeCount(_ value: String?) -> FieldError? {
        if isBlank(value) { return nil }
        return matches((value ?? "").trimmed, #"^\d+(-\d+)?\+?$"#) ? nil : .invalidEmployees
    }

    static func checkOptionalAmount(_ value: String?) -> FieldError? {
        if isBlank(value) { return nil }
        if let parsed = parseAmountInput(value), parsed >= 0 { return nil }
        return .invalidNumber
    }

    /// `12,50` or `12.50` → 12.5; nil for empty or not a number.
    static func parseAmountInput(_ value: String?) -> Double? {
        guard let trimmed = value?.trimmed, !trimmed.isEmpty else { return nil }
        var text = trimmed
        if let comma = text.firstIndex(of: ",") { text.replaceSubrange(comma ... comma, with: ".") }
        guard let number = Double(text), number.isFinite else { return nil }
        return number
    }

    static func optionalText(_ value: String?) -> String? {
        text(value)
    }

    static func validatePerson(firstName: String, lastName: String, email: String) -> [String: FieldError] {
        collect([
            ("firstName", isBlank(firstName) && isBlank(lastName) ? .required : nil),
            ("email", checkOptionalEmail(email)),
        ])
    }

    static func validateCompany(name: String, email: String) -> [String: FieldError] {
        collect([("name", checkRequired(name)), ("email", checkOptionalEmail(email))])
    }

    static func validateCompanyDetails(name: String, email: String, website: String, employees: String) -> [String: FieldError] {
        collect([
            ("name", checkRequired(name)),
            ("email", checkOptionalEmail(email)),
            ("website", checkWebsite(website)),
            ("employeeCount", checkEmployeeCount(employees)),
        ])
    }

    static func validateDeal(name: String, value: String) -> [String: FieldError] {
        collect([("name", checkRequired(name)), ("value", checkOptionalAmount(value))])
    }

    static func validateActivity(subject: String) -> [String: FieldError] {
        collect([("subject", checkRequired(subject))])
    }

    private static func collect(_ checks: [(String, FieldError?)]) -> [String: FieldError] {
        var errors: [String: FieldError] = [:]
        for (key, error) in checks {
            if let error { errors[key] = error }
        }
        return errors
    }

    // MARK: Notes

    static let defaultNoteSubject = "Note"
    private static let maxSubjectLength = 255
    private static let headingPattern = #"<h[1-3][^>]*>([\s\S]*?)</h[1-3]>"#
    private static let lineBreakingTagPattern = #"</(?:p|div|h[1-6]|li|blockquote|pre)>|<br\s*/?>"#
    private static let plainTagNames: Set<String> = ["p", "br", "h1", "h2", "h3", "div", "span"]
    private static let entities = ["&nbsp;": " ", "&lt;": "<", "&gt;": ">", "&quot;": "\"", "&#39;": "'", "&amp;": "&"]

    private static func tagsOf(_ html: String) -> [String] {
        var tags: [String] = []
        var rest = html[...]
        while let start = rest.firstIndex(of: "<") {
            guard let end = rest[start...].firstIndex(of: ">") else { break }
            tags.append(String(rest[rest.index(after: start) ..< end]))
            rest = rest[rest.index(after: end)...]
        }
        return tags
    }

    private static func stripTags(_ html: String) -> String {
        var text = ""
        var rest = html[...]
        while let start = rest.firstIndex(of: "<") {
            guard let end = rest[start...].firstIndex(of: ">") else { break }
            text += rest[rest.startIndex ..< start]
            rest = rest[rest.index(after: end)...]
        }
        return text + rest
    }

    private static func decode(_ text: String) -> String {
        replacing(text, pattern: "&(?:nbsp|lt|gt|quot|#39|amp);") { entities[$0] ?? $0 }
    }

    private static func escape(_ text: String) -> String {
        text.replacingOccurrences(of: "&", with: "&amp;").replacingOccurrences(of: "<", with: "&lt;").replacingOccurrences(of: ">", with: "&gt;")
    }

    /// A note's HTML as plain text: block ends become new lines.
    static func htmlToText(_ html: String?) -> String {
        guard let html, !html.isEmpty else { return "" }
        let broken = replacing(html, pattern: lineBreakingTagPattern, options: .caseInsensitive) { _ in "\n" }
        return decode(stripTags(broken))
            .split(separator: "\n", omittingEmptySubsequences: false)
            .map { trimEnd(String($0)) }
            .joined(separator: "\n")
            .trimmed
    }

    /// Only paragraphs, breaks, headings, divs and spans: the editor can change it without losing formatting.
    static func isPlainNoteHtml(_ html: String?) -> Bool {
        guard let html, !html.isEmpty else { return true }
        let separators = CharacterSet.whitespacesAndNewlines.union(CharacterSet(charactersIn: "/"))
        return tagsOf(html).allSatisfy { tag in
            let bare = tag.hasPrefix("/") ? String(tag.dropFirst()) : tag
            let name = (bare.components(separatedBy: separators).first ?? "").lowercased()
            return plainTagNames.contains(name)
        }
    }

    /// The first heading is the title, the rest the text.
    static func splitNote(_ html: String?) -> NoteParts {
        guard let html, !html.isEmpty else { return NoteParts(title: "", text: "") }
        guard let regex = try? NSRegularExpression(pattern: headingPattern, options: .caseInsensitive),
              let match = regex.firstMatch(in: html, range: NSRange(html.startIndex..., in: html)),
              let whole = Range(match.range, in: html),
              let inner = Range(match.range(at: 1), in: html)
        else { return NoteParts(title: "", text: htmlToText(html)) }
        let title = htmlToText(String(html[inner]))
        let rest = String(html[html.startIndex ..< whole.lowerBound]) + String(html[whole.upperBound...])
        return NoteParts(title: title, text: htmlToText(rest))
    }

    static func buildNoteHtml(_ parts: NoteParts) -> String {
        var out = ""
        if !isBlank(parts.title) { out += "<h1>\(escape(parts.title.trimmed))</h1>" }
        if !isBlank(parts.text) {
            for line in parts.text.trimmed.split(separator: "\n", omittingEmptySubsequences: false) {
                let line = String(line)
                out += isBlank(line) ? "<p></p>" : "<p>\(escape(line.trimmed))</p>"
            }
        }
        return out
    }

    /// The title, else the first line of text, else "Note"; at most 255 characters.
    static func noteSubject(_ parts: NoteParts) -> String {
        var first = parts.title.trimmed
        if first.isEmpty {
            first = parts.text.split(separator: "\n", omittingEmptySubsequences: false).map { String($0).trimmed }.first { !$0.isEmpty } ?? ""
        }
        return first.isEmpty ? defaultNoteSubject : String(first.prefix(maxSubjectLength))
    }

    static func groupNotes(_ notes: [Note], today: Day = .today, calendar: Calendar = .current) -> [NoteGroup] {
        let yesterday = today.adding(days: -1, calendar: calendar)
        let groups = Dictionary(grouping: notes) { note -> NoteSection in
            let day = WeldDate.parse(note.updatedAt).map { Day($0, calendar: calendar) }
            if note.isFavorite { return .pinned }
            if day == today { return .today }
            if day == yesterday { return .yesterday }
            return .earlier
        }
        return NoteSection.allCases.compactMap { section in
            guard let items = groups[section], !items.isEmpty else { return nil }
            return NoteGroup(section: section, notes: items)
        }
    }

    // MARK: Field options

    static let lifecycleStages = ["subscriber", "lead", "marketing_qualified", "sales_qualified", "opportunity", "customer", "evangelist"]

    /// The statuses every workspace starts with, with their colours: shown when
    /// `/api/customer-statuses` lists none (a server from before they were rows).
    static let builtInStatuses: [(value: String, color: String)] = [
        ("prospect", "#3B82F6"),
        ("active", "#10B981"),
        ("inactive", "#9CA3AF"),
        ("churned", "#EF4444"),
        ("blacklisted", "#52525B"),
    ]

    /// The English name the server gives each built-in status. A workspace may
    /// rename one; until it does, the app shows it in the user's language.
    static let builtInStatusNames = [
        "prospect": "Prospect", "active": "Active", "inactive": "Inactive", "churned": "Churned", "blacklisted": "Blacklisted",
    ]

    /// Whether a workspace status is a built-in one still named as it started,
    /// so its label comes from the app's strings.
    static func isUnrenamedBuiltIn(slug: String, name: String) -> Bool {
        builtInStatusNames[slug] == name
    }

    private static let namedColors = [
        "blue": "#3B82F6", "green": "#10B981", "gray": "#9CA3AF", "grey": "#9CA3AF", "red": "#EF4444",
        "zinc": "#52525B", "yellow": "#EAB308", "orange": "#F97316", "purple": "#A855F7", "pink": "#EC4899",
        "indigo": "#6366F1", "teal": "#14B8A6", "cyan": "#06B6D4", "amber": "#F59E0B", "emerald": "#10B981",
        "lime": "#84CC16", "sky": "#0EA5E9", "violet": "#8B5CF6", "rose": "#F43F5E", "fuchsia": "#D946EF",
        "slate": "#64748B",
    ]

    /// `#3B82F6`, `blue` or `bg-blue-500` as a hex colour; nil for anything else.
    static func toHexColor(_ color: String?) -> String? {
        guard let color, !color.isEmpty else { return nil }
        if color.hasPrefix("#") { return color }
        guard let name = firstGroup(color, pattern: "^(?:bg-)?([a-z]+)") else { return nil }
        return namedColors[name]
    }

    /// `#RRGGBB` (or `#RGB`, `#AARRGGBB`) as an ARGB number; nil when it isn't one.
    static func argb(_ hex: String?) -> UInt32? {
        guard var text = toHexColor(hex) else { return nil }
        if text.hasPrefix("#") { text.removeFirst() }
        switch text.count {
        case 3:
            let full = text.map { "\($0)\($0)" }.joined()
            return UInt32(full, radix: 16).map { 0xFF00_0000 | $0 }
        case 6:
            return UInt32(text, radix: 16).map { 0xFF00_0000 | $0 }
        case 8:
            return UInt32(text, radix: 16)
        default:
            return nil
        }
    }

    static let preferredLanguageCodes = [
        "en", "nl", "de", "fr", "es", "it", "pt", "pl", "sv", "da", "nb", "fi",
        "cs", "sk", "hu", "ro", "bg", "el", "hr", "sl", "sr", "lt", "lv", "et",
        "tr", "ru", "uk", "ar", "he", "fa", "hi", "zh", "ja", "ko", "th", "vi",
        "id", "ms",
    ]

    /// A language code's name in `locale`, capitalised; the code itself when the phone doesn't know it.
    static func languageName(_ code: String?, locale: Locale = .current) -> String {
        guard let code, !code.isEmpty else { return "" }
        guard let name = locale.localizedString(forLanguageCode: code), !name.isEmpty,
              name.caseInsensitiveCompare(code) != .orderedSame else { return code.uppercased() }
        return name.prefix(1).uppercased(with: locale) + name.dropFirst()
    }

    /// The preferred-language choices (code, name), by name.
    static func languageOptions(locale: Locale = .current) -> [(code: String, name: String)] {
        preferredLanguageCodes
            .map { (code: $0, name: languageName($0, locale: locale)) }
            .sorted { $0.name.lowercased(with: locale) < $1.name.lowercased(with: locale) }
    }

    // MARK: Custom fields

    static let textFieldTypes: Set<String> = ["text", "textarea", "url", "email", "phone", "number", "currency", "date"]
    static let readOnlyFieldTypes: Set<String> = ["file", "entity_ref"]
    static let knownFieldTypes: Set<String> = [
        "text", "textarea", "number", "date", "single_select", "multi_select", "boolean",
        "url", "email", "phone", "currency", "rating", "file", "user_ref", "entity_ref",
    ]

    private static func optionLabel(_ def: CustomFieldDefinition, _ value: String) -> String {
        def.options.first { $0.value == value }?.label ?? value
    }

    /// A custom field's value as the platform shows it: yes/no, an option's
    /// label, a localised date, stars, an amount and currency, a member's name.
    static func formatCustomValue(
        _ def: CustomFieldDefinition,
        _ value: JSONValue?,
        yes: String,
        no: String,
        formatDay: (Day) -> String,
        memberName: (String) -> String? = { _ in nil }
    ) -> String {
        guard let value, value != .null else { return "" }
        let text = value.content
        if text == "" { return "" }
        let raw = text ?? value.jsonText
        switch def.fieldType {
        case "boolean":
            if case .bool(true) = value { return yes }
            return text == "true" ? yes : no
        case "single_select":
            return optionLabel(def, raw)
        case "multi_select":
            if case let .array(items) = value {
                return items.map { optionLabel(def, $0.content ?? $0.jsonText) }.joined(separator: ", ")
            }
            return optionLabel(def, raw)
        case "date":
            if let text, text.count >= 10, let day = Day(iso: String(text.prefix(10))) { return formatDay(day) }
            return raw
        case "rating":
            let stars = value.doubleValue.map { Int(min(max($0, 0), 5)) } ?? 0
            return String(repeating: "★", count: stars)
        case "currency":
            if case let .object(fields) = value, fields["amount"] != nil {
                return [fields["amount"], fields["currency"]]
                    .compactMap { $0 }
                    .filter { $0 != .null }
                    .map { $0.content ?? $0.jsonText }
                    .joined(separator: " ")
            }
            return raw
        case "user_ref":
            return memberName(raw) ?? raw
        default:
            return raw
        }
    }

    /// A stored value as the text a field edits.
    static func customValueToInput(_ def: CustomFieldDefinition, _ value: JSONValue?) -> String {
        guard let value, value != .null else { return "" }
        let text = value.content
        if def.fieldType == "date", let text {
            return containsMatch(text, #"^\d{4}-\d{2}-\d{2}"#) ? String(text.prefix(10)) : text
        }
        if def.fieldType == "currency", case let .object(fields) = value, let amount = fields["amount"] {
            return amount.content ?? ""
        }
        return text ?? value.jsonText
    }

    /// Typed text as the value to store: `.null` for empty, a number for a
    /// number or currency field, `YYYY-MM-DD` for a date. Nil when the text
    /// isn't valid for the field.
    static func customInputToValue(_ def: CustomFieldDefinition, _ text: String) -> JSONValue? {
        let trimmed = text.trimmed
        if trimmed.isEmpty { return .null }
        if def.fieldType == "number" || def.fieldType == "currency" {
            return parseAmountInput(trimmed).map(jsonNumber)
        }
        if def.fieldType == "date" {
            guard case let .success(day?) = parseDayInput(trimmed) else { return nil }
            return .string(day.description)
        }
        return .string(trimmed)
    }

    /// An edited value as it is stored: a currency field kept as
    /// `{"amount", "currency"}` keeps its currency and gets the new amount.
    static func customEditedValue(_ def: CustomFieldDefinition, stored: JSONValue?, edited: JSONValue) -> JSONValue {
        if def.fieldType == "currency", case var .object(fields)? = stored, fields["amount"] != nil, case .number = edited {
            fields["amount"] = edited
            return .object(fields)
        }
        return edited
    }

    /// A number to store; a whole one goes out as an integer (`JSONValue.foundationValue`).
    static func jsonNumber(_ value: Double) -> JSONValue {
        .number(value)
    }

    /// The stored values with the edits on top, empty ones left out: the whole map the server takes.
    static func mergeCustomValues(_ stored: CustomFieldValues, _ edits: CustomFieldValues) -> CustomFieldValues {
        stored.merging(edits) { _, edit in edit }.filter { _, value in
            switch value {
            case .null: return false
            case let .string(text): return !text.isEmpty
            case let .array(items): return !items.isEmpty
            default: return true
            }
        }
    }

    // MARK: Records

    static func formatAddress(_ address: Address?) -> String {
        guard let address else { return "" }
        let cityLine = [text(address.postalCode), text(address.city)].compactMap { $0 }.joined(separator: " ")
        return [text(address.line1), text(address.line2), cityLine.isEmpty ? nil : cityLine, text(address.state), text(address.country)]
            .compactMap { $0 }
            .joined(separator: ", ")
    }

    /// The company or person an activity is about.
    static func recordOfActivity(
        customerId: String?,
        contactId: String?,
        personId: String?,
        relatedTo: String?,
        relatedToId: String?,
        relatedToName: String?
    ) -> RecordRef? {
        if let person = text(contactId) ?? text(personId) { return RecordRef(kind: .person, id: person, name: relatedToName) }
        if let company = text(customerId) { return RecordRef(kind: .company, id: company, name: relatedToName) }
        guard let related = text(relatedToId) else { return nil }
        switch relatedTo {
        case "person", "contact": return RecordRef(kind: .person, id: related, name: relatedToName)
        case "company", "customer": return RecordRef(kind: .company, id: related, name: relatedToName)
        default: return nil
        }
    }

    /// An audit change's value as one short line.
    static func auditValue(_ value: JSONValue?) -> String {
        guard let value else { return "—" }
        switch value {
        case .null:
            return "—"
        case .bool, .number, .string:
            let content = value.content ?? ""
            return content.isEmpty ? "—" : content
        case let .array(items):
            return items.map { auditValue($0) }.joined(separator: ", ")
        case .object:
            let json = value.jsonText
            return json.count > 80 ? String(json.prefix(77)) + "…" : json
        }
    }

    // MARK: Links and notifications

    /// A `weldcrm://` link or an expo-router path (`/company/<id>`), as the
    /// Expo app's routes; nil for another link (the sign-in's
    /// `weldcrm://sso-callback`) or one without a valid id.
    static func routeForLink(_ link: String?) -> CRMRoute? {
        guard let trimmed = text(link) else { return nil }
        let prefix = "weldcrm://"
        var path: String
        if trimmed.lowercased().hasPrefix(prefix) {
            path = String(trimmed.dropFirst(prefix.count))
        } else if trimmed.hasPrefix("/") {
            path = trimmed
        } else {
            return nil
        }
        path = before(path, "#")
        var params: [String: String] = [:]
        for pair in after(path, "?").split(separator: "&", omittingEmptySubsequences: false) {
            let parts = pair.split(separator: "=", maxSplits: 1, omittingEmptySubsequences: false)
            guard parts.count == 2 else { continue }
            params[String(parts[0])] = urlDecoded(String(parts[1]))
        }
        let parts = before(path, "?").split(separator: "/").map(String.init).filter { $0 != "(tabs)" && $0 != "index" }
        let id = parts.count > 1 && safeId(parts[1]) ? parts[1] : nil
        let name = text(params["name"])
        let recordParam: RecordRef? = {
            guard let kind = RecordKind.of(params["recordKind"]), let recordId = params["recordId"], safeId(recordId) else { return nil }
            return RecordRef(kind: kind, id: recordId, name: text(params["recordName"]))
        }()
        func safe(_ key: String) -> String? {
            guard let value = params[key], safeId(value) else { return nil }
            return value
        }
        guard let first = parts.first else { return .home }
        let isNew = parts.count == 2 && parts[1] == "new"
        switch first {
        case "companies": return .companies(filter: params["filter"])
        case "people": return .people(filter: params["filter"])
        case "tasks": return .tasks(create: params["new"] == "1")
        case "more": return .more
        case "company":
            if isNew { return .newCompany }
            if parts.count == 2, let id { return .company(id: id, name: name, tab: params["tab"], edit: params["edit"] == "true") }
            return nil
        case "person":
            if isNew { return .newPerson(companyId: safe("companyId"), companyName: text(params["companyName"])) }
            if parts.count == 2, let id { return .person(id: id, name: name, tab: params["tab"], edit: params["edit"] == "true") }
            return nil
        case "deal":
            if isNew {
                return .newDeal(NewDealRoute(
                    pipelineId: safe("pipelineId"),
                    stageId: safe("stageId"),
                    companyId: safe("companyId"),
                    companyName: text(params["companyName"]),
                    personId: safe("personId"),
                    personName: text(params["personName"])
                ))
            }
            if parts.count == 2, let id { return .deal(id: id, name: name) }
            return nil
        case "deals": return .deals(create: params["new"] == "1")
        case "lists":
            if parts.count == 1 { return .lists }
            if parts.count == 2, let id { return .listDetail(id: id, name: name, kind: RecordKind.of(params["kind"])) }
            return nil
        case "notes": return .notes
        case "note":
            if isNew { return .note(id: nil, record: recordParam) }
            if parts.count == 2, let id { return .note(id: id) }
            return nil
        case "sequences":
            if parts.count == 1 { return .sequences }
            if parts.count == 2, let id { return .sequenceDetail(id: id, name: name) }
            return nil
        case "activity":
            return isNew ? .newActivity(record: recordParam, opportunityId: safe("opportunityId")) : nil
        default:
            return nil
        }
    }

    /// Where a notification opens: its `route` (the Expo app's path), else the
    /// record it names (`entityType`/`entityId`), else the platform link in
    /// its `actionUrl`; Home for anything else.
    static func routeForPush(_ values: [String: String]) -> CRMRoute {
        if let route = routeForLink(values["route"]) { return route }
        if let entityId = values["entityId"], safeId(entityId) {
            switch values["entityType"] {
            case "company", "customer": return .company(id: entityId)
            case "person", "contact": return .person(id: entityId)
            case "opportunity", "deal": return .deal(id: entityId)
            case "sequence", "crm_sequence": return .sequenceDetail(id: entityId)
            case "list", "crm_list": return .listDetail(id: entityId)
            default: break
            }
        }
        let url = values["actionUrl"] ?? ""
        if let id = firstGroup(url, pattern: "[?&]stack=company:([^&#]+)").map(urlDecoded), safeId(id) { return .company(id: id) }
        if let id = firstGroup(url, pattern: "[?&]stack=person:([^&#]+)").map(urlDecoded), safeId(id) { return .person(id: id) }
        if let id = firstGroup(url, pattern: "[?&]entity=opportunity:([^&#]+)").map(urlDecoded), safeId(id) { return .deal(id: id) }
        if let id = firstGroup(url, pattern: "/weldcrm/sequences/([^/?#]+)"), safeId(id) { return .sequenceDetail(id: id) }
        if url.contains("/weldcrm/tasks") || values["entityType"] == "task" { return .tasks() }
        return .home
    }

    /// An id as the server makes them: letters, digits, `_` and `-`.
    static func safeId(_ value: String?) -> Bool {
        guard let value, (1 ... 64).contains(value.count) else { return false }
        return value.unicodeScalars.allSatisfy { scalar in
            scalar == "_" || scalar == "-" || CharacterSet.letters.contains(scalar) || CharacterSet.decimalDigits.contains(scalar)
        }
    }

    // MARK: Helpers

    /// Trimmed, or nil when nothing is left (Kotlin's private `text()`).
    static func text(_ value: String?) -> String? {
        guard let trimmed = value?.trimmed, !trimmed.isEmpty else { return nil }
        return trimmed
    }

    private static func urlDecoded(_ value: String) -> String {
        value.replacingOccurrences(of: "+", with: " ").removingPercentEncoding ?? value
    }

    private static func before(_ text: String, _ separator: Character) -> String {
        text.firstIndex(of: separator).map { String(text[..<$0]) } ?? text
    }

    private static func after(_ text: String, _ separator: Character) -> String {
        text.firstIndex(of: separator).map { String(text[text.index(after: $0)...]) } ?? ""
    }

    private static func trimEnd(_ text: String) -> String {
        var result = Substring(text)
        while let last = result.last, last.isWhitespace { result.removeLast() }
        return String(result)
    }

    /// The whole text matches `pattern` (Kotlin `Regex.matches`).
    private static func matches(_ text: String, _ pattern: String) -> Bool {
        guard let regex = try? NSRegularExpression(pattern: pattern) else { return false }
        let range = NSRange(text.startIndex..., in: text)
        guard let match = regex.firstMatch(in: text, range: range) else { return false }
        return match.range == range
    }

    private static func containsMatch(_ text: String, _ pattern: String) -> Bool {
        guard let regex = try? NSRegularExpression(pattern: pattern) else { return false }
        return regex.firstMatch(in: text, range: NSRange(text.startIndex..., in: text)) != nil
    }

    private static func firstGroup(_ text: String, pattern: String) -> String? {
        guard let regex = try? NSRegularExpression(pattern: pattern),
              let match = regex.firstMatch(in: text, range: NSRange(text.startIndex..., in: text)),
              let range = Range(match.range(at: 1), in: text) else { return nil }
        return String(text[range])
    }

    private static func replacing(
        _ text: String,
        pattern: String,
        options: NSRegularExpression.Options = [],
        with replacement: (String) -> String
    ) -> String {
        guard let regex = try? NSRegularExpression(pattern: pattern, options: options) else { return text }
        var result = ""
        var last = text.startIndex
        for match in regex.matches(in: text, range: NSRange(text.startIndex..., in: text)) {
            guard let range = Range(match.range, in: text) else { continue }
            result += text[last ..< range.lowerBound]
            result += replacement(String(text[range]))
            last = range.upperBound
        }
        return result + text[last...]
    }
}

extension String {
    /// Without leading and trailing whitespace and new lines (Kotlin `trim()`).
    var trimmed: String { trimmingCharacters(in: .whitespacesAndNewlines) }
}

extension JSONValue {
    /// What `JSONSerialization` read (`NSNull`, `NSNumber`, strings, arrays, dictionaries).
    init(any value: Any?) {
        switch value {
        case nil, is NSNull:
            self = .null
        case let number as NSNumber:
            if CFGetTypeID(number) == CFBooleanGetTypeID() {
                self = .bool(number.boolValue)
            } else {
                self = .number(number.doubleValue)
            }
        case let text as String:
            self = .string(text)
        case let items as [Any]:
            self = .array(items.map { JSONValue(any: $0) })
        case let fields as [String: Any]:
            self = .object(fields.mapValues { JSONValue(any: $0) })
        default:
            self = .null
        }
    }

    /// For `JSONSerialization`: a whole number below 10^15 goes out as an
    /// integer, as `CrmLogic.jsonNumber` writes it.
    var foundationValue: Any {
        switch self {
        case .null: return NSNull()
        case let .bool(value): return value
        case let .number(value): return Self.isWhole(value) ? Int64(value) as Any : value as Any
        case let .string(value): return value
        case let .array(items): return items.map(\.foundationValue)
        case let .object(fields): return fields.mapValues(\.foundationValue)
        }
    }

    /// A primitive's text (Kotlin `contentOrNull`): the string, `true`/`false`,
    /// the number (`5`, not `5.0`); nil for null, arrays and objects.
    var content: String? {
        switch self {
        case let .string(value): return value
        case let .bool(value): return value ? "true" : "false"
        case let .number(value): return Self.numberText(value)
        case .null, .array, .object: return nil
        }
    }

    /// The value as compact JSON text, keys sorted.
    var jsonText: String {
        switch self {
        case .null: return "null"
        case let .bool(value): return value ? "true" : "false"
        case let .number(value): return Self.numberText(value)
        case let .string(value): return Self.quoted(value)
        case let .array(items): return "[" + items.map(\.jsonText).joined(separator: ",") + "]"
        case let .object(fields):
            return "{" + fields.keys.sorted().map { Self.quoted($0) + ":" + (fields[$0] ?? .null).jsonText }.joined(separator: ",") + "}"
        }
    }

    /// A number, or a string that reads as one (Kotlin `doubleOrNull`).
    var doubleValue: Double? {
        switch self {
        case let .number(value): return value.isFinite ? value : nil
        case let .string(value): return Double(value.trimmed).flatMap { $0.isFinite ? $0 : nil }
        default: return nil
        }
    }

    private static func isWhole(_ value: Double) -> Bool {
        value.isFinite && value == value.rounded(.down) && abs(value) < 1e15
    }

    private static func numberText(_ value: Double) -> String {
        isWhole(value) ? String(Int64(value)) : "\(value)"
    }

    private static func quoted(_ text: String) -> String {
        var out = "\""
        for scalar in text.unicodeScalars {
            switch scalar {
            case "\"": out += "\\\""
            case "\\": out += "\\\\"
            case "\n": out += "\\n"
            case "\r": out += "\\r"
            case "\t": out += "\\t"
            default:
                if scalar.value < 0x20 {
                    out += String(format: "\\u%04x", scalar.value)
                } else {
                    out.unicodeScalars.append(scalar)
                }
            }
        }
        return out + "\""
    }
}
