import Observation
import SwiftUI
import WeldCore
import WeldUI

/// The task form, for a new task in `projectID` or an edit of `taskID`.
/// `TaskFormViewModel` in TaskFormScreen.kt.
@MainActor
@Observable
final class TaskFormModel {
    /// The values; nil while the task being edited loads.
    var draft: TaskDraft? = nil
    private(set) var loadError: APIError? = nil
    let members = Loader<[ProjectMember]>()
    private(set) var labels: LoadState<[TaskLabel]>
    private(set) var saving = false
    private(set) var creatingLabel = false
    var titleMissing = false

    @ObservationIgnored let store: FlowStore
    @ObservationIgnored let projectID: String
    @ObservationIgnored let taskID: String?
    @ObservationIgnored private var started = false

    var isEdit: Bool { taskID != nil }

    init(store: FlowStore, projectID: String, taskID: String?) {
        self.store = store
        self.projectID = projectID
        self.taskID = taskID
        draft = taskID == nil ? TaskDraft() : nil
        labels = LoadState(data: store.cachedLabels, loading: true)
        members.fetch = { [store] in try await store.members(projectID) }
    }

    func start() async {
        guard !started else { return }
        started = true
        Task { await members.load() }
        Task { await loadLabels() }
        await loadTask()
    }

    func loadTask() async {
        guard let taskID else { return }
        loadError = nil
        do {
            draft = FlowLogic.draft(of: try await store.task(taskID))
        } catch {
            loadError = FlowFailure.from(error).api
        }
    }

    private func loadLabels() async {
        do {
            labels = LoadState(data: try await store.labels(force: true))
        } catch {
            labels.loading = false
            labels.error = FlowFailure.from(error).api
        }
    }

    func edit(_ transform: (inout TaskDraft) -> Void) {
        guard var current = draft else { return }
        transform(&current)
        draft = current
    }

    func setTitle(_ value: String) {
        titleMissing = false
        edit { $0.title = value }
    }

    /// Toggles a label; entries an older build saved by name become ids first.
    func toggleLabel(_ id: String) {
        let available = labels.data ?? []
        edit { $0.labels = FlowLogic.toggle(FlowLogic.resolveLabelIDs($0.labels, labels: available), id) }
    }

    func createLabel(name: String, color: String, onCreated: @escaping @MainActor () -> Void, onError: @escaping @MainActor (FlowFailure) -> Void) {
        guard !creatingLabel else { return }
        creatingLabel = true
        Task {
            do {
                let label = try await store.createLabel(name: name, color: color)
                labels.data = (labels.data ?? []).filter { $0.id != label.id } + [label]
                toggleLabel(label.id)
                onCreated()
            } catch {
                onError(FlowFailure.from(error))
            }
            creatingLabel = false
        }
    }

    /// Validates and saves: a new task or the edit. `onSaved` runs once the server took it.
    func submit(onSaved: @escaping @MainActor () -> Void, onError: @escaping @MainActor (FlowFailure) -> Void) {
        guard let current = draft, !saving else { return }
        if current.title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            titleMissing = true
            return
        }
        var values = current
        values.title = current.title.trimmingCharacters(in: .whitespacesAndNewlines)
        values.description = current.description.trimmingCharacters(in: .whitespacesAndNewlines)
        values.estimatedHours = current.estimatedHours.trimmingCharacters(in: .whitespaces)
        let available = labels.data ?? []
        saving = true
        Task {
            do {
                if let taskID {
                    try await store.updateTask(taskID, draft: values, labels: available)
                } else {
                    _ = try await store.createTask(projectID, draft: values, labels: available)
                }
                onSaved()
            } catch {
                onError(FlowFailure.from(error))
            }
            saving = false
        }
    }
}

/// A problem the form shows in a dialog: a title and a message.
struct FormAlert: Identifiable {
    let title: String
    let message: String
    var id: String { title + message }
}

