import Foundation
import SwiftUI
import WeldCore

// How WeldCRM shows values: money, days, labels and colours. The same as
// `ui/Format.kt` in the Android app.

/// A `#RRGGBB` (or a named colour) as a colour; `fallback` when it isn't one.
func hexColor(_ hex: String?, fallback: Color = Color(argb: 0xFF9C_A3AF)) -> Color {
    CRMLogic.argb(hex).map { Color(argb: $0) } ?? fallback
}

extension Color {
    /// `0xAARRGGBB` as a colour.
    init(argb: UInt32) {
        self.init(
            .sRGB,
            red: Double((argb >> 16) & 0xFF) / 255,
            green: Double((argb >> 8) & 0xFF) / 255,
            blue: Double(argb & 0xFF) / 255,
            opacity: Double((argb >> 24) & 0xFF) / 255
        )
    }
}

private let knownCurrencies = Set(Locale.Currency.isoCurrencies.map(\.identifier))

/// An amount in the phone's locale: `€ 1.250,50`; `compact` shortens from a
/// thousand on (`€ 1,3K`, one decimal at most), as the Expo app's `formatMoney`.
func formatMoney(_ amount: Double, currency: String?, compact: Bool = false, locale: Locale = .current) -> String {
    let code = CRMLogic.usableCurrency(currency)
    let known = code.flatMap { knownCurrencies.contains($0) ? $0 : nil }
    if compact, abs(amount) >= 1000 {
        let number = amount.formatted(.number.notation(.compactName).precision(.fractionLength(0 ... 1)).locale(locale))
        guard let known else { return code.map { "\($0) \(number)" } ?? number }
        // The currency's place and spacing in this locale, around the short number.
        let pattern = Double(0).formatted(.currency(code: known).precision(.fractionLength(0)).locale(locale))
        return pattern.contains("0") ? pattern.replacingOccurrences(of: "0", with: number) : "\(known) \(number)"
    }
    if let known {
        return amount.formatted(.currency(code: known).precision(.fractionLength(0 ... 2)).locale(locale))
    }
    let text = amount.formatted(.number.precision(.fractionLength(0 ... 2)).locale(locale))
    return code.map { "\($0) \(text)" } ?? text
}

/// The currency's sign in this locale (`€`), else its code.
func currencySymbol(_ currency: String?, locale: Locale = .current) -> String {
    let code = CRMLogic.resolveCurrency(currency)
    let formatter = NumberFormatter()
    formatter.numberStyle = .currency
    formatter.locale = locale
    formatter.currencyCode = code
    let symbol = formatter.currencySymbol ?? ""
    return symbol.isEmpty ? code : symbol
}

/// A day as the phone writes it (`27 nov. 2026`).
func dayText(_ day: Day) -> String {
    day.date().formatted(date: .abbreviated, time: .omitted)
}

/// A day without the year: `27 nov.`.
func shortDayText(_ day: Day) -> String {
    day.date().formatted(.dateTime.day().month(.abbreviated))
}

/// A timestamp's day, as `dayText`; empty when it can't be read.
func timestampDay(_ value: String?) -> String {
    WeldDate.parse(value).map { dayText(Day($0)) } ?? ""
}

/// A timestamp with its time.
func timestampText(_ value: String?) -> String {
    WeldDate.parse(value)?.formatted(date: .abbreviated, time: .shortened) ?? ""
}

/// "Today", "Tomorrow" or the short date: a task's due date.
func dueLabel(_ value: String?) -> String {
    guard let day = CRMLogic.dueDay(value) else { return "" }
    let today = Day.workspaceToday
    if day == today { return CRMStrings.commonToday }
    if day == today.adding(days: 1) { return CRMStrings.commonTomorrow }
    return shortDayText(day)
}

/// How long ago, as the Expo app words it ("3 days ago").
func agoText(_ value: String?) -> String {
    switch CRMLogic.ago(value) {
    case .unknown: return CRMStrings.commonDash
    case .today: return CRMStrings.commonToday
    case .yesterday: return CRMStrings.commonYesterday
    case let .days(count): return CRMStrings.commonDaysAgo(count: count)
    case .week: return CRMStrings.commonWeekAgo
    case let .weeks(count): return CRMStrings.commonWeeksAgo(count: count)
    case .month: return CRMStrings.commonMonthAgo
    case let .months(count): return CRMStrings.commonMonthsAgo(count: count)
    case let .on(day): return dayText(day)
    }
}

