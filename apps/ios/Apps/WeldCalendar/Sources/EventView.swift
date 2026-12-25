import SwiftUI
import WeldCore
import WeldUI

/// One event, as Calendar shows it: the title, place and time over a
/// small timeline of its hours, then its calendar, repeat, invitees, link
/// and notes. Edit on the right and delete at the bottom on calendars the
/// person may write to.
struct EventView: View {
    let env: AppEnvironment
    let store: CalendarStore
    let nav: CalendarNav
    let eventID: String

    @Environment(\.dismiss) private var dismiss
    @Environment(\.openURL) private var openURL
    @Environment(Toaster.self) private var toaster
    @Environment(EventCache.self) private var cache
    @State private var state = LoadState<CalendarEvent>()
    @State private var confirmDelete = false
    @State private var deleting = false

    private var calendar: Calendar { CalendarDates.calendar() }

    var body: some View {
        let event = state.data ?? cache.byID[eventID]
        let editable = event.map { CalendarAccess.canEdit($0, store.calendars.data ?? []) } ?? false
        Group {
            if let event {
                details(event, editable: editable)
            } else if state.error?.status == 404 {
                ContentUnavailableView {
                    Label(CalendarStrings.eventNotFound, systemImage: "calendar.badge.exclamationmark")
                } actions: {
                    Button(CoreStrings.commonTryAgain) { Task { await load() } }
                        .accessibilityIdentifier("retry")
                }
            } else if let error = state.error {
                LoadErrorView(error: error) { await load() }
            } else {
                ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .background(CalStyle.grouped.ignoresSafeArea())
        .backTitle(event?.title ?? CalendarStrings.eventDetailTitle)
        .toolbar {
            if let event, editable {
                ToolbarItem(placement: .topBarTrailing) {
                    Button(CalendarStrings.detailEdit) { nav.form = .edit(event.id) }
                        .accessibilityIdentifier("event-edit")
                }
            }
        }
        .task(id: "\(eventID)-\(store.changes)") { await load() }
        .realtimeRefresh(env, topics: calendarTopics) {
            if !deleting { await load() }
        }
    }

    private func load() async {
        state.loading = true
        state.error = nil
        do {
            state = LoadState(data: try await store.event(id: eventID))
        } catch {
            state = LoadState(data: state.data, error: APIError.from(error))
        }
    }

    private func delete(notify: Bool) {
        deleting = true
        Task {
            do {
                try await store.delete(id: eventID, notifyGuests: notify)
                dismiss()
            } catch {
                deleting = false
                toaster.show(CalendarText.failure(CalendarStrings.eventDeleteFailed, error))
            }
        }
    }

    private func details(_ event: CalendarEvent, editable: Bool) -> some View {
        let info = store.calendarInfo(event.calendarID)
        let tint = store.tint(event)
        let first = Day(event.start, calendar: calendar)
        let range = EventLists.dayRange(event, calendar)
        return ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(event.title)
                        .font(.system(size: 22, weight: .bold))
                        .fixedSize(horizontal: false, vertical: true)
                        .padding(.bottom, 2)
                    if let location = event.location {
                        Text(location)
                            .font(.system(size: 17))
                            .foregroundStyle(CalStyle.secondary)
                    }
                    VStack(alignment: .leading, spacing: 2) {
                        if range.first == range.last {
                            Text(AppleDates.longDate(first))
                            if event.allDay {
                                Text(CalendarStrings.dayViewAllDay)
                            } else if let end = event.end, end > event.start {
                                // "van 12:30 tot 13:30", as Calendar words it.
                                Text("\(CalendarStrings.detailFrom(date: AppleDates.time(event.start))) \(CalendarStrings.detailTo(date: AppleDates.time(end)))")
                            } else {
                                Text(AppleDates.time(event.start))
                            }
                        } else {
                            Text(CalendarStrings.detailFrom(date: fromText(event, event.start)))
                            Text(CalendarStrings.detailTo(date: fromText(event, event.end ?? event.start)))
                        }
                        if let repeats = CalendarText.repeats(event.recurrenceRule, calendar) {
                            Text(repeats)
                        }
                    }
                    .font(.system(size: 17))
                    .foregroundStyle(CalStyle.secondary)
                    .padding(.top, 14)
                }
                .padding(.horizontal, 20)
                .padding(.top, 8)
                .padding(.bottom, 20)

                if !event.allDay, range.first == range.last {
                    MiniTimeline(event: event, store: store)
                        .padding(.vertical, 6)
                        .background(CalStyle.cell, in: RoundedRectangle(cornerRadius: 26, style: .continuous))
                        .padding(.horizontal, 16)
                        .padding(.bottom, 20)
                }

                DetailCard {
                    DetailRow(title: CalendarStrings.detailCalendar) {
                        HStack(spacing: 6) {
                            Circle().fill(tint.bar).frame(width: 10, height: 10)
                            Text(info?.name ?? CalendarStrings.commonDash)
                        }
                    }
                }

                if !event.guests.isEmpty {
                    DetailCard(header: CalendarStrings.detailInvitees) {
                        ForEach(Array(event.guests.enumerated()), id: \.element.id) { index, guest in
                            if index > 0 { CardDivider(leading: 62) }
                            GuestRow(guest: guest)
                        }
                    }
                }

                if let link = event.meetingURL, let url = URL(string: link) {
                    DetailCard(header: CalendarStrings.detailUrl) {
                        Button { openURL(url) } label: {
                            Text(link)
                                .font(.system(size: 17))
                                .foregroundStyle(CalStyle.red)
                                .lineLimit(2)
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .padding(.horizontal, 20)
                                .padding(.vertical, 12)
                        }
                        .buttonStyle(.plain)
                    }
                }

                if let notes = event.description {
                    DetailCard(header: CalendarStrings.detailNotes) {
                        Text(notes)
                            .font(.system(size: 17))
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .padding(.horizontal, 20)
                            .padding(.vertical, 12)
                    }
                }
            }
            .padding(.bottom, editable ? 110 : 40)
        }
        .overlay(alignment: .bottom) {
            if editable {
                Button { confirmDelete = true } label: {
                    Text(CalendarStrings.detailDelete)
                        .font(.system(size: 17, weight: .regular))
                        .foregroundStyle(CalStyle.red)
                        .frame(maxWidth: .infinity)
                        .frame(height: 50)
                        .contentShape(Capsule())
                }
                .buttonStyle(.plain)
                .glassCapsule()
                .padding(.horizontal, 20)
                .padding(.bottom, 8)
                .disabled(deleting)
                .accessibilityIdentifier("event-delete")
                .confirmationDialog(CalendarStrings.detailDeleteConfirm, isPresented: $confirmDelete, titleVisibility: .visible) {
                    if !event.guests.isEmpty {
                        Button(CalendarStrings.eventDeleteAndNotify, role: .destructive) { delete(notify: true) }
                            .accessibilityIdentifier("event-delete-notify")
                        Button(CalendarStrings.eventDeleteQuietly, role: .destructive) { delete(notify: false) }
                            .accessibilityIdentifier("event-delete-confirm")
                    } else {
                        Button(CalendarStrings.detailDelete, role: .destructive) { delete(notify: false) }
                            .accessibilityIdentifier("event-delete-confirm")
                    }
                }
            }
        }
    }

    /// "10:30 dinsdag 15 dec 2026", or the date alone for an all-day event.
    private func fromText(_ event: CalendarEvent, _ date: Date) -> String {
        let day = AppleDates.longDate(Day(date, calendar: calendar))
        return event.allDay ? day : "\(AppleDates.time(date)) \(day)"
    }
}