private enum DateKind: String {
    case start, due
}

private enum FormSheet: Identifiable {
    case status, priority, assignees, hours, labels
    case date(DateKind)

    var id: String {
        switch self {
        case .status: "status"
        case .priority: "priority"
        case .assignees: "assignees"
        case .hours: "hours"
        case .labels: "labels"
        case let .date(kind): "date-\(kind.rawValue)"
        }
    }
}

/// New task / Edit task.
struct TaskFormView: View {
    @State private var model: TaskFormModel
    @State private var sheet: FormSheet?
    @State private var alert: FormAlert?
    @FocusState private var titleFocused: Bool
    @Environment(\.dismiss) private var dismiss

    init(store: FlowStore, projectID: String, taskID: String?) {
        _model = State(initialValue: TaskFormModel(store: store, projectID: projectID, taskID: taskID))
    }

    var body: some View {
        Group {
            if let values = model.draft {
                form(values)
            } else if model.loadError == nil {
                FlowLoadingView(identifier: "task-form-loading")
            } else {
                FlowLoadError(title: FlowStrings.taskLoadError, error: model.loadError) { await model.loadTask() }
            }
        }
        .navigationTitle(model.isEdit ? FlowStrings.taskEditTitle : FlowStrings.taskNewTitle)
        .navigationBarTitleDisplayMode(.inline)
        .task {
            await model.start()
            if !model.isEdit { titleFocused = true }
        }
        .sheet(item: $sheet) { which in sheetView(which) }
        .alert(alert?.title ?? "", isPresented: Binding(get: { alert != nil }, set: { if !$0 { alert = nil } }), presenting: alert) { _ in
            Button(FlowStrings.commonClose, role: .cancel) { alert = nil }
                .accessibilityIdentifier("alert-ok")
        } message: { shown in
            Text(shown.message)
        }
    }

