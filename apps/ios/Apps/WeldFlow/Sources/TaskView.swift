import Observation
import SwiftUI
import WeldCore
import WeldUI

/// A task's screen: the task, its project's members (for names), its
/// subtasks and the signed-in person's time on it. `TaskViewModel` in TaskScreen.kt.
@MainActor
@Observable
final class TaskModel {
    let task = Loader<TaskItem>()
    let members = Loader<[ProjectMember]>()
    let subtasks = Loader<[TaskItem]>()
    /// The project, for its delivery setting: whether tasks have a type, an epic and points.
    let project = Loader<Project>()
    /// The title of the epic or feature that holds the task.
    private(set) var epicTitle: String?
    /// The signed-in person's entries on this task, for "You logged …".
    let entries = Loader<[TimeEntry]>()
    private(set) var busy = false

    @ObservationIgnored let store: FlowStore
    @ObservationIgnored let projectID: String
    @ObservationIgnored let taskID: String

    init(store: FlowStore, projectID: String, taskID: String) {
        self.store = store
        self.projectID = projectID
        self.taskID = taskID
        task.fetch = { [store] in try await store.task(taskID) }
        members.fetch = { [store] in try await store.members(projectID) }
        project.fetch = { [store] in try await store.project(projectID) }
        subtasks.fetch = { [store] in try await store.subtasks(taskID) }
        entries.fetch = { [store] in try await store.timeEntries(taskID: taskID) }
    }

    func appeared() async {
        reload()
        Task { await members.load() }
        Task { await project.load() }
        _ = try? await store.refreshTimer()
    }

    func loadEpic(_ id: String?) async {
        epicTitle = nil
        guard let id, let title = try? await store.task(id).title, !Task.isCancelled else { return }
        epicTitle = title
    }

    func reload() {
        Task { await task.load() }
        Task { await subtasks.load() }
        Task { await entries.load() }
    }

    func refresh() async {
        Task { await subtasks.load() }
        Task { await entries.load() }
        Task { _ = try? await store.refreshTimer(force: true) }
        await task.load()
    }

    private func perform(onError: @escaping @MainActor (FlowFailure) -> Void, _ work: @escaping @MainActor () async throws -> Void) {
        guard !busy else { return }
        busy = true
        Task {
            do {
                try await work()
            } catch {
                onError(FlowFailure.from(error))
            }
            busy = false
        }
    }

    func setStatus(_ status: String, onError: @escaping (FlowFailure) -> Void) {
        perform(onError: onError) { [store, taskID] in try await store.setStatus(taskID, status: status) }
    }

    func start(onError: @escaping (FlowFailure) -> Void) {
        perform(onError: onError) { [store, projectID, taskID] in try await store.startTimer(projectID: projectID, taskID: taskID) }
    }

    func stop(onStopped: @escaping (Double) -> Void, onError: @escaping (FlowFailure) -> Void) {
        perform(onError: onError) { [store] in onStopped(try await store.stopTimer()) }
    }

    /// Stops the timer running on another task (it is saved), then starts one here.
    func switchHere(onStopped: @escaping (Double) -> Void, onError: @escaping (FlowFailure) -> Void) {
        perform(onError: onError) { [store, projectID, taskID] in
            onStopped(try await store.stopTimer())
            try await store.startTimer(projectID: projectID, taskID: taskID)
        }
    }

    func discard(onError: @escaping (FlowFailure) -> Void) {
        perform(onError: onError) { [store] in try await store.discardTimer() }
    }

    func logTime(day: Day, minutes: Int, note: String, onDone: @escaping () -> Void, onError: @escaping (FlowFailure) -> Void) {
        perform(onError: onError) { [store, projectID, taskID] in
            try await store.logTime(projectID: projectID, taskID: taskID, day: day, minutes: minutes, note: note)
            onDone()
        }
    }
}

/// A task: its status and priority, description, details, time, subtasks and tags.
struct TaskView: View {
    let env: AppEnvironment
    let store: FlowStore
    let open: (FlowRoute) -> Void
    @State private var model: TaskModel
    @State private var statusSheet = false
    @Environment(Toaster.self) private var toaster