/// A grouped card with an optional grey header, as the settings-style rows sit.
struct DetailCard<Content: View>: View {
    var header: String?
    @ViewBuilder var content: () -> Content

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            if let header {
                Text(header)
                    .font(.system(size: 17, weight: .semibold))
                    .foregroundStyle(CalStyle.secondary)
                    .padding(.leading, 20)
            }
            VStack(spacing: 0, content: content)
                .background(CalStyle.cell, in: RoundedRectangle(cornerRadius: 26, style: .continuous))
        }
        .padding(.horizontal, 16)
        .padding(.bottom, 20)
    }
}

struct DetailRow<Value: View>: View {
    let title: String
    @ViewBuilder var value: () -> Value

    var body: some View {
        HStack {
            Text(title).font(.system(size: 17))
            Spacer(minLength: 12)
            value()
                .font(.system(size: 17))
                .foregroundStyle(CalStyle.secondary)
        }
        .padding(.horizontal, 20)
        .frame(minHeight: 52)
    }
}

struct CardDivider: View {
    var leading: CGFloat = 20
    @Environment(\.displayScale) private var displayScale

    var body: some View {
        Rectangle()
            .fill(CalStyle.separator)
            .frame(height: 1 / displayScale)
            .padding(.leading, leading)
    }
}