    private func form(_ values: TaskDraft) -> some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Tokens.Spacing.l) {
                VStack(alignment: .leading, spacing: 6) {
                    FieldLabel(text: FlowStrings.taskTitle)
                    TextField(FlowStrings.taskTitlePlaceholder, text: Binding(get: { model.draft?.title ?? "" }, set: { model.setTitle($0) }))
                        .font(.inter(.body))
                        .focused($titleFocused)
                        .submitLabel(.next)
                        .padding(.horizontal, Tokens.Spacing.m)
                        .frame(minHeight: 48)
                        .overlay(RoundedRectangle(cornerRadius: Tokens.Radius.medium).stroke(model.titleMissing ? Tokens.Status.danger : Tokens.Palette.border, lineWidth: 1))
                        .accessibilityIdentifier("task-form-title")
                    if model.titleMissing {
                        Text(FlowStrings.taskTitleRequired)
                            .font(.inter(.caption))
                            .foregroundStyle(Tokens.Status.danger)
                            .accessibilityIdentifier("task-form-title-error")
                    }
                }
                VStack(alignment: .leading, spacing: 6) {
                    FieldLabel(text: FlowStrings.taskDescription)
                    TextField(
                        FlowStrings.taskDescriptionPlaceholder,
                        text: Binding(get: { model.draft?.description ?? "" }, set: { text in model.edit { $0.description = text } }),
                        axis: .vertical
                    )
                    .font(.inter(.body))
                    .lineLimit(4...10)
                    .padding(Tokens.Spacing.m)
                    .overlay(RoundedRectangle(cornerRadius: Tokens.Radius.medium).stroke(Tokens.Palette.border, lineWidth: 1))
                    .accessibilityIdentifier("task-form-description")
                }
                HStack(alignment: .top, spacing: Tokens.Spacing.m) {
                    PickerBox(label: FlowStrings.taskStatus, identifier: "task-form-status", action: { sheet = .status }) {
                        TaskStatusBadge(status: values.status)
                    }
                    PickerBox(label: FlowStrings.taskPriority, identifier: "task-form-priority", action: { sheet = .priority }) {
                        PriorityIndicator(priority: values.priority)
                    }
                }
                HStack(alignment: .top, spacing: Tokens.Spacing.m) {
                    dateBox(FlowStrings.taskStartDate, values.startDate, "task-form-start-date", .start)
                    dateBox(FlowStrings.taskDueDate, values.dueDate, "task-form-due-date", .due)
                }
                PickerBox(label: FlowStrings.taskAssignees, identifier: "task-form-assignees", action: { sheet = .assignees }) {
                    Image(systemName: "person.2").foregroundStyle(Tokens.Palette.mutedForeground)
                    Text(assigneesText(values.assigneeIDs))
                        .foregroundStyle(values.assigneeIDs.isEmpty ? Tokens.Palette.mutedForeground : Tokens.Palette.foreground)
                        .lineLimit(1)
                }
                PickerBox(
                    label: FlowStrings.taskEstimatedHours,
                    identifier: "task-form-hours",
                    action: { sheet = .hours },
                    clear: values.estimatedHours.isEmpty ? nil : { model.edit { $0.estimatedHours = "" } }
                ) {
                    Image(systemName: "clock").foregroundStyle(Tokens.Palette.mutedForeground)
                    Text(hoursLabel(values.estimatedHours))
                        .foregroundStyle(values.estimatedHours.isEmpty ? Tokens.Palette.mutedForeground : Tokens.Palette.foreground)
                }
                labelsBox(values)
                Button {
                    titleFocused = false
                    model.submit(onSaved: { dismiss() }) { failure in
                        alert = FormAlert(
                            title: model.isEdit ? FlowStrings.taskUpdateFailed : FlowStrings.taskCreateFailed,
                            message: failure.text
                        )
                    }
                } label: {
                    Group {
                        if model.saving {
                            ProgressView().tint(Tokens.Palette.primaryForeground)
                        } else {
                            Text(model.isEdit ? FlowStrings.taskSaveSubmit : FlowStrings.taskCreateSubmit)
                        }
                    }
                    .font(.inter(.body, weight: .semibold))
                    .frame(maxWidth: .infinity, minHeight: 36)
                }
                .buttonStyle(.prominent)
                .disabled(model.saving)
                .accessibilityIdentifier("task-form-submit")
            }
            .padding(Tokens.Spacing.l)
        }
        .scrollDismissesKeyboard(.interactively)
        .accessibilityIdentifier("task-form")
    }

    private func dateBox(_ label: String, _ day: Day?, _ identifier: String, _ kind: DateKind) -> some View {
        PickerBox(
            label: label,
            identifier: identifier,
            action: { sheet = .date(kind) },
            clear: day == nil ? nil : { model.edit { if kind == .start { $0.startDate = nil } else { $0.dueDate = nil } } }
        ) {
            Image(systemName: "calendar").foregroundStyle(Tokens.Palette.mutedForeground)
            Text(day.map(longDate) ?? FlowStrings.commonNotSet)
                .foregroundStyle(day == nil ? Tokens.Palette.mutedForeground : Tokens.Palette.foreground)
                .lineLimit(1)
        }
    }

    private func labelsBox(_ values: TaskDraft) -> some View {
        let available = model.labels.data ?? []
        let chosen = FlowLogic.labels(for: FlowLogic.resolveLabelIDs(values.labels, labels: available), in: available)
        return PickerBox(label: FlowStrings.taskLabels, identifier: "task-form-labels", action: { sheet = .labels }) {
            Image(systemName: "tag").foregroundStyle(Tokens.Palette.mutedForeground)
            if chosen.isEmpty {
                Text(FlowStrings.taskLabelsNone).foregroundStyle(Tokens.Palette.mutedForeground)
            } else {
                WrapLayout {
                    ForEach(chosen) { label in LabelChip(label: label) }
                }
            }
        }
    }

    private func assigneesText(_ ids: [String]) -> String {
        guard let first = ids.first else { return FlowStrings.taskUnassigned }
        if ids.count > 1 { return FlowStrings.taskAssigneeCount(ids.count) }
        return (model.members.state.data ?? []).first { $0.userID == first }.map(FlowLogic.memberName) ?? first
    }

    @ViewBuilder
    private func sheetView(_ which: FormSheet) -> some View {
        switch which {
        case .status:
            OptionSheet(
                title: FlowStrings.taskChangeStatus,
                options: FlowLogic.taskStatuses,
                selected: model.draft?.status ?? "",
                identifier: "form-status",
                name: taskStatusName
            ) { status in model.edit { $0.status = status } }
        case .priority:
            OptionSheet(
                title: FlowStrings.taskChangePriority,
                options: FlowLogic.formPriorities,
                selected: model.draft?.priority ?? "",
                identifier: "form-priority",
                name: priorityName
            ) { priority in model.edit { $0.priority = priority } }
        case .assignees:
            AssigneesSheet(model: model)
        case .hours:
            HoursSheet(current: model.draft?.estimatedHours ?? "") { hours in model.edit { $0.estimatedHours = hours } }
        case .labels:
            LabelsSheet(model: model)
        case let .date(kind):
            DateSheet(initial: kind == .start ? model.draft?.startDate : model.draft?.dueDate) { day in
                model.edit { if kind == .start { $0.startDate = day } else { $0.dueDate = day } }
            }
        }
    }
}

