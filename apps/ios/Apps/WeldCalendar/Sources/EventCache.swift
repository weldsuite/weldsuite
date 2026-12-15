import Foundation
import Observation
import WeldCore

/// The events of the months the screens have shown, loaded a month at a
/// time and indexed by day, so swiping between days and scrolling through
/// months draws from memory. A change in the app, a realtime event or a
/// calendar shown or hidden asks every loaded month again.
@MainActor
@Observable
final class EventCache {
    /// Every loaded event by the days it covers, sorted the way the lists show them.
    private(set) var byDay: [Day: [CalendarEvent]] = [:]
    private(set) var byID: [String: CalendarEvent] = [:]
    /// Why the last request failed, while nothing is loaded.
    private(set) var failure: APIError?
    /// Goes up whenever the index changes.
    private(set) var revision = 0

    @ObservationIgnored private var months: [YearMonth: [CalendarEvent]] = [:]
    @ObservationIgnored private var inFlight: Set<YearMonth> = []
    /// The months whose request failed, asked for again by `retry` and `refresh`.
    @ObservationIgnored private var failed: Set<YearMonth> = []
    @ObservationIgnored private var key = ""
    @ObservationIgnored private var generation = 0

    private var calendar: Calendar { CalendarDates.calendar() }

    /// The events on `day`: all-day and multi-day ones first, then by start.
    func events(on day: Day) -> [CalendarEvent] {
        byDay[day] ?? []
    }

    /// Loads the months not loaded yet.
    func ensure(_ wanted: [YearMonth], store: CalendarStore) async {
        guard store.calendars.data != nil else { return }
        if store.loadKey != key { await reset(store) }
        let missing = wanted.filter { months[$0] == nil && !inFlight.contains($0) }
        guard !missing.isEmpty else { return }
        await load(missing, store: store)
    }

    /// Asks every loaded month again, and the ones that failed, keeping what's shown until the answers are in.
    func refresh(_ store: CalendarStore) async {
        guard store.calendars.data != nil else { return }
        key = store.loadKey
        let loaded = Array(Set(months.keys).union(failed))
        guard !loaded.isEmpty else { return }
        await load(loaded, store: store)
    }

    /// Asks again for the months whose request failed: the error screen's Try again.
    func retry(_ store: CalendarStore) async {
        await ensure(Array(failed), store: store)
    }

    /// The shown calendars or the workspace changed: what's loaded no longer counts.
    private func reset(_ store: CalendarStore) async {
        let loaded = Array(months.keys)
        key = store.loadKey
        generation += 1
        inFlight = []
        failed = []
        guard !loaded.isEmpty else { return }
        await load(loaded, store: store)
    }

    private func load(_ list: [YearMonth], store: CalendarStore) async {
        let mine = generation
        inFlight.formUnion(list)
        defer { if mine == generation { inFlight.subtract(list) } }
        // One request for the whole span: neighbouring months come together.
        let sorted = list.sorted()
        guard let first = sorted.first, let last = sorted.last else { return }
        let start = CalendarDates.startOf(first.firstDay.adding(days: -1, calendar), calendar)
        let end = CalendarDates.endOf(last.adding(months: 1).firstDay, calendar)
        do {
            let events = try await store.events(start: start, end: end, calendarIDs: store.visibleCalendarIDs)
            guard mine == generation else { return }
            for month in sorted {
                let monthStart = month.firstDay
                let monthEnd = month.adding(months: 1).firstDay.adding(days: -1, calendar)
                months[month] = events.filter { event in
                    let range = EventLists.dayRange(event, calendar)
                    return range.first <= monthEnd && range.last >= monthStart
                }
            }
            failed.subtract(sorted)
            failure = nil
            rebuild()
        } catch {
            guard mine == generation else { return }
            failed.formUnion(sorted)
            if months.isEmpty { failure = APIError.from(error) }
        }
    }

    private func rebuild() {
        var ids: [String: CalendarEvent] = [:]
        for list in months.values {
            for event in list { ids[event.id] = event }
        }
        var days: [Day: [CalendarEvent]] = [:]
        for event in ids.values {
            for day in EventLists.coveredDays(event, calendar) { days[day, default: []].append(event) }
        }
        for (day, list) in days {
            days[day] = list.sorted { a, b in
                let aLong = EventLists.spansDays(a), bLong = EventLists.spansDays(b)
                if aLong != bLong { return aLong }
                if a.start != b.start { return a.start < b.start }
                let aEnd = a.end ?? a.start, bEnd = b.end ?? b.start
                if aEnd != bEnd { return aEnd > bEnd }
                return a.title < b.title
            }
        }
        byID = ids
        byDay = days
        revision += 1
    }

    /// Forget everything: signed out or another workspace.
    func clear() {
        months = [:]
        inFlight = []
        failed = []
        byDay = [:]
        byID = [:]
        failure = nil
        key = ""
        generation += 1
        revision += 1
    }
}

extension CalendarStore {
    /// `calendarIds` for the range request: nil until the calendars are known, or when none is hidden.
    var visibleCalendarIDs: String? {
        calendars.data.flatMap { Visibility.calendarIDsParam($0, hidden: hidden) }
    }
}