/// An invitee: initials in a grey circle, the name and their answer.
struct GuestRow: View {
    let guest: Guest

    var body: some View {
        HStack(spacing: 12) {
            ZStack(alignment: .bottomTrailing) {
                Circle()
                    .fill(Color(dark: Tokens.Palette.input, light: .systemGray3))
                    .frame(width: 30, height: 30)
                    .overlay {
                        Text(initials)
                            .font(.system(size: 12, weight: .semibold))
                            .foregroundStyle(.white)
                    }
                answerMark
                    .offset(x: 3, y: 3)
            }
            VStack(alignment: .leading, spacing: 1) {
                Text(guest.label).font(.system(size: 17)).lineLimit(1)
                if guest.role == "organizer" {
                    Text(CalendarStrings.detailOrganizer).font(.system(size: 13)).foregroundStyle(CalStyle.secondary)
                } else if guest.name != nil {
                    Text(guest.email).font(.system(size: 13)).foregroundStyle(CalStyle.secondary).lineLimit(1)
                }
            }
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 20)
        .padding(.vertical, 8)
        .accessibilityElement(children: .combine)
        .accessibilityValue(CalendarText.response(guest.response))
    }

    private var initials: String {
        let parts = guest.label.split(separator: " ").prefix(2)
        return parts.compactMap(\.first).map(String.init).joined().uppercased()
    }

    @ViewBuilder private var answerMark: some View {
        switch guest.response {
        case .accepted:
            Image(systemName: "checkmark.circle.fill").symbolRenderingMode(.palette).foregroundStyle(.white, Color.green)
                .font(.system(size: 13)).background(Circle().fill(CalStyle.cell).padding(-1))
        case .declined:
            Image(systemName: "xmark.circle.fill").symbolRenderingMode(.palette).foregroundStyle(.white, CalStyle.red)
                .font(.system(size: 13)).background(Circle().fill(CalStyle.cell).padding(-1))
        case .tentative:
            Image(systemName: "questionmark.circle.fill").symbolRenderingMode(.palette).foregroundStyle(.white, Color.orange)
                .font(.system(size: 13)).background(Circle().fill(CalStyle.cell).padding(-1))
        case .pending:
            EmptyView()
        }
    }
}

/// The event's hours on a small timeline, the event solid in its colour and the others around it in their tint.
private struct MiniTimeline: View {
    let event: CalendarEvent
    let store: CalendarStore
    @Environment(EventCache.self) private var cache
    @Environment(\.displayScale) private var displayScale

    private static let hour: CGFloat = 44
    private static let top: CGFloat = 12

