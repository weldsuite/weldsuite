import SwiftUI
import WeldCore
import WeldUI

/// Calendar's search: the bar turns into a glass search field with a close
/// button, the screen dims until something is typed, and the matches are
/// listed by day. It looks through the events from three months back to a
/// year ahead.
struct SearchView: View {
    let store: CalendarStore
    let nav: CalendarNav

    @State private var query = ""
    @State private var events: [CalendarEvent] = []
    @State private var loaded = false
    @FocusState private var focused: Bool

    private var calendar: Calendar { CalendarDates.calendar() }

    var body: some View {
        let text = query.trimmingCharacters(in: .whitespaces)
        VStack(spacing: 0) {
            HStack(spacing: 10) {
                HStack(spacing: 6) {
                    Image(systemName: "magnifyingglass")
                        .font(.system(size: 17, weight: .medium))
                        .foregroundStyle(CalStyle.secondary)
                    TextField(CalendarStrings.searchPlaceholder, text: $query)
                        .font(.system(size: 17))
                        .focused($focused)
                        .submitLabel(.search)
                        .autocorrectionDisabled()
                        .accessibilityIdentifier("search-field")
                    if !query.isEmpty {
                        Button { query = "" } label: {
                            Image(systemName: "xmark.circle.fill").foregroundStyle(CalStyle.tertiary)
                        }
                        .buttonStyle(.plain)
                    } else {
                        Image(systemName: "mic.fill")
                            .font(.system(size: 17))
                            .foregroundStyle(CalStyle.secondary)
                    }
                }
                .padding(.horizontal, 14)
                .frame(height: 48)
                .glassCapsule()
                Button {
                    focused = false
                    nav.searching = false
                } label: {
                    Image(systemName: "xmark")
                        .font(.system(size: 17, weight: .medium))
                        .foregroundStyle(CalStyle.label)
                        .frame(width: 48, height: 48)
                        .contentShape(Circle())
                }
                .buttonStyle(.plain)
                .glassCircle()
                .accessibilityLabel(CoreStrings.commonCancel)
                .accessibilityIdentifier("search-close")
            }
            .padding(.horizontal, 16)
            .padding(.top, 6)
            .padding(.bottom, 10)

            if text.isEmpty {
                Color.clear
                    .contentShape(Rectangle())
                    .onTapGesture { nav.searching = false }
            } else {
                results(matches(text))
            }
        }
        .background {
            if text.isEmpty {
                Color.black.opacity(0.18).ignoresSafeArea()
            } else {
                CalStyle.background.ignoresSafeArea()
            }
        }
        .onAppear { focused = true }
        .task { await load() }
    }

    private func matches(_ text: String) -> [(day: Day, events: [CalendarEvent])] {
        let found = events.filter { event in
            event.title.localizedCaseInsensitiveContains(text)
                || (event.location?.localizedCaseInsensitiveContains(text) ?? false)
                || (event.description?.localizedCaseInsensitiveContains(text) ?? false)
        }
        let grouped = Dictionary(grouping: found) { Day($0.start, calendar: calendar) }
        return grouped.keys.sorted().map { day in (day, grouped[day]?.sorted { $0.start < $1.start } ?? []) }
    }

    @ViewBuilder private func results(_ days: [(day: Day, events: [CalendarEvent])]) -> some View {
        if days.isEmpty {
            if loaded {
                Text(CalendarStrings.searchNoResults)
                    .font(.system(size: 22, weight: .bold))
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
            } else {
                ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        } else {
            let today = Day(Date(), calendar: calendar)
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 0) {
                    ForEach(Array(days.enumerated()), id: \.element.day) { index, entry in
                        VStack(alignment: .leading, spacing: 0) {
                            Text(AppleDates.listHeading(entry.day))
                                .font(.system(size: 16, weight: .semibold))
                                .foregroundStyle(entry.day == today ? CalStyle.red : CalStyle.label)
                                .padding(.leading, 16)
                                .frame(height: 22)
                                .padding(.bottom, 6.7)
                            ListSeparator()
                            ForEach(Array(entry.events.enumerated()), id: \.element.id) { row, event in
                                Button {
                                    nav.searching = false
                                    nav.open(event: event.id)
                                } label: {
                                    EventListRow(event: event, day: entry.day, tint: store.tint(event))
                                }
                                .buttonStyle(.plain)
                                if row < entry.events.count - 1 { ListSeparator() }
                            }
                        }
                        .padding(.top, index == 0 ? 8 : 27.5)
                    }
                }
                .padding(.bottom, 40)
            }
            .scrollDismissesKeyboard(.immediately)
        }
    }

    private func load() async {
        if store.calendars.data == nil { await store.refreshCalendars() }
        let today = Day(Date(), calendar: calendar)
        do {
            events = try await store.events(
                start: today.adding(days: -90, calendar).start(calendar),
                end: CalendarDates.endOf(today.adding(days: 365, calendar), calendar),
                calendarIDs: store.visibleCalendarIDs
            )
        } catch {
            events = []
        }
        loaded = true
    }
}
