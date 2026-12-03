import Observation
import SwiftUI
import WeldCore
import WeldUI

/// My time: the signed-in person's entries for one Monday-to-Sunday week. `TimeViewModel` in TimeScreen.kt.
@MainActor
@Observable
final class TimeModel {
    let currentWeek: Day
    private(set) var week: Day
    let entries = Loader<[TimeEntry]>()

    init(store: FlowStore) {
        let start = FlowLogic.weekStart(Day(Date()))
        currentWeek = start
        week = start
        entries.fetch = { [weak self, store] in
            guard let self else { return [] }
            let range = FlowLogic.week(of: self.week)
            return try await store.timeEntries(from: range.start, to: range.end)
        }
    }

    var isCurrentWeek: Bool { week == currentWeek }

    /// Moves a week back or forward; never past the current week.
    func shift(weeks: Int) {
        let next = week.adding(days: 7 * weeks)
        guard next <= currentWeek else { return }
        week = next
        // The old week's entries go, as on Android (TimeScreen.kt).
        entries.reset()
        Task { await entries.load() }
    }
}

struct TimeView: View {
    let env: AppEnvironment
    let store: FlowStore
    let open: (FlowRoute) -> Void
    @State private var model: TimeModel

    init(env: AppEnvironment, store: FlowStore, open: @escaping (FlowRoute) -> Void) {
        self.env = env
        self.store = store
        self.open = open
        _model = State(initialValue: TimeModel(store: store))
    }

    var body: some View {
        let state = model.entries.state
        let days = FlowLogic.groupByDay(state.data ?? [])
        VStack(spacing: 0) {
            weekBar(total: days.reduce(0) { $0 + $1.minutes })
            List {
                if state.data == nil, state.error == nil {
                    FlowLoadingView(identifier: "time-loading").listRowSeparator(.hidden)
                } else if state.data == nil {
                    FlowLoadError(title: FlowStrings.timeLoadError, error: state.error) { await model.entries.load() }
                        .listRowSeparator(.hidden)
                } else if days.isEmpty {
                    FlowEmptyState(systemImage: "clock", title: FlowStrings.timeEmpty, description: FlowStrings.timeEmptyDescription)
                        .listRowSeparator(.hidden)
                        .accessibilityIdentifier("time-empty")
                } else {
                    ForEach(days) { day in
                        Section {
                            ForEach(day.entries) { entry in entryRow(entry) }
                        } header: {
                            HStack {
                                Text(day.date.date().formatted(.dateTime.weekday(.wide).day().month(.abbreviated)))
                                Spacer()
                                Text(minutesText(day.minutes))
                            }
                            .font(.inter(.subheadline, weight: .medium))
                            .foregroundStyle(Tokens.Palette.mutedForeground)
                            .accessibilityElement(children: .combine)
                            .accessibilityIdentifier("time-day")
                        }
                    }
                }
            }
            .listStyle(.plain)
            .refreshable { await model.entries.load() }
            .accessibilityIdentifier("time-list")
        }
        .navigationTitle(FlowStrings.timeMyTime)
        .navigationBarTitleDisplayMode(.inline)
        .task { await model.entries.load() }
        .onChange(of: store.changes) { _, _ in Task { await model.entries.load() } }
        .realtimeRefresh(env, topics: ["project_time_entry", "project_timesheet"]) { await model.entries.load() }
    }

    private func weekBar(total: Double) -> some View {
        HStack {
            Button { model.shift(weeks: -1) } label: {
                Image(systemName: "chevron.left").frame(width: 44, height: 44)
            }
            .accessibilityLabel(FlowStrings.timePreviousWeek)
            .accessibilityIdentifier("week-previous")
            VStack(spacing: 2) {
                Text(model.isCurrentWeek ? FlowStrings.timeThisWeek : FlowStrings.timeWeekOf(date: shortDate(model.week)))
                    .font(.inter(.headline, weight: .semibold))
                    .accessibilityIdentifier("week-title")
                Text(FlowStrings.commonJoined(first: FlowStrings.timeWeekTotal, second: minutesText(total)))
                    .font(.inter(.caption))
                    .foregroundStyle(Tokens.Palette.mutedForeground)
                    .accessibilityIdentifier("week-total")
            }
            .frame(maxWidth: .infinity)
            Button { model.shift(weeks: 1) } label: {
                Image(systemName: "chevron.right").frame(width: 44, height: 44)
            }
            .disabled(model.isCurrentWeek)
            .accessibilityLabel(FlowStrings.timeNextWeek)
            .accessibilityIdentifier("week-next")
        }
        .padding(.horizontal, Tokens.Spacing.s)
        .padding(.vertical, Tokens.Spacing.xs)
    }

    @ViewBuilder
    private func entryRow(_ entry: TimeEntry) -> some View {
        let row = RecordRow(
            title: entry.taskTitle ?? entry.description ?? FlowStrings.timeNoTask,
            subtitle: entry.taskTitle != nil ? entry.description : nil,
            meta: minutesText(entry.minutes)
        ) {
            IconTile(systemImage: "clock", tint: FlowColors.blue)
        }
        if let projectID = entry.projectID, let taskID = entry.taskID {
            Button { open(.task(projectID: projectID, taskID: taskID)) } label: { row }
                .buttonStyle(.plain)
                .listRowInsets(flowRowInsets)
                .accessibilityIdentifier("time-entry-row")
        } else {
            row
                .listRowInsets(flowRowInsets)
                .accessibilityIdentifier("time-entry-row")
        }
    }
}