/// An estimate as the form shows it.
func hoursLabel(_ raw: String) -> String {
    switch FlowLogic.hoursText(raw) {
    case .notSet: FlowStrings.commonNotSet
    case let .minutes(minutes): FlowStrings.taskMinutesValue(minutes: String(minutes))
    case .oneHour: FlowStrings.taskOneHour
    case let .hours(hours): FlowStrings.taskHoursValue(hours: hours)
    case let .raw(text): text
    }
}

/// A field's caption.
private struct FieldLabel: View {
    let text: String

    var body: some View {
        Text(text)
            .font(.inter(.caption, weight: .medium))
            .foregroundStyle(Tokens.Palette.mutedForeground)
    }
}

/// A labelled box that opens a sheet; a clear button replaces the chevron when `clear` is set.
private struct PickerBox<Content: View>: View {
    let label: String
    let identifier: String
    let action: () -> Void
    var clear: (() -> Void)?
    @ViewBuilder var content: () -> Content

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            FieldLabel(text: label)
            HStack(spacing: Tokens.Spacing.s) {
                Button(action: action) {
                    HStack(spacing: Tokens.Spacing.s) {
                        content()
                        Spacer(minLength: 0)
                    }
                    .font(.inter(.body))
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier(identifier)
                if let clear {
                    Button(action: clear) {
                        Image(systemName: "xmark")
                            .font(.system(size: 12, weight: .medium))
                            .foregroundStyle(Tokens.Palette.mutedForeground)
                            .frame(width: 24, height: 24)
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel(FlowStrings.commonClear)
                    .accessibilityIdentifier("\(identifier)-clear")
                } else {
                    Image(systemName: "chevron.down")
                        .font(.system(size: 12, weight: .medium))
                        .foregroundStyle(Tokens.Palette.mutedForeground)
                        .accessibilityHidden(true)
                }
            }
            .padding(.horizontal, Tokens.Spacing.m)
            .padding(.vertical, 10)
            .frame(minHeight: 48)
            .overlay(RoundedRectangle(cornerRadius: Tokens.Radius.medium).stroke(Tokens.Palette.border, lineWidth: 1))
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

private struct LabelChip: View {
    let label: TaskLabel

    var body: some View {
        Text(label.name)
            .font(.inter(.caption, weight: .semibold))
            .foregroundStyle(.white)
            .padding(.horizontal, 8)
            .padding(.vertical, 3)
            .background(storedColor(label.color), in: RoundedRectangle(cornerRadius: 10))
    }
}

/// One of a short list of values.
private struct OptionSheet: View {
    let title: String
    let options: [String]
    let selected: String
    let identifier: String
    let name: (String) -> String
    let pick: (String) -> Void
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            List(options, id: \.self) { option in
                SheetOption(selected: option == selected, identifier: "\(identifier)-\(option)") {
                    pick(option)
                    dismiss()
                } label: {
                    Text(name(option)).font(.inter(.body))
                }
            }
            .listStyle(.plain)
            .navigationTitle(title)
            .navigationBarTitleDisplayMode(.inline)
        }
        .presentationDetents([.medium, .large])
        .accessibilityIdentifier("\(identifier)-sheet")
    }
}

private struct AssigneesSheet: View {
    let model: TaskFormModel
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        let members = model.members.state
        let selected = model.draft?.assigneeIDs ?? []
        NavigationStack {
            List {
                if let list = members.data {
                    if list.isEmpty {
                        SheetMessage(text: FlowStrings.taskNoMembers)
                    }
                    ForEach(list) { member in
                        SheetOption(selected: selected.contains(member.userID), identifier: "assignee-option") {
                            model.edit { $0.assigneeIDs = FlowLogic.toggle($0.assigneeIDs, member.userID) }
                        } label: {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(FlowLogic.memberName(member)).font(.inter(.body)).lineLimit(1)
                                if let name = member.name, !name.isEmpty, let email = member.email, !email.isEmpty {
                                    Text(email)
                                        .font(.inter(.caption))
                                        .foregroundStyle(Tokens.Palette.mutedForeground)
                                        .lineLimit(1)
                                }
                            }
                        }
                    }
                } else if members.error == nil {
                    ProgressView().frame(maxWidth: .infinity)
                } else {
                    SheetMessage(text: FlowStrings.commonSomethingWentWrong, action: FlowStrings.commonTryAgain) {
                        Task { await model.members.load() }
                    }
                }
            }
            .listStyle(.plain)
            .navigationTitle(FlowStrings.taskAssignees)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button(FlowStrings.commonDone) { dismiss() }
                        .accessibilityIdentifier("assignees-done")
                }
            }
        }
        .presentationDetents([.medium, .large])
        .accessibilityIdentifier("assignees-sheet")
    }
}

