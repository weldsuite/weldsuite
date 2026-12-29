import SwiftUI
import WeldCore
import WeldUI

// The task sheet: `ui/TaskSheet.kt` in the Android app, where it is a
// full-screen dialog; here a sheet with its own navigation bar.

/// What the task form holds while someone types.
private struct TaskSheetForm {
    var title = ""
    var description = ""
    var status = "todo"
    var priority: String?
    var dueDate: Day?
    var assigneeIds: [String] = []
    var record: RecordRef?
    var labels: [String] = []
    var `repeat`: String?

    /// The form for `task`, or an empty one: a new task is yours and about `defaultRecord` (as on the web).
    init(task: CRMTask?, defaultRecord: RecordRef?, userId: String?) {
        guard let task else {
            assigneeIds = [userId].compactMap { $0 }
            record = defaultRecord
            return
        }
        title = task.title
        description = task.description ?? ""
        status = task.status
        priority = task.priority
        dueDate = CRMLogic.dueDay(task.dueDate)
        assigneeIds = task.assignees.map(\.id)
        record = task.record
        labels = task.labels
        `repeat` = task.`repeat`?.frequency
    }

    /// What to save; `original` is the task being edited (nil when creating).
    func input(original: CRMTask?) -> TaskInput {
        TaskInput(
            title: title,
            description: Change(description),
            // The form shows a status it doesn't know as the nearest one: only send one the person picked.
            status: original?.status == status ? nil : status,
            priority: priority,
            dueDate: Change(dueDate.map { CRMLogic.dueDateString($0) }),
            labels: labels,
            repeat: Change(CRMLogic.repeatInput(frequency: `repeat`, original: original?.`repeat`)),
            assigneeIds: Change(assigneeIds),
            record: Change(record)
        )
    }
}

private enum TaskSheetMode {
    case create
    case view
    case edit
}

private enum TaskSheetPickerKind: Identifiable {
    case status
    case priority
    case repeatRule
    case assignees

    var id: Self { self }
}

/// The task sheet (the Expo app's `TaskSheet`): create a task, read its
/// details, edit it, change its status and delete it, with the platform task
/// dialog's fields: status, priority, due date, assignees, the company or
/// person it's about, labels and repeat.
///
/// `task` nil creates one (for `defaultRecord` when given); `startEditing`
/// opens an existing task's form. Show it with `.sheet`; it calls `onDismiss`
/// to close. Writes go through the store, which tells the screens behind to
/// reload. Tags `task-sheet`, `task-close`, `task-edit`, `task-delete`,
/// `task-save`, the fields' `task-*` and the details' `task-detail-*`.
struct TaskSheet: View {
    let store: CRMStore
    let userId: String?
    let task: CRMTask?
    let startEditing: Bool
    let defaultRecord: RecordRef?
    let onDismiss: () -> Void
    let nav: CRMNav

    @State private var current: CRMTask?
    @State private var mode: TaskSheetMode
    @State private var form: TaskSheetForm
    @State private var errors: [String: FieldError] = [:]
    @State private var busy = false
    @State private var picker: TaskSheetPickerKind? = nil
    @State private var confirmingDelete = false
    @State private var members: [Member]

    @MainActor
    init(
        store: CRMStore,
        userId: String?,
        task: CRMTask?,
        startEditing: Bool,
        defaultRecord: RecordRef?,
        onDismiss: @escaping () -> Void,
        nav: CRMNav
    ) {
        self.store = store
        self.userId = userId
        self.task = task
        self.startEditing = startEditing
        self.defaultRecord = defaultRecord
        self.onDismiss = onDismiss
        self.nav = nav
        _current = State(initialValue: task)
        _mode = State(initialValue: task == nil ? .create : (startEditing ? .edit : .view))
        _form = State(initialValue: TaskSheetForm(task: task, defaultRecord: defaultRecord, userId: userId))
        _members = State(initialValue: store.cachedMembers() ?? [])
    }

    /// The server can't clear a priority once set, so "None" is only offered without one.
    private var canClearPriority: Bool {
        mode == .create || current?.priority == nil
    }

    private var title: String {
        switch mode {
        case .create: return CRMStrings.tasksNewTitle
        case .edit: return CRMStrings.tasksEditTitle
        case .view: return CRMStrings.tasksDetailsTitle
        }
    }