    init(env: AppEnvironment, store: FlowStore, projectID: String, taskID: String, open: @escaping (FlowRoute) -> Void) {
        self.env = env
        self.store = store
        self.open = open
        _model = State(initialValue: TaskModel(store: store, projectID: projectID, taskID: taskID))
    }

    var body: some View {
        let state = model.task.state
        Group {
            if let task = state.data {
                detail(task)
            } else if state.error == nil {
                FlowLoadingView(identifier: "task-loading")
            } else {
                FlowLoadError(title: FlowStrings.taskNotFound, error: state.error) { model.reload() }
            }
        }
        .navigationTitle(state.data?.title ?? FlowStrings.appName)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            if let task = state.data {
                ToolbarItem(placement: .primaryAction) {
                    Button { open(.editTask(projectID: model.projectID, taskID: task.id)) } label: {
                        Image(systemName: "pencil")
                    }
                    .accessibilityLabel(FlowStrings.taskEdit)
                    .accessibilityIdentifier("edit-task")
                }
            }
        }
        .task { await model.appeared() }
        .task(id: state.data?.epicID) { await model.loadEpic(state.data?.epicID) }
        .onChange(of: store.changes) { _, _ in model.reload() }
        .realtimeRefresh(env, topics: flowTopics) { model.reload() }
        .onAppear { OpenTask.id = model.taskID }
        .onDisappear { if OpenTask.id == model.taskID { OpenTask.id = nil } }
        .sheet(isPresented: $statusSheet) {
            if let task = state.data { statusPicker(task) }
        }
    }

    private func detail(_ task: TaskItem) -> some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                HStack(spacing: Tokens.Spacing.m) {
                    if let number = FlowLogic.taskNumber(task.number) {
                        Text(number)
                            .font(.inter(.subheadline))
                            .foregroundStyle(Tokens.Palette.mutedForeground)
                    }
                    Button { statusSheet = true } label: { TaskStatusBadge(status: task.status) }
                        .buttonStyle(.plain)
                        .accessibilityLabel(FlowStrings.taskChangeStatus)
                        .accessibilityValue(taskStatusName(task.status))
                        .accessibilityIdentifier("task-status")
                    PriorityIndicator(priority: task.priority)
                }
                .padding(.horizontal, Tokens.Spacing.l)
                .padding(.vertical, Tokens.Spacing.s)

                if let description = task.description {
                    SectionCard(title: FlowStrings.taskDescription) {
                        Text(description)
                            .font(.inter(.body))
                            .accessibilityIdentifier("task-description")
                    }
                }
                details(task)
                TaskTimeCard(model: model, store: store, task: task)
                if task.subtaskCount > 0 { subtasks }
                if !task.tags.isEmpty {
                    SectionCard(title: FlowStrings.taskTags) {
                        WrapLayout {
                            ForEach(task.tags, id: \.self) { tag in
                                Text(tag)
                                    .font(.inter(.caption, weight: .medium))
                                    .padding(.horizontal, 10)
                                    .padding(.vertical, 4)
                                    .background(Tokens.Palette.muted, in: Capsule())
                            }
                        }
                    }
                }
            }
            .padding(.bottom, Tokens.Spacing.xl)
        }
        .refreshable { await model.refresh() }
        .accessibilityIdentifier("task-detail")
    }

    private func details(_ task: TaskItem) -> some View {
        SectionCard(title: FlowStrings.taskDetails) {
            if let delivery = model.project.state.data?.delivery, delivery.usesItemTypes { agileDetails(task, delivery) }
            if let assignees = FlowLogic.assigneeDisplay(task, members: model.members.state.data ?? []) {
                DetailRow(label: FlowStrings.taskAssignee, value: assignees)
                    .accessibilityElement(children: .combine)
                    .accessibilityIdentifier("task-assignee")
            }
            if let due = FlowLogic.day(task.dueDate) {
                DetailRow(label: FlowStrings.taskDueDate, value: longDate(due))
                    .accessibilityElement(children: .combine)
                    .accessibilityIdentifier("task-due")
            }
            DetailRow(label: FlowStrings.taskPriority, value: priorityName(task.priority))
            if let hours = task.estimatedHours {
                let shown = Double(hours).map(FlowLogic.trimNumber) ?? hours
                DetailRow(label: FlowStrings.taskEstimate, value: FlowStrings.taskEstimateHours(hours: shown))
            }
        }
    }

    /// What an item has in a project with item types: its type, its epic (a tap opens it) and its story points.
    @ViewBuilder
    private func agileDetails(_ task: TaskItem, _ delivery: Delivery) -> some View {
        let type = FlowLogic.itemType(task, delivery: delivery)
        HStack(spacing: Tokens.Spacing.s) {
            Text(FlowStrings.taskType)
                .font(.inter(.subheadline))
                .foregroundStyle(Tokens.Palette.mutedForeground)
            Spacer(minLength: Tokens.Spacing.m)
            ItemTypeBadge(type: type, delivery: delivery).accessibilityHidden(true)
            Text(itemTypeName(type, delivery: delivery)).font(.inter(.subheadline, weight: .medium))
        }
        .padding(.vertical, 6)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("task-type")
        if let epicID = task.epicID, let title = model.epicTitle {
            Button { open(.task(projectID: model.projectID, taskID: epicID)) } label: {
                DetailRow(label: FlowStrings.taskEpic, value: title).contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("task-epic")
        }
        if let points = task.storyPoints {
            DetailRow(label: FlowStrings.taskPoints, value: String(points))
                .accessibilityElement(children: .combine)
                .accessibilityIdentifier("task-points")
        }
    }

    private var subtasks: some View {
        let state = model.subtasks.state
        return SectionCard(title: FlowStrings.taskSubtasks, padded: false) {
            if let list = state.data {
                ForEach(Array(list.enumerated()), id: \.element.id) { index, child in
                    Button { open(.task(projectID: model.projectID, taskID: child.id)) } label: {
                        TaskRow(task: child, showProject: false, delivery: model.project.state.data?.delivery)
                            .padding(.horizontal, Tokens.Spacing.l)
                            .padding(.vertical, Tokens.Spacing.m)
                    }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("subtask-row")
                    if index < list.count - 1 { Divider().padding(.leading, 64) }
                }
            } else if state.error == nil {
                ProgressView()
                    .frame(maxWidth: .infinity)
                    .padding(Tokens.Spacing.l)
            } else {
                Button("\(FlowStrings.commonSomethingWentWrong) \(FlowStrings.commonTryAgain)") { Task { await model.subtasks.load() } }
                    .font(.inter(.subheadline))
                    .foregroundStyle(Tokens.Palette.mutedForeground)
                    .frame(maxWidth: .infinity)
                    .padding(Tokens.Spacing.l)
                    .accessibilityIdentifier("subtasks-retry")
            }
        }
    }

    private func statusPicker(_ task: TaskItem) -> some View {
        NavigationStack {
            List(FlowLogic.taskStatuses, id: \.self) { status in
                SheetOption(selected: status == task.status, identifier: "status-option-\(status)") {
                    statusSheet = false
                    if status != task.status {
                        model.setStatus(status) { failure in toaster.show(failure.text(fallback: FlowStrings.taskUpdateFailed)) }
                    }
                } label: {
                    Text(taskStatusName(status)).font(.inter(.body))
                }
            }
            .listStyle(.plain)
            .navigationTitle(FlowStrings.taskChangeStatus)
            .navigationBarTitleDisplayMode(.inline)
        }
        .presentationDetents([.medium, .large])
        .accessibilityIdentifier("status-sheet")
    }
}