/// The estimate: a preset, or "Custom…" with a field for any number of hours.
private struct HoursSheet: View {
    let current: String
    let pick: (String) -> Void
    @State private var custom: Bool
    @State private var input: String
    @State private var invalid = false
    @FocusState private var focused: Bool
    @Environment(\.dismiss) private var dismiss

    init(current: String, pick: @escaping (String) -> Void) {
        self.current = current
        self.pick = pick
        _custom = State(initialValue: !FlowLogic.isPresetHours(current))
        _input = State(initialValue: FlowLogic.isPresetHours(current) ? "" : current)
    }

    var body: some View {
        NavigationStack {
            List {
                if custom {
                    HStack(spacing: Tokens.Spacing.s) {
                        TextField(FlowStrings.taskHoursPlaceholder, text: $input)
                            .keyboardType(.decimalPad)
                            .focused($focused)
                            .onSubmit(confirm)
                            .accessibilityIdentifier("hours-custom-input")
                        Button(FlowStrings.commonSave, action: confirm)
                            .buttonStyle(.prominent)
                            .accessibilityIdentifier("hours-custom-save")
                    }
                    .onAppear { focused = true }
                } else {
                    ForEach(FlowLogic.hourPresets, id: \.self) { preset in
                        SheetOption(selected: current == preset, identifier: "hours-option-\(preset)") {
                            pick(preset)
                            dismiss()
                        } label: {
                            Text(hoursLabel(preset)).font(.inter(.body))
                        }
                    }
                    Button {
                        custom = true
                        input = current
                    } label: {
                        Text(FlowStrings.taskCustom)
                            .font(.inter(.body, weight: .semibold))
                            .foregroundStyle(Tokens.Palette.ink)
                    }
                    .accessibilityIdentifier("hours-custom")
                }
            }
            .listStyle(.plain)
            .navigationTitle(FlowStrings.taskEstimatedHours)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(FlowStrings.commonClose) { dismiss() }
                        .accessibilityIdentifier("hours-close")
                }
            }
            .alert(FlowStrings.taskInvalidHoursTitle, isPresented: $invalid) {
                Button(FlowStrings.commonClose, role: .cancel) {}
                    .accessibilityIdentifier("alert-ok")
            } message: {
                Text(FlowStrings.taskInvalidHours)
            }
        }
        .presentationDetents([.medium, .large])
        .accessibilityIdentifier("hours-sheet")
    }

    private func confirm() {
        guard let parsed = FlowLogic.parseHours(input) else {
            invalid = true
            return
        }
        pick(parsed)
        dismiss()
    }
}