    var body: some View {
        let calendar = CalendarDates.calendar()
        let day = Day(event.start, calendar: calendar)
        let dayStart = day.start(calendar)
        let startMinutes = event.start.timeIntervalSince(dayStart) / 60
        let endMinutes = ((event.end ?? event.start.addingTimeInterval(3600)).timeIntervalSince(dayStart)) / 60
        let firstHour = max(0, Int(startMinutes / 60) - 1)
        let lastHour = min(24, Int((endMinutes / 60).rounded(.up)) + 1)
        let y: (Double) -> CGFloat = { minutes in Self.top + CGFloat((minutes - Double(firstHour * 60)) / 60) * Self.hour }
        var events = cache.events(on: day).filter { $0.id != event.id }
        events.append(event)
        let placed = DayLayout.place(events, on: day, y: y).filter { item in
            let start = item.event.start.timeIntervalSince(dayStart) / 60
            let end = (item.event.end ?? item.event.start.addingTimeInterval(3600)).timeIntervalSince(dayStart) / 60
            return end > Double(firstHour * 60) && start < Double(lastHour * 60)
        }
        let height = Self.top * 2 + CGFloat(lastHour - firstHour) * Self.hour
        return GeometryReader { geometry in
            let area = geometry.size.width - DayMetrics.gutter - 6.3 - 12
            ZStack(alignment: .topLeading) {
                ForEach(firstHour...lastHour, id: \.self) { hour in
                    let lineY = Self.top + CGFloat(hour - firstHour) * Self.hour
                    Rectangle()
                        .fill(CalStyle.listLine)
                        .frame(height: 1)
                        .padding(.leading, DayMetrics.gutter)
                        .padding(.trailing, 12)
                        .offset(y: lineY)
                    Text(label(hour, calendar))
                        .font(.system(size: 11))
                        .foregroundStyle(CalStyle.secondary)
                        .frame(width: DayMetrics.labelEdge, height: 16, alignment: .trailing)
                        .offset(y: lineY - 8)
                }
                ForEach(placed) { item in
                    let width = (area - DayMetrics.gap * CGFloat(item.columns - 1)) / CGFloat(item.columns)
                    let isThis = item.event.id == event.id
                    let tint = store.tint(item.event)
                    Group {
                        if isThis {
                            SolidBlock(event: item.event, color: tint.bar, height: item.height)
                        } else {
                            EventBlock(event: item.event, tint: tint, height: item.height)
                        }
                    }
                    .frame(width: max(width, 1), height: item.height)
                    .offset(x: DayMetrics.gutter + 6.3 + CGFloat(item.column) * (width + DayMetrics.gap), y: item.top)
                }
            }
        }
        .frame(height: height)
        .clipped()
    }

    private func label(_ hour: Int, _ calendar: Calendar) -> String {
        let midnight = calendar.startOfDay(for: Date())
        return AppleDates.time(calendar.date(byAdding: .hour, value: hour % 24, to: midnight) ?? midnight)
    }
}

/// The event itself on the detail's timeline: solid, white text.
private struct SolidBlock: View {
    let event: CalendarEvent
    let color: Color
    let height: CGFloat

    var body: some View {
        FittingStack {
            Text(event.title)
                .font(.system(size: 13, weight: .semibold))
            Text(AppleDates.timeRange(event.start, event.end))
                .font(.system(size: 11))
                .padding(.top, 1.5)
        }
        .foregroundStyle(.white)
        .padding(.horizontal, 7)
        .padding(.top, 2.3)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .background(RoundedRectangle(cornerRadius: 4.5, style: .continuous).fill(color))
    }
}

extension View {
    /// Liquid Glass in a capsule on iOS 26, a material before it.
    @ViewBuilder func glassCapsule() -> some View {
        if #available(iOS 26.0, *) {
            glassEffect(.regular.interactive(), in: Capsule())
        } else {
            background(.regularMaterial, in: Capsule())
        }
    }

    /// Liquid Glass in a circle on iOS 26, a material before it.
    @ViewBuilder func glassCircle() -> some View {
        if #available(iOS 26.0, *) {
            glassEffect(.regular.interactive(), in: Circle())
        } else {
            background(.regularMaterial, in: Circle())
        }
    }
}