/// The task's Time card: the timer here (start, stop, discard), "Log time", and what the person logged on it.
private struct TaskTimeCard: View {
    let model: TaskModel
    let store: FlowStore
    let task: TaskItem
    @State private var confirmSwitch = false
    @State private var confirmDiscard = false
    @State private var logging = false
    @Environment(Toaster.self) private var toaster

    var body: some View {
        let timer = store.timer.timer
        let runningHere = timer != nil && timer?.taskID == task.id
        let runningElsewhere = timer != nil && !runningHere
        SectionCard(title: FlowStrings.timeTitle) {
            if let timer, runningHere {
                TimelineView(.periodic(from: .now, by: 1)) { context in
                    HStack(spacing: 10) {
                        Circle().fill(Tokens.Status.danger).frame(width: 10, height: 10)
                        Text(FlowLogic.elapsed(since: timer.startedAt, now: context.date))
                            .font(.inter(size: 32, weight: .bold))
                            .monospacedDigit()
                            .accessibilityLabel(FlowStrings.timeRunning)
                            .accessibilityValue(FlowLogic.elapsed(since: timer.startedAt, now: context.date))
                            .accessibilityIdentifier("timer-elapsed")
                    }
                }
            } else {
                let logged = (model.entries.state.data ?? []).reduce(0) { $0 + $1.minutes }
                Text(logged > 0 ? FlowStrings.timeLoggedOnTask(time: minutesText(logged)) : FlowStrings.timeNoTimeOnTask)
                    .font(.inter(.subheadline))
                    .foregroundStyle(Tokens.Palette.mutedForeground)
                    .accessibilityIdentifier("time-summary")
            }
            if runningElsewhere {
                Text(FlowStrings.timeRunningElsewhere)
                    .font(.inter(.caption))
                    .foregroundStyle(Tokens.Palette.mutedForeground)
                    .padding(.top, 6)
                    .accessibilityIdentifier("timer-elsewhere")
            }
            // Side by side while every label fits on one line; otherwise the
            // main button gets a row of its own.
            ViewThatFits(in: .horizontal) {
                HStack(spacing: Tokens.Spacing.s) {
                    mainButton(runningHere: runningHere, runningElsewhere: runningElsewhere)
                    if runningHere { discardButton(fill: false) }
                    logButton(fill: false)
                }
                VStack(spacing: Tokens.Spacing.s) {
                    mainButton(runningHere: runningHere, runningElsewhere: runningElsewhere)
                    HStack(spacing: Tokens.Spacing.s) {
                        if runningHere { discardButton(fill: true) }
                        logButton(fill: true)
                    }
                }
            }
            .font(.inter(.subheadline, weight: .medium))
            .padding(.top, 14)
        }
        .accessibilityIdentifier("time-card")
        .alert(FlowStrings.timeSwitchTitle, isPresented: $confirmSwitch) {
            Button(FlowStrings.timeSwitchConfirm) {
                model.switchHere(onStopped: stopped) { failure in toaster.show(failure.text(fallback: FlowStrings.timeStartFailed)) }
            }
            .accessibilityIdentifier("confirm")
            Button(FlowStrings.commonCancel, role: .cancel) {}
                .accessibilityIdentifier("cancel")
        } message: {
            Text(FlowStrings.timeSwitchMessage)
        }
        .alert(FlowStrings.timeDiscardTitle, isPresented: $confirmDiscard) {
            Button(FlowStrings.timeDiscard, role: .destructive) {
                model.discard { failure in toaster.show(failure.text(fallback: FlowStrings.timeDiscardFailed)) }
            }
            .accessibilityIdentifier("confirm")
            Button(FlowStrings.commonCancel, role: .cancel) {}
                .accessibilityIdentifier("cancel")
        } message: {
            Text(FlowStrings.timeDiscardMessage)
        }
        .sheet(isPresented: $logging) {
            LogTimeSheet(model: model)
        }
    }