    var body: some View {
        NavigationStack {
            Group {
                if mode == .view, let shown = current {
                    TaskDetails(
                        task: shown,
                        busy: busy,
                        assigneeNames: { assigneeNames($0) },
                        onStatus: { picker = .status },
                        onRecord: { openRecord($0) }
                    )
                    .navigationTitle(title)
                } else {
                    FormScreen(
                        title,
                        submitLabel: mode == .create ? CRMStrings.tasksCreateTask : CRMStrings.tasksSaveChanges,
                        submitting: busy,
                        submitTag: "task-save",
                        onSubmit: { submit() }
                    ) {
                        formFields
                    }
                }
            }
            .accessibilityElement(children: .contain)
            .tagged("task-sheet")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(CRMStrings.commonClose, action: onDismiss)
                        .tagged("task-close")
                }
                if mode == .view, current != nil {
                    ToolbarItemGroup(placement: .topBarTrailing) {
                        Button {
                            form = TaskSheetForm(task: current, defaultRecord: defaultRecord, userId: userId)
                            errors = [:]
                            mode = .edit
                        } label: {
                            LucideIcon("lucide-pencil")
                        }
                        .accessibilityLabel(CRMStrings.tasksEditTask)
                        .tagged("task-edit")
                        Button {
                            confirmingDelete = true
                        } label: {
                            LucideIcon("lucide-trash-2")
                                .foregroundStyle(Tokens.Status.danger)
                        }
                        .accessibilityLabel(CRMStrings.tasksDeleteTask)
                        .tagged("task-delete")
                    }
                }
            }
        }
        .task {
            do {
                members = try await store.members()
            } catch {
                // Without the member list the assignees show the names the task carries.
            }
        }
        .sheet(item: $picker) { which in
            pickerSheet(which)
        }
        .confirmDialog(
            CRMStrings.tasksDeleteTitle,
            isPresented: $confirmingDelete,
            message: CRMStrings.tasksDeleteMessage(title: current?.title ?? ""),
            confirm: CRMStrings.commonDelete,
            destructive: true
        ) {
            delete()
        }
    }

    // MARK: The form

    @ViewBuilder
    private var formFields: some View {
        let titleLabel = CRMStrings.tasksFieldTitle
        let recordLabel = CRMStrings.tasksFieldRecord
        FormField(
            titleLabel,
            text: $form.title,
            placeholder: CRMStrings.tasksTitlePlaceholder,
            required: true,
            error: errorText(errors["title"], field: titleLabel),
            tag: "task-title"
        )
        FormField(
            CRMStrings.tasksFieldDescriptionOptional,
            text: $form.description,
            placeholder: CRMStrings.tasksDescriptionPlaceholder,
            multiline: true,
            tag: "task-description"
        )
        RecordRefField(
            store: store,
            label: recordLabel,
            value: form.record,
            required: true,
            error: errorText(errors["record"], field: recordLabel),
            tag: "task-record"
        ) { record in
            form.record = record
        }
        SelectField(
            CRMStrings.tasksFieldStatus,
            value: taskStatusLabel(form.status),
            color: taskStatusColor(form.status),
            tag: "task-status"
        ) {
            picker = .status
        }
        SelectField(
            CRMStrings.tasksFieldPriority,
            value: form.priority.map { priorityLabel($0) },
            placeholder: CRMStrings.tasksNoPriority,
            color: form.priority.map { priorityColor($0) },
            onClear: canClearPriority ? { form.priority = nil } : nil,
            tag: "task-priority"
        ) {
            picker = .priority
        }
        DateField(CRMStrings.tasksFieldDueDateOptional, value: form.dueDate, tag: "task-due-date", today: .workspaceToday) { day in
            form.dueDate = day
        }
        SelectField(
            CRMStrings.tasksFieldAssignees,
            value: form.assigneeIds.isEmpty ? nil : assigneeNames(form.assigneeIds),
            placeholder: CRMStrings.tasksUnassigned,
            onClear: { form.assigneeIds = [] },
            tag: "task-assignees"
        ) {
            picker = .assignees
        }
        SelectField(
            CRMStrings.tasksFieldRepeat,
            value: form.`repeat`.map { repeatLabel($0) },
            placeholder: CRMStrings.tasksRepeatNever,
            onClear: { form.`repeat` = nil },
            tag: "task-repeat"
        ) {
            picker = .repeatRule
        }
        TagInput(CRMStrings.tasksFieldLabels, tags: $form.labels, placeholder: CRMStrings.tasksLabelsPlaceholder)
        BottomSpace()
    }

    @ViewBuilder
    private func pickerSheet(_ which: TaskSheetPickerKind) -> some View {
        switch which {
        case .status:
            OptionSheet(
                CRMStrings.tasksFieldStatus,
                options: CRMLogic.taskStatuses.map { SheetOption(value: $0, label: taskStatusLabel($0), color: taskStatusColor($0)) },
                selected: [mode == .view ? (current?.status ?? form.status) : form.status]
            ) { value in
                picker = nil
                guard let value else { return }
                if mode == .view {
                    changeStatus(value)
                } else {
                    form.status = value
                }
            }
        case .priority:
            OptionSheet(
                CRMStrings.tasksFieldPriority,
                options: CRMLogic.taskPriorities.map { SheetOption(value: $0, label: priorityLabel($0), color: priorityColor($0)) },
                selected: Set([form.priority].compactMap { $0 }),
                allowNone: canClearPriority
            ) { value in
                form.priority = value
                picker = nil
            }
        case .repeatRule:
            OptionSheet(
                CRMStrings.tasksFieldRepeat,
                options: CRMLogic.repeatFrequencies.map { SheetOption(value: $0, label: repeatLabel($0)) },
                selected: Set([form.`repeat`].compactMap { $0 }),
                allowNone: true
            ) { value in
                form.`repeat` = value
                picker = nil
            }
        case .assignees:
            MemberPickerSheet(
                store: store,
                title: CRMStrings.tasksFieldAssignees,
                selected: Set(form.assigneeIds),
                multiple: true
            ) { ids in
                form.assigneeIds = ids
            }
        }
    }

    // MARK: Actions

    /// The members' names for `ids`, else the names the task carries, else "Unknown".
    private func assigneeNames(_ ids: [String]) -> String {
        ids.map { id in
            members.first { $0.userId == id }?.name
                ?? current?.assignees.first { $0.id == id }?.name
                ?? CRMStrings.commonUnknown
        }
        .joined(separator: ", ")
    }

    @MainActor
    private func submit() {
        var found: [String: FieldError] = [:]
        if let error = CRMLogic.checkRequired(form.title) { found["title"] = error }
        // The platform only saves CRM tasks that point at a company or a person.
        if form.record == nil { found["record"] = .required }
        errors = found
        guard found.isEmpty, !busy else { return }
        let original = mode == .create ? nil : current
        if mode != .create, original == nil { return }
        let input = form.input(original: original)
        busy = true
        Task {
            do {
                if let original {
                    current = try await store.updateTask(original.id, input)
                    nav.notify(CRMStrings.tasksUpdatedToast)
                    // Opened as the form (from the task's page): done once saved.
                    if startEditing {
                        onDismiss()
                    } else {
                        mode = .view
                    }
                } else {
                    _ = try await store.createTask(input)
                    nav.notify(CRMStrings.tasksCreatedToast)
                    onDismiss()
                }
            } catch is CancellationError {
                // Nothing to tell: the sheet went away.
            } catch {
                nav.notify(CRMFailure.from(error).text(fallback: original != nil ? CRMStrings.tasksUpdateFailed : CRMStrings.tasksCreateFailed))
            }
            busy = false
        }
    }

    @MainActor
    private func changeStatus(_ next: String) {
        guard let shown = current, next != shown.status, !busy else { return }
        busy = true
        Task {
            do {
                current = try await store.updateTask(shown.id, TaskInput(status: next))
            } catch is CancellationError {
                // Nothing to tell: the sheet went away.
            } catch {
                nav.notify(CRMFailure.from(error).text(fallback: CRMStrings.tasksUpdateFailed))
            }
            busy = false
        }
    }

    @MainActor
    private func delete() {
        guard let shown = current else { return }
        busy = true
        Task {
            do {
                try await store.deleteTask(shown.id)
                nav.notify(CRMStrings.tasksDeletedToast)
                onDismiss()
            } catch is CancellationError {
                // Nothing to tell: the sheet went away.
            } catch {
                nav.notify(CRMFailure.from(error).text(fallback: CRMStrings.tasksDeleteFailed))
            }
            busy = false
        }
    }

    private func openRecord(_ record: RecordRef) {
        onDismiss()
        nav.open(record.kind == .company ? .company(id: record.id, name: record.name) : .person(id: record.id, name: record.name))
    }
}

