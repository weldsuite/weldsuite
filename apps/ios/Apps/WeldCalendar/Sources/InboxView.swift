import SwiftUI
import WeldCore
import WeldUI

/// Calendar's inbox: the events the person is invited to, the unanswered
/// ones under New and the rest under Replied. Answering happens on the
/// web for now; a row opens the event.
struct InboxView: View {
    let store: CalendarStore
    let nav: CalendarNav
    let me: Person

    @Environment(\.dismiss) private var dismiss
    @State private var tab = 0
    @State private var state = LoadState<[CalendarEvent]>()

    private var calendar: Calendar { CalendarDates.calendar() }

    var body: some View {
        NavigationStack {
            content
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) {
                        CloseButton { dismiss() }
                    }
                    ToolbarItem(placement: .principal) {
                        Picker(selection: $tab) {
                            Text(CalendarStrings.inboxNew).tag(0)
                            Text(CalendarStrings.inboxReplied).tag(1)
                        } label: {
                            EmptyView()
                        }
                        .pickerStyle(.segmented)
                        .frame(width: 220)
                    }
                }
        }
        .task(id: store.loadKey) { await load() }
    }

    @ViewBuilder private var content: some View {
        if state.isFirstLoad {
            ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
        } else if let error = state.error, state.data == nil {
            LoadErrorView(error: error) { await load() }
        } else {
            let invitations = (state.data ?? []).filter { event in
                let answered = guest(of: event)?.response != .pending
                return tab == 0 ? !answered : answered
            }
            if invitations.isEmpty {
                Text(CalendarStrings.inboxEmpty)
                    .font(.system(size: 22, weight: .bold))
                    .foregroundStyle(CalStyle.label)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
            } else {
                List(invitations) { event in
                    Button {
                        dismiss()
                        nav.open(event: event.id)
                    } label: {
                        InvitationRow(event: event, tint: store.tint(event), organizer: organizer(of: event), answer: guest(of: event)?.response)
                    }
                    .buttonStyle(.plain)
                }
                .listStyle(.insetGrouped)
            }
        }
    }

    /// The person's own entry on the event's guest list.
    private func guest(of event: CalendarEvent) -> Guest? {
        guard let email = me.email?.lowercased() else { return nil }
        return event.guests.first { $0.email.lowercased() == email }
    }

    private func organizer(of event: CalendarEvent) -> String? {
        event.guests.first { $0.role == "organizer" }?.label
    }

    /// The coming year's events with the person on the guest list.
    private func load() async {
        guard me.email != nil else {
            state = LoadState(data: [])
            return
        }
        if store.calendars.data == nil { await store.refreshCalendars() }
        state.loading = true
        let today = Day(Date(), calendar: calendar)
        do {
            let events = try await store.events(
                start: today.adding(days: -1, calendar).start(calendar),
                end: CalendarDates.endOf(today.adding(days: 365, calendar), calendar),
                calendarIDs: nil
            )
            state = LoadState(data: events.filter { guest(of: $0) != nil })
        } catch {
            state = LoadState(data: state.data, error: APIError.from(error))
        }
    }
}

private struct InvitationRow: View {
    let event: CalendarEvent
    let tint: EventTint
    let organizer: String?
    let answer: GuestResponse?

    var body: some View {
        let calendar = CalendarDates.calendar()
        HStack(alignment: .top, spacing: 10) {
            Capsule().fill(tint.bar).frame(width: 3.2).padding(.vertical, 2)
            VStack(alignment: .leading, spacing: 3) {
                Text(event.title).font(.system(size: 17, weight: .semibold))
                if let organizer {
                    Text(CalendarStrings.inboxFrom(name: organizer)).font(.system(size: 15)).foregroundStyle(CalStyle.secondary)
                }
                Text(AppleDates.longDate(Day(event.start, calendar: calendar)))
                    .font(.system(size: 15))
                    .foregroundStyle(CalStyle.secondary)
                Text(event.allDay ? CalendarStrings.dayViewAllDay : AppleDates.timeRange(event.start, event.end))
                    .font(.system(size: 15))
                    .foregroundStyle(CalStyle.secondary)
                if let answer, answer != .pending {
                    Text(CalendarText.response(answer))
                        .font(.system(size: 15, weight: .medium))
                        .foregroundStyle(answer == .declined ? CalStyle.red : answer == .accepted ? Color.green : Color.orange)
                        .padding(.top, 2)
                }
            }
            Spacer(minLength: 0)
        }
        .padding(.vertical, 4)
        .contentShape(Rectangle())
    }
}