    /// Stops the timer when it runs here, starts it otherwise.
    @ViewBuilder
    private func mainButton(runningHere: Bool, runningElsewhere: Bool) -> some View {
        if runningHere {
            Button {
                model.stop(onStopped: stopped) { failure in toaster.show(failure.text(fallback: FlowStrings.timeStopFailed)) }
            } label: {
                Label(FlowStrings.timeStop, systemImage: "stop.fill").frame(maxWidth: .infinity)
            }
            .buttonStyle(.prominent)
            .disabled(model.busy)
            .accessibilityIdentifier("timer-stop")
        } else {
            Button {
                if runningElsewhere {
                    confirmSwitch = true
                } else {
                    model.start { failure in toaster.show(failure.text(fallback: FlowStrings.timeStartFailed)) }
                }
            } label: {
                Label(FlowStrings.timeStart, systemImage: "play.fill").frame(maxWidth: .infinity)
            }
            .buttonStyle(.prominent)
            .disabled(model.busy || store.timer == .unknown)
            .accessibilityIdentifier("timer-start")
        }
    }

    private func discardButton(fill: Bool) -> some View {
        Button { confirmDiscard = true } label: {
            Label(FlowStrings.timeDiscard, systemImage: "trash").frame(maxWidth: fill ? .infinity : nil)
        }
        .buttonStyle(.bordered)
        .tint(Tokens.Status.danger)
        .disabled(model.busy)
        .accessibilityIdentifier("timer-discard")
    }