/// Labels: pick any number, or make a new one (a name and one of eight colours).
private struct LabelsSheet: View {
    let model: TaskFormModel
    @State private var adding = false
    @State private var name = ""
    @State private var color = FlowLogic.defaultLabelColor
    @State private var alert: FormAlert?
    @FocusState private var nameFocused: Bool
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        let labels = model.labels
        let selected = FlowLogic.resolveLabelIDs(model.draft?.labels ?? [], labels: labels.data ?? [])
        NavigationStack {
            List {
                if let list = labels.data {
                    ForEach(list) { label in
                        SheetOption(selected: selected.contains(label.id), identifier: "label-option") {
                            model.toggleLabel(label.id)
                        } label: {
                            Circle().fill(storedColor(label.color)).frame(width: 12, height: 12)
                            Text(label.name).font(.inter(.body))
                        }
                    }
                    if list.isEmpty, !adding { SheetMessage(text: FlowStrings.taskNoLabels) }
                } else if labels.error == nil {
                    ProgressView().frame(maxWidth: .infinity)
                } else {
                    SheetMessage(text: FlowStrings.commonSomethingWentWrong)
                }
                if adding {
                    newLabel(labels.data ?? [])
                } else if labels.data != nil {
                    Button { adding = true } label: {
                        Label(FlowStrings.taskCreateLabel, systemImage: "plus")
                            .font(.inter(.body, weight: .semibold))
                            .foregroundStyle(Tokens.Palette.ink)
                    }
                    .accessibilityIdentifier("label-new")
                }
            }
            .listStyle(.plain)
            .navigationTitle(FlowStrings.taskLabels)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button(FlowStrings.commonDone) { dismiss() }
                        .accessibilityIdentifier("labels-done")
                }
            }
            .alert(alert?.title ?? "", isPresented: Binding(get: { alert != nil }, set: { if !$0 { alert = nil } }), presenting: alert) { _ in
                Button(FlowStrings.commonClose, role: .cancel) { alert = nil }
                    .accessibilityIdentifier("alert-ok")
            } message: { shown in
                Text(shown.message)
            }
        }
        .presentationDetents([.medium, .large])
        .accessibilityIdentifier("labels-sheet")
    }

    private func newLabel(_ list: [TaskLabel]) -> some View {
        VStack(alignment: .leading, spacing: Tokens.Spacing.m) {
            TextField(FlowStrings.taskLabelName, text: $name)
                .focused($nameFocused)
                .onAppear { nameFocused = true }
                .accessibilityIdentifier("label-name")
            HStack(spacing: Tokens.Spacing.s) {
                ForEach(FlowLogic.labelColors, id: \.self) { option in
                    let chosen = option == color
                    Button { color = option } label: {
                        Circle()
                            .fill(storedColor(option))
                            .padding(3)
                            .overlay(Circle().stroke(chosen ? Tokens.Palette.foreground : Color.clear, lineWidth: 2))
                            .frame(width: 32, height: 32)
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel(FlowStrings.taskLabelColor(color: option))
                    .accessibilityAddTraits(chosen ? .isSelected : [])
                    .accessibilityIdentifier("label-color-\(option.dropFirst())")
                }
            }
            HStack(spacing: Tokens.Spacing.s) {
                Button {
                    adding = false
                    name = ""
                } label: {
                    Text(FlowStrings.commonCancel).frame(maxWidth: .infinity)
                }
                .buttonStyle(.soft)
                .accessibilityIdentifier("label-cancel")
                Button { create(list) } label: {
                    Group {
                        if model.creatingLabel {
                            ProgressView()
                        } else {
                            Text(FlowStrings.commonCreate)
                        }
                    }
                    .frame(maxWidth: .infinity)
                }
                .buttonStyle(.prominent)
                .disabled(model.creatingLabel || name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                .accessibilityIdentifier("label-create")
            }
        }
        .padding(.vertical, Tokens.Spacing.s)
    }

    private func create(_ list: [TaskLabel]) {
        switch FlowLogic.newLabelProblem(name, labels: list) {
        case .empty:
            return
        case .duplicate:
            alert = FormAlert(title: FlowStrings.taskLabelExistsTitle, message: FlowStrings.taskLabelExists)
        case nil:
            model.createLabel(
                name: name.trimmingCharacters(in: .whitespacesAndNewlines),
                color: color,
                onCreated: {
                    name = ""
                    adding = false
                },
                onError: { failure in
                    alert = FormAlert(title: FlowStrings.taskLabelCreateFailed, message: failure.text)
                }
            )
        }
    }
}

/// A message in a sheet's list, with an optional action.
private struct SheetMessage: View {
    let text: String
    var action: String?
    var perform: (() -> Void)?

    var body: some View {
        VStack(spacing: Tokens.Spacing.s) {
            Text(text)
                .font(.inter(.subheadline))
                .foregroundStyle(Tokens.Palette.mutedForeground)
            if let action, let perform {
                Button(action, action: perform)
                    .accessibilityIdentifier("retry")
            }
        }
        .frame(maxWidth: .infinity)
        .padding(Tokens.Spacing.l)
        .listRowSeparator(.hidden)
    }
}

/// The date picker: Done takes the day, Clear empties the field.
private struct DateSheet: View {
    let pick: (Day?) -> Void
    @State private var date: Date
    @Environment(\.dismiss) private var dismiss

    init(initial: Day?, pick: @escaping (Day?) -> Void) {
        self.pick = pick
        _date = State(initialValue: (initial ?? Day(Date(), calendar: .workspace)).date())
    }

    var body: some View {
        NavigationStack {
            DatePicker("", selection: $date, displayedComponents: .date)
                .datePickerStyle(.graphical)
                .tint(Tokens.Palette.primary)
                .labelsHidden()
                .padding(.horizontal, Tokens.Spacing.l)
                .accessibilityIdentifier("date-picker")
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) {
                        Button(FlowStrings.commonCancel) { dismiss() }
                            .accessibilityIdentifier("date-cancel")
                    }
                    ToolbarItem(placement: .confirmationAction) {
                        Button(FlowStrings.commonDone) {
                            pick(Day(date))
                            dismiss()
                        }
                        .accessibilityIdentifier("date-done")
                    }
                    ToolbarItem(placement: .bottomBar) {
                        Button(FlowStrings.commonClear, role: .destructive) {
                            pick(nil)
                            dismiss()
                        }
                        .tint(Tokens.Status.danger)
                        .accessibilityIdentifier("date-clear")
                    }
                }
                .navigationBarTitleDisplayMode(.inline)
        }
        .presentationDetents([.medium, .large])
    }
}
