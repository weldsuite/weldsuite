import SwiftUI
import WeldCore
import WeldUI

/// The hub topic that changes the meeting lists and pages.
let meetingTopics = ["meeting"]

/// What's still to come or running, by day; live meetings get a Join button.
/// Whose as glass chips under the header, when and what kind in its filter menu.
struct UpcomingView: View {
    let account: MeetAccount
    let onJoin: (String) -> Void
    @State private var paged: Paged<Meeting>
    @State private var filter = MeetingFilter()

    @Environment(MeetNavigator.self) private var nav
    @Environment(MeetingRoom.self) private var room

    init(account: MeetAccount, store: MeetStore, onJoin: @escaping (String) -> Void) {
        self.account = account
        self.onJoin = onJoin
        _paged = State(initialValue: Paged<Meeting> { _, cursor in
            let page = try await store.meetings(view: "upcoming", cursor: cursor)
            return Page(items: page.meetings, hasMore: page.hasMore, cursor: page.cursor)
        })
    }

    var body: some View {
        PagedList(paged: paged, identifier: "upcoming-list") {
            EmptyStateView(systemImage: "calendar", title: MeetStrings.upcomingEmpty, description: MeetStrings.upcomingEmptyDescription) {
                Button(MeetStrings.newMeetingStartNow) { nav.startNow() }
                    .buttonStyle(.borderedProminent)
                    .accessibilityIdentifier("upcoming-empty-new")
            }
        } content: { meetings in
            let now = Date()
            let shown = MeetLogic.filter(meetings, by: filter, userID: account.person.id, now: now)
            if shown.isEmpty {
                FilteredEmptyView { filter = MeetingFilter() }
            } else {
                let sections = MeetLogic.groupUpcoming(shown, now: now)
                ForEach(sections) { section in
                    GroupHeaderRow(label: groupTitle(section.group), count: section.meetings.count)
                    ForEach(section.meetings) { meeting in
                        MeetingListRow(meeting: meeting, supporting: upcomingLine(meeting)) {
                            // Already in it (minimized): back to the room, not join.
                            if room.inMeeting, room.meetingID == meeting.id {
                                JoinPill(returning: true) { onJoin(meeting.id) }
                                    .accessibilityIdentifier("row-return")
                            } else if meeting.status == .live {
                                JoinPill { onJoin(meeting.id) }
                                    .accessibilityIdentifier("row-join")
                            }
                        }
                        .meetListRow(
                            first: meeting.id == section.meetings.first?.id,
                            bandBelow: meeting.id == section.meetings.last?.id && section.id != sections.last?.id
                        )
                        .onAppear { if meeting.id == shown.last?.id { paged.reachedEnd() } }
                    }
                }
            }
            PagedFill(paged: paged, shown: shown.count)
        }
        .environment(\.defaultMinListRowHeight, 0)
        .filterBar {
            OwnerChips(owner: $filter.owner, allIcon: "lucide-calendar", identifier: "upcoming")
        }
        .meetHeader(account) {
            HeaderFilterMenu(active: filter.menuActive, identifier: "upcoming-filter") {
                FilterPicker(options: MeetingWhen.allCases, selection: $filter.when, label: whenLabel)
            }
        }
        .task { await paged.refresh() }
        // A meeting started, ended or changed elsewhere.
        .realtimeRefresh(account.env, topics: meetingTopics) { await paged.refresh() }
        // Started, left or ended here: its status may have changed.
        .onChange(of: room.changes) { _, _ in Task { await paged.refresh() } }
    }

    private func groupTitle(_ group: UpcomingGroup) -> String {
        switch group {
        case .live: MeetStrings.upcomingLiveNow
        case .today: MeetStrings.upcomingToday
        case .tomorrow: MeetStrings.upcomingTomorrow
        case .later: MeetStrings.upcomingLater
        case .noDate: MeetStrings.upcomingNoDate
        }
    }

    /// The time on today's and tomorrow's rows, the date too on later ones.
    private func upcomingLine(_ meeting: Meeting) -> String {
        guard let start = meeting.start else { return meeting.organizerName ?? MeetStrings.upcomingNoDate }
        let calendar = Calendar.current
        let today = calendar.startOfDay(for: Date())
        let dayAfterTomorrow = calendar.date(byAdding: .day, value: 2, to: today) ?? today
        let time = start >= dayAfterTomorrow ? dateAndTime(start, meeting.end) : timeRange(start, meeting.end)
        return [time, meeting.organizerName].compactMap { $0 }.joined(separator: " · ")
    }
}