    private func logButton(fill: Bool) -> some View {
        Button { logging = true } label: {
            Label(FlowStrings.timeLogTime, systemImage: "plus").frame(maxWidth: fill ? .infinity : nil)
        }
        .buttonStyle(.soft)
        .accessibilityIdentifier("log-time")
    }

    private func stopped(_ minutes: Double) {
        toaster.show(FlowStrings.timeStopped(time: minutesText(minutes)))
    }
}

/// "Log time": hours and minutes, the day (today and the six before), a note.
private struct LogTimeSheet: View {
    let model: TaskModel
    @State private var hours = ""
    @State private var minutes = ""
    @State private var note = ""
    @State private var error: String?
    @State private var today = Day(Date())
    @State private var day = Day(Date())
    @Environment(\.dismiss) private var dismiss
    @Environment(Toaster.self) private var toaster

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    HStack(spacing: Tokens.Spacing.m) {
                        LabeledField(title: FlowStrings.timeHours) {
                            TextField("0", text: $hours)
                                .keyboardType(.numberPad)
                                .onChange(of: hours) { _, value in
                                    let cleaned = String(value.filter(\.isNumber).prefix(2))
                                    if cleaned != value { hours = cleaned }
                                    error = nil
                                }
                                .accessibilityIdentifier("log-time-hours")
                        }
                        LabeledField(title: FlowStrings.timeMinutes) {
                            TextField("0", text: $minutes)
                                .keyboardType(.numberPad)
                                .onChange(of: minutes) { _, value in
                                    let cleaned = String(value.filter(\.isNumber).prefix(4))
                                    if cleaned != value { minutes = cleaned }
                                    error = nil
                                }
                                .accessibilityIdentifier("log-time-minutes")
                        }
                    }
                }
                Section(FlowStrings.timeDay) {
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: Tokens.Spacing.s) {
                            ForEach(Array(FlowLogic.loggableDays(today: today).enumerated()), id: \.offset) { index, option in
                                FlowChip(title: dayLabel(index, option), selected: day == option, identifier: "log-time-day-\(index)") { day = option }
                            }
                        }
                        .padding(.vertical, 2)
                    }
                }
                Section(FlowStrings.timeNote) {
                    TextField(FlowStrings.timeNotePlaceholder, text: $note, axis: .vertical)
                        .lineLimit(3...6)
                        .accessibilityIdentifier("log-time-note")
                }
                if let error {
                    Section {
                        Text(error)
                            .font(.inter(.footnote))
                            .foregroundStyle(Tokens.Status.danger)
                            .accessibilityIdentifier("log-time-error")
                    }
                }
            }
            .navigationTitle(FlowStrings.timeLogTime)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(FlowStrings.commonCancel) { dismiss() }
                        .accessibilityIdentifier("log-time-cancel")
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button(FlowStrings.commonSave, action: save)
                        .disabled(model.busy)
                        .accessibilityIdentifier("log-time-save")
                }
            }
        }
        .presentationDetents([.large])
        .accessibilityIdentifier("log-time-sheet")
    }

    private func dayLabel(_ index: Int, _ option: Day) -> String {
        switch index {
        case 0: FlowStrings.timeToday
        case 1: FlowStrings.timeYesterday
        default: option.date().formatted(.dateTime.weekday(.abbreviated).day())
        }
    }

    private func save() {
        guard let total = FlowLogic.parseLoggedMinutes(hours: hours, minutes: minutes) else {
            error = FlowStrings.timeInvalidDuration
            return
        }
        model.logTime(
            day: day,
            minutes: total,
            note: note,
            onDone: {
                toaster.show(FlowStrings.timeLogged(time: minutesText(Double(total))))
                dismiss()
            },
            // The server refuses e.g. a day over the workspace's limit.
            onError: { failure in error = failure.text(fallback: FlowStrings.timeLogFailed) }
        )
    }
}

/// A small caption over a field, for two fields side by side in a form row.
struct LabeledField<Field: View>: View {
    let title: String
    @ViewBuilder var field: () -> Field

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(title)
                .font(.inter(.caption))
                .foregroundStyle(Tokens.Palette.mutedForeground)
            field()
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}