/// A field's validation message: "First name is required", "Enter a valid email".
func errorText(_ error: FieldError?, field: String) -> String? {
    switch error {
    case nil: return nil
    case .required: return CRMStrings.validationRequired(field: field)
    case .invalidEmail: return CRMStrings.validationInvalidEmail
    case .invalidDate: return CRMStrings.validationInvalidDate
    case .invalidNumber: return CRMStrings.validationInvalidNumber
    case .invalidUrl: return CRMStrings.validationInvalidUrl
    case .invalidEmployees: return CRMStrings.validationInvalidEmployees
    }
}

func taskStatusLabel(_ status: String) -> String {
    switch status {
    case "backlog": return CRMStrings.tasksStatusBacklog
    case "in_progress": return CRMStrings.tasksStatusInProgress
    case "review": return CRMStrings.tasksStatusReview
    case "testing": return CRMStrings.tasksStatusTesting
    case "done": return CRMStrings.tasksStatusDone
    case "cancelled": return CRMStrings.tasksStatusCancelled
    default: return CRMStrings.tasksStatusTodo
    }
}

/// A task status's colour, as the platform's task board.
func taskStatusColor(_ status: String) -> Color {
    switch status {
    case "backlog": return Color(argb: 0xFF9C_A3AF)
    case "in_progress": return Color(argb: 0xFF3B_82F6)
    case "review": return Color(argb: 0xFFA8_55F7)
    case "testing": return Color(argb: 0xFFF5_9E0B)
    case "done": return Color(argb: 0xFF10_B981)
    case "cancelled": return Color(argb: 0xFFEF_4444)
    default: return Color(argb: 0xFF6B_7280)
    }
}

/// The priority's colour (`CRMLogic.priorityColor`).
func priorityColor(_ priority: String?) -> Color {
    hexColor(CRMLogic.priorityColor(priority))
}

func priorityLabel(_ priority: String?) -> String {
    switch priority {
    case "low": return CRMStrings.tasksPriorityLow
    case "medium": return CRMStrings.tasksPriorityMedium
    case "high": return CRMStrings.tasksPriorityHigh
    case "urgent": return CRMStrings.tasksPriorityUrgent
    default: return CRMStrings.tasksNoPriority
    }
}

func repeatLabel(_ frequency: String?) -> String {
    switch frequency {
    case "daily": return CRMStrings.tasksRepeatDaily
    case "weekly": return CRMStrings.tasksRepeatWeekly
    case "biweekly": return CRMStrings.tasksRepeatBiweekly
    case "monthly": return CRMStrings.tasksRepeatMonthly
    case "yearly": return CRMStrings.tasksRepeatYearly
    case "custom": return CRMStrings.tasksRepeatCustom
    default: return CRMStrings.tasksRepeatNever
    }
}

func taskSectionLabel(_ section: TaskSection) -> String {
    switch section {
    case .overdue: return CRMStrings.tasksSectionsOverdue
    case .today: return CRMStrings.tasksSectionsToday
    case .tomorrow: return CRMStrings.tasksSectionsTomorrow
    case .thisWeek: return CRMStrings.tasksSectionsThisWeek
    case .later: return CRMStrings.tasksSectionsLater
    case .noDate: return CRMStrings.tasksSectionsNoDate
    case .completed: return CRMStrings.tasksSectionsCompleted
    }
}

func noteSectionLabel(_ section: NoteSection) -> String {
    switch section {
    case .pinned: return CRMStrings.notesSectionsPinned
    case .today: return CRMStrings.notesSectionsToday
    case .yesterday: return CRMStrings.notesSectionsYesterday
    case .earlier: return CRMStrings.notesSectionsEarlier
    }
}

func lifecycleLabel(_ stage: String?) -> String {
    switch stage {
    case "subscriber": return CRMStrings.recordsLifecycleSubscriber
    case "lead": return CRMStrings.recordsLifecycleLead
    case "marketing_qualified": return CRMStrings.recordsLifecycleMarketingQualified
    case "sales_qualified": return CRMStrings.recordsLifecycleSalesQualified
    case "opportunity": return CRMStrings.recordsLifecycleOpportunity
    case "customer": return CRMStrings.recordsLifecycleCustomer
    case "evangelist": return CRMStrings.recordsLifecycleEvangelist
    case nil, "": return ""
    case let other?: return other
    }
}

/// A built-in status's own label; the workspace's statuses carry theirs.
func builtInStatusLabel(_ value: String) -> String {
    switch value {
    case "prospect": return CRMStrings.statusProspect
    case "active": return CRMStrings.statusActive
    case "inactive": return CRMStrings.statusInactive
    case "churned": return CRMStrings.statusChurned
    case "blacklisted": return CRMStrings.statusBlacklisted
    case "lead": return CRMStrings.statusLead
    case "customer": return CRMStrings.statusCustomer
    case "archived": return CRMStrings.statusArchived
    default: return capitalizedFirst(value.replacingOccurrences(of: "_", with: " "))
    }
}