// MARK: - Details

/// A task's details: each value under its label, the status a button that changes it.
private struct TaskDetails: View {
    let task: CRMTask
    let busy: Bool
    let assigneeNames: ([String]) -> String
    let onStatus: () -> Void
    let onRecord: (RecordRef) -> Void

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                TaskDetailSection(CRMStrings.tasksFieldTitle, tag: "task-detail-title") {
                    Text(task.title)
                        .font(.inter(.callout, weight: .semibold))
                        .foregroundStyle(Tokens.Palette.foreground)
                }
                if let description = task.description {
                    TaskDetailSection(CRMStrings.tasksFieldDescription) {
                        Text(description)
                            .font(.inter(.callout))
                            .foregroundStyle(Tokens.Palette.foreground)
                    }
                }
                TaskDetailSection(CRMStrings.tasksFieldStatus) {
                    statusButton
                }
                if let priority = task.priority {
                    TaskDetailSection(CRMStrings.tasksFieldPriority) {
                        Text(priorityLabel(priority))
                            .font(.inter(.callout))
                            .foregroundStyle(priorityColor(priority))
                    }
                }
                if let record = task.record {
                    TaskDetailSection(CRMStrings.tasksFieldRecord) {
                        Button {
                            onRecord(record)
                        } label: {
                            HStack(spacing: Tokens.Spacing.s) {
                                Text(CRMLogic.text(record.name) ?? CRMStrings.commonUnknown)
                                    .font(.inter(.callout))
                                    .foregroundStyle(Tokens.Palette.link)
                                LucideIcon("lucide-chevron-right")
                                    .font(.system(size: 12, weight: .medium))
                                    .foregroundStyle(Tokens.Palette.mutedForeground)
                                    .accessibilityHidden(true)
                            }
                            .padding(.vertical, 2)
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .tagged("task-detail-record")
                    }
                }
                if CRMLogic.dueDay(task.dueDate) != nil {
                    TaskDetailSection(CRMStrings.tasksFieldDueDate) {
                        TaskIconLine(icon: "lucide-calendar", text: dueLabel(task.dueDate))
                    }
                }
                if let rule = task.`repeat` {
                    TaskDetailSection(CRMStrings.tasksFieldRepeat) {
                        TaskIconLine(icon: "lucide-repeat", text: repeatLabel(rule.frequency))
                    }
                }
                if !task.assignees.isEmpty {
                    TaskDetailSection(CRMStrings.tasksFieldAssignees) {
                        Text(assigneeNames(task.assignees.map(\.id)))
                            .font(.inter(.callout))
                            .foregroundStyle(Tokens.Palette.foreground)
                    }
                }
                if !task.labels.isEmpty {
                    TaskDetailSection(CRMStrings.tasksFieldLabels) {
                        WrapLayout(spacing: 6) {
                            ForEach(Array(task.labels.enumerated()), id: \.offset) { _, label in
                                Text(label)
                                    .font(.inter(.caption))
                                    .foregroundStyle(Tokens.Palette.foreground)
                                    .padding(.horizontal, 10)
                                    .padding(.vertical, 4)
                                    .background(Tokens.Palette.accent, in: RoundedRectangle(cornerRadius: 12))
                            }
                        }
                    }
                }
                TaskDetailSection(CRMStrings.tasksFieldCreated) {
                    Text(WeldDate.parse(task.createdAt)?.formatted(date: .long, time: .omitted) ?? CRMStrings.commonDash)
                        .font(.inter(.callout))
                        .foregroundStyle(Tokens.Palette.foreground)
                }
            }
            .padding(20)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .background(Tokens.Palette.background)
    }

    /// The status in its colour, on a light wash of it; a tap picks another.
    private var statusButton: some View {
        let color = taskStatusColor(task.status)
        let label = taskStatusLabel(task.status)
        return Button(action: onStatus) {
            Text(label)
                .font(.inter(.subheadline, weight: .semibold))
                .foregroundStyle(color)
                .padding(.horizontal, Tokens.Spacing.m)
                .padding(.vertical, Tokens.Spacing.s)
                .background(color.opacity(busy ? 0.07 : 0.12), in: RoundedRectangle(cornerRadius: 6))
        }
        .buttonStyle(.plain)
        .disabled(busy)
        .accessibilityLabel("\(CRMStrings.tasksFieldStatus): \(label)")
        .tagged("task-detail-status")
    }
}

/// One labelled read-only value of the details.
private struct TaskDetailSection<Content: View>: View {
    let label: String
    var tag: String?
    @ViewBuilder var content: () -> Content

    init(_ label: String, tag: String? = nil, @ViewBuilder content: @escaping () -> Content) {
        self.label = label
        self.tag = tag
        self.content = content
    }

    var body: some View {
        if let tag {
            section
                .accessibilityElement(children: .combine)
                .tagged(tag)
        } else {
            section
        }
    }

    private var section: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(label)
                .font(.inter(.subheadline, weight: .medium))
                .foregroundStyle(Tokens.Palette.mutedForeground)
            content()
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.bottom, 20)
    }
}

/// An icon and a line of text: the due date, the repeat.
private struct TaskIconLine: View {
    let icon: String
    let text: String

    var body: some View {
        HStack(spacing: Tokens.Spacing.s) {
            LucideIcon(icon)
                .font(.system(size: 15))
                .accessibilityHidden(true)
            Text(text)
                .font(.inter(.callout))
        }
        .foregroundStyle(Tokens.Palette.foreground)
    }
}