/// Meetings that are over, newest first, with how long they ran and who came.
/// Whose as glass chips under the header, recorded and what kind in its filter menu.
struct HistoryView: View {
    let account: MeetAccount
    @State private var paged: Paged<Meeting>
    @State private var filter = MeetingFilter()
    @Environment(MeetingRoom.self) private var room

    init(account: MeetAccount, store: MeetStore) {
        self.account = account
        _paged = State(initialValue: Paged<Meeting> { query, cursor in
            let page = try await store.meetings(view: "history", cursor: cursor, search: query)
            return Page(items: page.meetings, hasMore: page.hasMore, cursor: page.cursor)
        })
    }

    var body: some View {
        PagedList(paged: paged, identifier: "history-list") {
            EmptyStateView(systemImage: "clock.arrow.circlepath", title: MeetStrings.historyEmpty, description: MeetStrings.historyEmptyDescription)
        } content: { meetings in
            let shown = MeetLogic.filter(meetings, by: filter, userID: account.person.id, now: Date())
            if shown.isEmpty {
                FilteredEmptyView { filter = MeetingFilter() }
            } else {
                ForEach(shown) { meeting in
                    MeetingListRow(meeting: meeting, supporting: historyLine(meeting)) {
                        if meeting.status == .cancelled || meeting.status == .failed {
                            MeetingStatusBadge(status: meeting.status)
                        }
                    }
                    .meetListRow(first: meeting.id == shown.first?.id)
                    .onAppear { if meeting.id == shown.last?.id { paged.reachedEnd() } }
                }
            }
            PagedFill(paged: paged, shown: shown.count)
        }
        .environment(\.defaultMinListRowHeight, 0)
        .filterBar {
            OwnerChips(owner: $filter.owner, allIcon: "lucide-history", identifier: "history")
        }
        .meetHeader(account) {
            HeaderFilterMenu(active: filter.menuActive, identifier: "history-filter") {
                FilterPicker(options: MeetingRecorded.allCases, selection: $filter.recorded, label: recordedLabel)
            }
        }
        .task { await paged.refresh() }
        .realtimeRefresh(account.env, topics: meetingTopics) { await paged.refresh() }
        // A meeting ended here lands in the history.
        .onChange(of: room.changes) { _, _ in Task { await paged.refresh() } }
    }
}

// MARK: - Parts

/// Everyone's, mine, or the ones I'm invited to: the glass chips under the header.
private struct OwnerChips: View {
    @Binding var owner: MeetingOwner
    let allIcon: String
    let identifier: String

    var body: some View {
        QuickFilterRow {
            QuickFilter(title: MeetStrings.filterAll, icon: allIcon, selected: owner == .all) { owner = .all }
                .accessibilityIdentifier("\(identifier)-filter-all")
            QuickFilter(title: MeetStrings.filterMine, icon: "lucide-user", selected: owner == .mine) { owner = .mine }
                .accessibilityIdentifier("\(identifier)-filter-mine")
            QuickFilter(title: MeetStrings.filterInvited, icon: "lucide-user-check", selected: owner == .invited) { owner = .invited }
                .accessibilityIdentifier("\(identifier)-filter-invited")
        }
        .sensoryFeedback(.selection, trigger: owner)
    }
}

/// Loaded meetings, none of which the filters keep.
struct FilteredEmptyView: View {
    var title = MeetStrings.filterNoResults
    let clear: () -> Void

    var body: some View {
        EmptyStateView(systemImage: "line.3.horizontal.decrease", title: title, description: nil) {
            Button(MeetStrings.filterClear, action: clear)
                .buttonStyle(.bordered)
                .accessibilityIdentifier("filter-clear")
        }
        .listRowSeparator(.hidden)
    }
}

func whenLabel(_ when: MeetingWhen) -> String {
    switch when {
    case .anyTime: MeetStrings.filterAnyTime
    case .today: MeetStrings.upcomingToday
    case .thisWeek: MeetStrings.filterThisWeek
    }
}

func recordedLabel(_ recorded: MeetingRecorded) -> String {
    switch recorded {
    case .any: MeetStrings.filterAnyRecording
    case .recorded: MeetStrings.filterRecorded
    case .notRecorded: MeetStrings.filterNotRecorded
    }
}