/// The status choices as the platform shows them: the workspace's
/// (`/api/customer-statuses`, the built-in ones among them unless it deleted
/// them) when it has any, else the built-in five.
func statusOptions(_ custom: [StatusOption]?) -> [SheetOption] {
    if let custom, !custom.isEmpty {
        return custom.map { SheetOption(value: $0.value, label: statusLabel($0), color: hexColor($0.color)) }
    }
    return CRMLogic.builtInStatuses.map { SheetOption(value: $0.value, label: builtInStatusLabel($0.value), color: hexColor($0.color)) }
}

/// A workspace status's label: a built-in one in the user's language while
/// the workspace keeps the name it started with, any other as it was named.
func statusLabel(_ status: StatusOption) -> String {
    CRMLogic.isUnrenamedBuiltIn(slug: status.value, name: status.label) ? builtInStatusLabel(status.value) : status.label
}

func dealStatusLabel(_ status: String) -> String {
    switch status {
    case "won": return CRMStrings.dealsStatusesWon
    case "lost": return CRMStrings.dealsStatusesLost
    case "abandoned": return CRMStrings.dealsStatusesAbandoned
    default: return CRMStrings.dealsStatusesOpen
    }
}

func dealStatusColor(_ status: String) -> Color {
    switch status {
    case "won": return Color(argb: 0xFF10_B981)
    case "lost": return Color(argb: 0xFFEF_4444)
    case "abandoned": return Color(argb: 0xFF9C_A3AF)
    default: return Color(argb: 0xFF3B_82F6)
    }
}

func activityTypeLabel(_ type: String) -> String {
    switch type {
    case "call": return CRMStrings.activityTypesCall
    case "email": return CRMStrings.activityTypesEmail
    case "meeting": return CRMStrings.activityTypesMeeting
    case "note": return CRMStrings.activityTypesNote
    case "task": return CRMStrings.activityTypesTask
    case "sms": return CRMStrings.activityTypesSms
    case "linkedin": return CRMStrings.activityTypesLinkedin
    case "demo": return CRMStrings.activityTypesDemo
    case "presentation": return CRMStrings.activityTypesPresentation
    default: return capitalizedFirst(type)
    }
}

func sequenceStatusLabel(_ status: String) -> String {
    switch status {
    case "draft": return CRMStrings.sequencesStatusDraft
    case "active": return CRMStrings.sequencesStatusActive
    case "paused": return CRMStrings.sequencesStatusPaused
    case "archived": return CRMStrings.sequencesStatusArchived
    default: return status
    }
}

func sequenceStatusColor(_ status: String) -> Color {
    switch status {
    case "active": return Color(argb: 0xFF10_B981)
    case "paused": return Color(argb: 0xFFF5_9E0B)
    case "archived": return Color(argb: 0xFF9C_A3AF)
    default: return Color(argb: 0xFF6B_7280)
    }
}

func enrollmentStatusLabel(_ status: String) -> String {
    switch status {
    case "active": return CRMStrings.sequencesEnrollmentStatusActive
    case "completed": return CRMStrings.sequencesEnrollmentStatusCompleted
    case "failed": return CRMStrings.sequencesEnrollmentStatusFailed
    case "paused": return CRMStrings.sequencesEnrollmentStatusPaused
    case "pending": return CRMStrings.sequencesEnrollmentStatusPending
    case "unenrolled": return CRMStrings.sequencesEnrollmentStatusUnenrolled
    default: return status
    }
}

func enrollmentStatusColor(_ status: String) -> Color {
    switch status {
    case "active": return Color(argb: 0xFF3B_82F6)
    case "completed": return Color(argb: 0xFF10_B981)
    case "failed": return Color(argb: 0xFFEF_4444)
    case "paused": return Color(argb: 0xFFF5_9E0B)
    default: return Color(argb: 0xFF9C_A3AF)
    }
}

func meetingStatusLabel(_ status: String) -> String {
    switch status {
    case "scheduled": return CRMStrings.recordsMeetingStatusScheduled
    case "in_progress": return CRMStrings.recordsMeetingStatusInProgress
    case "completed": return CRMStrings.recordsMeetingStatusCompleted
    case "cancelled": return CRMStrings.recordsMeetingStatusCancelled
    default: return status
    }
}

func attendeesText(_ count: Int) -> String {
    CRMStrings.recordsAttendees(count)
}

/// The first letter in capitals (Kotlin `replaceFirstChar { it.titlecase() }`).
func capitalizedFirst(_ text: String) -> String {
    text.prefix(1).uppercased() + text.dropFirst()
}
