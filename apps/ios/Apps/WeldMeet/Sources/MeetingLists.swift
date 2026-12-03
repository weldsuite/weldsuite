import SwiftUI
import WeldCore
import WeldUI

/// The hub topic that changes the meeting lists and pages.
let meetingTopics = ["meeting"]

/// What's still to come or running, by day; live meetings get a Join button.
struct UpcomingView: View {
    let env: AppEnvironment
    let onJoin: (String) -> Void
    let onNew: () -> Void
    let onJoinWithCode: () -> Void
    @State private var paged: Paged<Meeting>

    init(env: AppEnvironment, store: MeetStore, onJoin: @escaping (String) -> Void, onNew: @escaping () -> Void, onJoinWithCode: @escaping () -> Void) {
        self.env = env
        self.onJoin = onJoin
        self.onNew = onNew
        self.onJoinWithCode = onJoinWithCode
        _paged = State(initialValue: Paged<Meeting> { _, cursor in
            let page = try await store.meetings(view: "upcoming", cursor: cursor)
            return Page(items: page.meetings, hasMore: page.hasMore, cursor: page.cursor)
        })
    }

    var body: some View {
        PagedList(paged: paged, identifier: "upcoming-list") {
            EmptyStateView(systemImage: "calendar", title: MeetStrings.upcomingEmpty, description: MeetStrings.upcomingEmptyDescription) {
                Button(MeetStrings.upcomingNewMeeting, action: onNew)
                    .buttonStyle(.borderedProminent)
                    .accessibilityIdentifier("upcoming-empty-new")
            }
        } content: { meetings in
            ForEach(MeetLogic.groupUpcoming(meetings, now: Date())) { section in
                Section(groupTitle(section.group)) {
                    ForEach(section.meetings) { meeting in
                        NavigationLink(value: MeetPath.meeting(meeting.id)) {
                            MeetingRow(meeting: meeting, supporting: upcomingLine(meeting)) {
                                if meeting.status == .live {
                                    Button(MeetStrings.meetingJoin) { onJoin(meeting.id) }
                                        .buttonStyle(.bordered)
                                        .controlSize(.small)
                                        .accessibilityIdentifier("row-join")
                                }
                            }
                        }
                        .onAppear { paged.reached(meeting) }
                    }
                }
            }
        }
        .navigationTitle(MeetStrings.upcomingTitle)
        .toolbar {
            ToolbarItem(placement: .topBarLeading) {
                Button(action: onJoinWithCode) {
                    Image(systemName: "keyboard")
                }
                .accessibilityLabel(MeetStrings.upcomingJoinWithCode)
                .accessibilityIdentifier("upcoming-join-code")
            }
            ToolbarItem(placement: .topBarTrailing) {
                Button(action: onNew) {
                    Image(systemName: "plus")
                }
                .accessibilityLabel(MeetStrings.upcomingNewMeeting)
                .accessibilityIdentifier("upcoming-new")
            }
        }
        .task { await paged.refresh() }
        // A meeting started, ended or changed elsewhere.
        .realtimeRefresh(env, topics: meetingTopics) { await paged.refresh() }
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
struct HistoryView: View {
    let env: AppEnvironment
    @State private var paged: Paged<Meeting>
    @State private var search = ""

    init(env: AppEnvironment, store: MeetStore) {
        self.env = env
        _paged = State(initialValue: Paged<Meeting> { query, cursor in
            let page = try await store.meetings(view: "history", cursor: cursor, search: query)
            return Page(items: page.meetings, hasMore: page.hasMore, cursor: page.cursor)
        })
    }

    var body: some View {
        VStack(spacing: 0) {
            SearchField(
                text: $search,
                placeholder: MeetStrings.historySearchPlaceholder,
                clearLabel: MeetStrings.historySearchClear,
                identifier: "history-search"
            )
            PagedList(paged: paged, identifier: "history-list") {
                if search.trimmingCharacters(in: .whitespaces).isEmpty {
                    EmptyStateView(systemImage: "clock.arrow.circlepath", title: MeetStrings.historyEmpty, description: MeetStrings.historyEmptyDescription)
                } else {
                    EmptyStateView(systemImage: "magnifyingglass", title: MeetStrings.historyNoResults)
                }
            } content: { meetings in
                ForEach(meetings) { meeting in
                    NavigationLink(value: MeetPath.meeting(meeting.id)) {
                        MeetingRow(meeting: meeting, supporting: historyLine(meeting)) {
                            if meeting.status == .cancelled || meeting.status == .failed {
                                MeetingStatusBadge(status: meeting.status)
                            }
                        }
                    }
                    .onAppear { paged.reached(meeting) }
                }
            }
        }
        .navigationTitle(MeetStrings.historyTitle)
        .task(id: search) {
            if !search.isEmpty { try? await Task.sleep(for: MeetLogic.searchDebounce) }
            guard !Task.isCancelled else { return }
            paged.query = search
            await paged.refresh()
        }
        .realtimeRefresh(env, topics: meetingTopics) { await paged.refresh() }
    }
}
