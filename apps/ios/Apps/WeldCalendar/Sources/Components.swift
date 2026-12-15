import SwiftUI
import WeldCore
import WeldUI

/// The workspace hub's topics for calendars and their events: what every screen reloads on.
let calendarTopics = ["calendar_event", "calendar", "calendar_share"]

extension Color {
    /// A `#RRGGBB` string as a colour; the platform's default calendar blue for anything else.
    init(hex: String?) {
        let value = parseHex(hex) ?? parseHex(defaultCalendarHex) ?? 0
        self.init(
            red: Double((value >> 16) & 0xFF) / 255,
            green: Double((value >> 8) & 0xFF) / 255,
            blue: Double(value & 0xFF) / 255
        )
    }

}

// MARK: - Words for dates and values

enum CalendarText {
    /// "09:00", or "9:00 AM", as the phone shows times.
    static func time(_ date: Date) -> String {
        AppleDates.time(date)
    }

    static func type(_ type: EventType) -> String {
        switch type {
        case .meeting: return CalendarStrings.eventTypeMeeting
        case .call: return CalendarStrings.eventTypeCall
        case .appointment: return CalendarStrings.eventTypeAppointment
        case .event: return CalendarStrings.eventTypeEvent
        case .reminder: return CalendarStrings.eventTypeReminder
        case .other: return CalendarStrings.eventTypeOther
        }
    }

    static func status(_ status: EventStatus) -> String {
        switch status {
        case .confirmed: return CalendarStrings.statusConfirmed
        case .tentative: return CalendarStrings.statusTentative
        case .cancelled: return CalendarStrings.statusCancelled
        }
    }

    static func priority(_ priority: EventPriority) -> String {
        switch priority {
        case .low: return CalendarStrings.priorityLow
        case .normal: return CalendarStrings.priorityNormal
        case .high: return CalendarStrings.priorityHigh
        case .urgent: return CalendarStrings.priorityUrgent
        }
    }

    static func response(_ response: GuestResponse) -> String {
        switch response {
        case .accepted: return CalendarStrings.responseAccepted
        case .declined: return CalendarStrings.responseDeclined
        case .tentative: return CalendarStrings.responseTentative
        case .pending: return CalendarStrings.responsePending
        }
    }

    static func preset(_ preset: RepeatPreset) -> String {
        switch preset {
        case .never: return CalendarStrings.repeatNone
        case .daily: return CalendarStrings.repeatDaily
        case .weekdays: return CalendarStrings.repeatWeekdays
        case .weekly: return CalendarStrings.repeatWeekly
        case .monthly: return CalendarStrings.repeatMonthly
        case .yearly: return CalendarStrings.repeatYearly
        }
    }

    static func swatch(_ swatch: CalendarSwatch) -> String {
        switch swatch {
        case .blue: return CalendarStrings.calendarsColorNamesBlue
        case .red: return CalendarStrings.calendarsColorNamesRed
        case .green: return CalendarStrings.calendarsColorNamesGreen
        case .amber: return CalendarStrings.calendarsColorNamesAmber
        case .violet: return CalendarStrings.calendarsColorNamesViolet
        case .pink: return CalendarStrings.calendarsColorNamesPink
        case .cyan: return CalendarStrings.calendarsColorNamesCyan
        case .orange: return CalendarStrings.calendarsColorNamesOrange
        case .teal: return CalendarStrings.calendarsColorNamesTeal
        case .indigo: return CalendarStrings.calendarsColorNamesIndigo
        }
    }

    /// A rule in words: "Every 2 weeks on Mon, Wed, until 31 Dec 2030". Nil when it doesn't repeat.
    static func repeats(_ rule: String?, _ calendar: Calendar) -> String? {
        guard let rule, !rule.trimmingCharacters(in: .whitespaces).isEmpty else { return nil }
        guard let parsed = RRule.parse(rule) else { return CalendarStrings.repeatCustom }
        if parsed.frequency == .weekly, parsed.interval == 1, parsed.days == RepeatPreset.workdays, parsed.count == nil, parsed.until == nil {
            return CalendarStrings.repeatWeekdays
        }
        let every: String
        switch parsed.frequency {
        case .daily: every = CalendarStrings.repeatEveryDays(parsed.interval)
        case .weekly: every = CalendarStrings.repeatEveryWeeks(parsed.interval)
        case .monthly: every = CalendarStrings.repeatEveryMonths(parsed.interval)
        case .yearly: every = CalendarStrings.repeatEveryYears(parsed.interval)
        }
        var text = every
        if !parsed.days.isEmpty {
            let symbols = calendar.shortWeekdaySymbols
            let names = parsed.days.map { day in symbols.indices.contains(day.calendarWeekday - 1) ? symbols[day.calendarWeekday - 1] : "" }
            text = CalendarStrings.repeatOnDays(rule: every, days: names.joined(separator: ", "))
        }
        if let until = parsed.until {
            let date = until.start(calendar).formatted(.dateTime.day().month(.abbreviated).year())
            return CalendarStrings.repeatUntil(rule: text, date: date)
        }
        if let count = parsed.count {
            return CalendarStrings.repeatWithLimit(rule: text, limit: CalendarStrings.repeatTimes(count))
        }
        return text
    }

    /// A failed action's message: what failed, then why.
    static func failure(_ what: String, _ error: Error) -> String {
        "\(what)\n\(apiErrorMessage(APIError.from(error)))"
    }
}

/// The events that couldn't load, with Try again, over a screen that has none to show.
private struct EventsFailureOverlay: ViewModifier {
    let store: CalendarStore
    @Environment(EventCache.self) private var cache

    func body(content: Content) -> some View {
        content.overlay {
            if let failure = cache.failure {
                LoadErrorView(error: failure) { await cache.retry(store) }
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .background(CalStyle.background)
            }
        }
    }
}

extension View {
    /// Shows why the events couldn't load, with Try again, while none are loaded.
    func eventsFailure(store: CalendarStore) -> some View {
        modifier(EventsFailureOverlay(store: store))
    }
}
