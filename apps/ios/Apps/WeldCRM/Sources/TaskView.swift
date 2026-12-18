import SwiftUI
import WeldCore
import WeldUI

// A task as the platform's task panel draws it (`task-panel.tsx`,
// `task-detail-content.tsx`), on the same page as a company's or a person's
// (`RecordView`): the checkbox and the title in the bar, the ⋮ menu (edit,
// duplicate, delete), the Details and History tabs, and the task chat (the
// platform's chat sidebar) as the last tab. Details is the description, then
// the panel's property rows in its order: number, status, priority, due date,
// assignees, the company or person, labels and repeat.

/// The page's tabs: the platform's Details and History, then the task chat.
private let taskTabs = ["details", "history", "chat"]

private func taskTabIcon(_ key: String) -> String {
    switch key {
    case "history": return "lucide-history"
    case "chat": return "lucide-message-circle"
    default: return "lucide-chart-no-axes-gantt"
    }
}

private func taskTabLabel(_ key: String) -> String {
    switch key {
    case "history": return CRMStrings.tasksHistory
    case "chat": return CRMStrings.recordsTabsChat
    default: return CRMStrings.recordsTabsDetails
    }
}

/// The value a Details row changes in place, as the panel's popovers do.
private enum TaskPagePicker: String, Identifiable {
    case status
    case priority
    case dueDate
    case assignees
    case repeatRule

    var id: String { rawValue }
}

/// A task's page. Tags `task-page`, `task-title`, `task-check`,
/// `task-actions`, `task-edit`, `task-duplicate`, `task-delete` and the rows'
/// `task-detail-*`.
struct TaskView: View {
    let store: CRMStore
    let id: String
    let title: String?
    let nav: CRMNav

    @State private var loader = Loader<CRMTask>()
    /// The task as the last write here left it, until the next load has it too.
    @State private var saved: CRMTask?
    @State private var activeTab = "details"
    @State private var picker: TaskPagePicker?
    @State private var editing = false
    @State private var confirmDelete = false
    @State private var refreshTick = 0

    private var task: CRMTask? { saved ?? loader.data }

    private var entity: EntityRef { EntityRef(type: "task", id: id) }

    private var displayTitle: String {
        if let shown = task?.title, !shown.trimmed.isEmpty { return shown }
        return title ?? CRMStrings.tasksDetailsTitle
    }

    var body: some View {
        content
            .accessibilityElement(children: .contain)
            .tagged("task-page")
            .navigationTitle("")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                identityItem
                if let task {
                    ToolbarItemGroup(placement: .topBarTrailing) {
                        actions(task)
                    }
                }
            }
            .loads(loader, store: store, id: AnyHashable("task:\(id)")) { [store, id] in
                try await store.task(id)
            }
            // A fresh load has the write too: from here on it speaks for the task.
            .onChange(of: loader.data) { _, _ in saved = nil }
            .sheet(item: $picker) { which in
                if let task { pickerSheet(which, task) }
            }
            .sheet(isPresented: $editing) {
                if let task {
                    TaskSheet(
                        store: store,
                        userId: nil,
                        task: task,
                        startEditing: true,
                        defaultRecord: task.record,
                        onDismiss: { editing = false },
                        nav: nav
                    )
                }
            }
            .confirmDialog(
                CRMStrings.tasksDeleteTitle,
                isPresented: $confirmDelete,
                message: CRMStrings.tasksDeleteMessage(title: displayTitle),
                confirm: CRMStrings.commonDelete,
                destructive: true
            ) {
                remove()
            }
    }

    @ViewBuilder
    private var content: some View {
        if let task {
            readView(task)
        } else if loader.state.error != nil {
            LoadErrorView(error: loader.state.error) { loader.retry() }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .background(Tokens.Palette.background)
        } else {
            ProgressView()
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .background(Tokens.Palette.background)
        }
    }

    private func readView(_ task: CRMTask) -> some View {
        let tabs = ScrollTabs(
            taskTabs.map { Choice($0, taskTabLabel($0), icon: taskTabIcon($0)) },
            active: activeTab
        ) { activeTab = $0 }
        return List {
            switch activeTab {
            case "history":
                AuditPanel(store: store, entity: entity, refreshTick: refreshTick, tabs: tabs)
            case "chat":
                ChatPanel(store: store, entity: entity, refreshTick: refreshTick, tabs: tabs, nav: nav)
            default:
                Section {
                    TaskPropertiesView(
                        task: task,
                        onPick: { picker = $0 },
                        onEdit: { editing = true },
                        onOpenRecord: { open($0) }
                    )
                    .crmRow(insets: EdgeInsets())
                    .listRowSeparator(.hidden)
                } header: {
                    RecordTabsHeader(tabs: tabs)
                }
            }
        }
        .crmList()
        // As the record page: at the top the tabs sit where they pin, under the bar's buttons.
        .contentMargins(.top, -1, for: .scrollContent)
        .contentMargins(.bottom, 40, for: .scrollContent)
        .refreshable {
            refreshTick += 1
            await loader.refresh()
        }
    }

    // MARK: Header

    /// The panel's header beside the back button: the checkbox in a glass
    /// circle the size of the back button's (where a record has its avatar),
    /// the title beside it on up to two lines.
    @ToolbarContentBuilder
    private var identityItem: some ToolbarContent {
        if #available(iOS 26.0, *) {
            ToolbarItem(placement: .topBarLeading) { identity }
                .sharedBackgroundVisibility(.hidden)
        } else {
            ToolbarItem(placement: .topBarLeading) { identity }
        }
    }

    private var identity: some View {
        let done = task?.completed ?? false
        // As wide as the bar allows beside the ⋮ button (any wider and it folds
        // the bar into its overflow menu); a long title shrinks a little first.
        return RecordNameWidth(cap: 250) {
            HStack(spacing: Tokens.Spacing.s) {
                Button(action: toggle) {
                    TaskBarCheckbox(checked: done)
                        .frame(width: 44, height: 44)
                        .avatarGlass()
                }
                .buttonStyle(.plain)
                .disabled(task == nil)
                .accessibilityLabel(done ? CRMStrings.tasksMarkNotDone : CRMStrings.tasksMarkDone)
                .accessibilityAddTraits(done ? .isSelected : [])
                .tagged("task-check")
                Text(displayTitle)
                    .font(.inter(size: 15, weight: .semibold))
                    .strikethrough(done)
                    .foregroundStyle(done ? Tokens.Palette.mutedForeground : Tokens.Palette.foreground)
                    .lineLimit(2)
                    .minimumScaleFactor(0.9)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityAddTraits(.isHeader)
                    .tagged("task-title")
            }
        }
    }

    /// One glass ⋮ button, the panel's menu: edit, duplicate, delete.
    private func actions(_ task: CRMTask) -> some View {
        Menu {
            Button {
                editing = true
            } label: {
                Label(CRMStrings.tasksEditTask, image: "lucide-pencil")
            }
            .tagged("task-edit")
            Button {
                duplicate(task)
            } label: {
                Label(CRMStrings.tasksDuplicate, image: "lucide-copy")
            }
            .tagged("task-duplicate")
            Divider()
            Button(role: .destructive) {
                confirmDelete = true
            } label: {
                Label(CRMStrings.tasksDeleteTask, image: "lucide-trash-2")
            }
            .tagged("task-delete")
        } label: {
            LucideIcon("lucide-ellipsis-vertical")
        }
        .accessibilityLabel(CRMStrings.recordsPanelMoreActions)
        .tagged("task-actions")
    }

    // MARK: Pickers

    @ViewBuilder
    private func pickerSheet(_ which: TaskPagePicker, _ task: CRMTask) -> some View {
        switch which {
        case .status:
            OptionSheet(
                CRMStrings.tasksFieldStatus,
                options: CRMLogic.taskStatuses.map { SheetOption(value: $0, label: taskStatusLabel($0), color: taskStatusColor($0)) },
                selected: [CRMLogic.normalizeTaskStatus(task.status)]
            ) { value in
                picker = nil
                guard let value, value != task.status else { return }
                save(TaskInput(status: value))
            }
        case .priority:
            OptionSheet(
                CRMStrings.tasksFieldPriority,
                options: CRMLogic.taskPriorities.map { SheetOption(value: $0, label: priorityLabel($0), color: priorityColor($0)) },
                selected: Set([task.priority].compactMap { $0 })
            ) { value in
                picker = nil
                // The server can't clear a priority once set.
                guard let value, value != task.priority else { return }
                save(TaskInput(priority: value))
            }
        case .dueDate:
            DayPickerSheet(title: CRMStrings.tasksFieldDueDate, initial: CRMLogic.dueDay(task.dueDate) ?? .today) { day in
                save(TaskInput(dueDate: Change(CRMLogic.dueDateString(day))))
            }
        case .assignees:
            MemberPickerSheet(
                store: store,
                title: CRMStrings.tasksFieldAssignees,
                selected: Set(task.assignees.map(\.id)),
                multiple: true
            ) { ids in
                guard Set(ids) != Set(task.assignees.map(\.id)) else { return }
                save(TaskInput(assigneeIds: Change(ids)))
            }
        case .repeatRule:
            OptionSheet(
                CRMStrings.tasksFieldRepeat,
                options: CRMLogic.repeatFrequencies.map { SheetOption(value: $0, label: repeatLabel($0)) },
                selected: Set([task.`repeat`?.frequency].compactMap { $0 }),
                allowNone: true
            ) { value in
                picker = nil
                guard value != task.`repeat`?.frequency else { return }
                save(TaskInput(repeat: Change(CRMLogic.repeatInput(frequency: value, original: task.`repeat`))))
            }
        }
    }

    // MARK: Actions

    /// Ticks the task off, or opens it again, at once; the write follows.
    private func toggle() {
        guard let shown = task else { return }
        let next = shown.completed ? "todo" : "done"
        saved = TaskItem.marked(shown, status: next)
        save(TaskInput(status: next), undo: shown)
    }

    /// Writes `input`; `undo` is what the page showed before an optimistic change.
    private func save(_ input: TaskInput, undo: CRMTask? = nil) {
        Task {
            do {
                saved = try await store.updateTask(id, input)
            } catch is CancellationError {
                // Nothing to tell: the page went away.
            } catch {
                if undo != nil { saved = nil }
                nav.notify(CRMFailure.from(error).text(fallback: CRMStrings.tasksUpdateFailed))
            }
        }
    }

    /// A copy of the task beside it, "(copy)" after its title, as the panel's Duplicate.
    private func duplicate(_ task: CRMTask) {
        let input = TaskInput(
            title: CRMStrings.tasksCopyTitle(title: task.title),
            description: Change(task.description),
            status: CRMLogic.normalizeTaskStatus(task.status),
            priority: task.priority,
            dueDate: Change(task.dueDate),
            labels: task.labels,
            repeat: Change(task.`repeat`),
            assigneeIds: Change(task.assignees.map(\.id)),
            record: Change(task.record)
        )
        Task {
            do {
                _ = try await store.createTask(input)
                nav.notify(CRMStrings.tasksDuplicatedToast)
            } catch is CancellationError {
                // Nothing to tell: the page went away.
            } catch {
                nav.notify(CRMFailure.from(error).text(fallback: CRMStrings.tasksDuplicateFailed))
            }
        }
    }

    private func remove() {
        Task {
            do {
                try await store.deleteTask(id)
                nav.notify(CRMStrings.tasksDeletedToast)
                nav.back()
            } catch is CancellationError {
                // Nothing to tell: the page went away.
            } catch {
                nav.notify(CRMFailure.from(error).text(fallback: CRMStrings.tasksDeleteFailed))
            }
        }
    }

    private func open(_ record: RecordRef) {
        nav.open(record.kind == .company ? .company(id: record.id, name: record.name) : .person(id: record.id, name: record.name))
    }
}

/// The bar's checkbox, the panel's: a rounded square, filled and ticked when done.
private struct TaskBarCheckbox: View {
    let checked: Bool

    var body: some View {
        ZStack {
            RoundedRectangle(cornerRadius: 6, style: .continuous)
                .fill(checked ? Tokens.Palette.primary : Color.clear)
            RoundedRectangle(cornerRadius: 6, style: .continuous)
                .strokeBorder(checked ? Tokens.Palette.primary : Tokens.Palette.mutedForeground.opacity(0.6), lineWidth: 1.5)
            if checked {
                LucideIcon("lucide-check")
                    .font(.system(size: 13, weight: .bold))
                    .foregroundStyle(Tokens.Palette.primaryForeground)
            }
        }
        .frame(width: 20, height: 20)
    }
}

// MARK: - Details

/// The Details tab: the description, then the panel's rows. A row's tap
/// changes its value in a sheet (status, priority, due date, assignees,
/// repeat), opens the company or person, or edits the task (description,
/// labels).
private struct TaskPropertiesView: View {
    let task: CRMTask
    let onPick: (TaskPagePicker) -> Void
    let onEdit: () -> Void
    let onOpenRecord: (RecordRef) -> Void

    var body: some View {
        let due = CRMLogic.dueDay(task.dueDate)
        let overdue = due.map { !task.completed && $0 < Day.today } ?? false
        let status = CRMLogic.normalizeTaskStatus(task.status)
        VStack(alignment: .leading, spacing: 4) {
            description
            if let number = task.number {
                PropertyRow(icon: "lucide-hash", label: CRMStrings.tasksFieldNumber, tag: "task-detail-number", onTap: {}) {
                    Text(verbatim: "#\(number)")
                        .font(.system(size: 12, weight: .medium, design: .monospaced))
                        .foregroundStyle(Tokens.Palette.mutedForeground)
                        .padding(.horizontal, 6)
                        .frame(height: 20)
                        .overlay(RoundedRectangle(cornerRadius: 5).strokeBorder(Tokens.Palette.border, lineWidth: 1))
                }
            }
            PropertyRow(icon: "lucide-circle-dot", label: CRMStrings.tasksFieldStatus, tag: "task-detail-status", onTap: { onPick(.status) }) {
                Pill(taskStatusLabel(status), color: taskStatusColor(status))
            }
            PropertyRow(icon: "lucide-flag", label: CRMStrings.tasksFieldPriority, tag: "task-detail-priority", onTap: { onPick(.priority) }) {
                if let priority = task.priority {
                    HStack(spacing: 6) {
                        LucideIcon("lucide-flag")
                            .font(.system(size: 14))
                            .accessibilityHidden(true)
                        Text(priorityLabel(priority))
                            .font(.inter(size: 14))
                    }
                    .foregroundStyle(priorityColor(priority))
                } else {
                    placeholder(CRMStrings.tasksFieldPriority)
                }
            }
            PropertyRow(icon: "lucide-calendar", label: CRMStrings.tasksFieldDueDate, tag: "task-detail-due-date", onTap: { onPick(.dueDate) }) {
                if let due {
                    Text(dayText(due))
                        .font(.inter(size: 14))
                        .monospacedDigit()
                        .foregroundStyle(overdue ? Tokens.Status.danger : Tokens.Palette.foreground)
                } else {
                    placeholder(CRMStrings.tasksFieldDueDate)
                }
            }
            PropertyRow(icon: "lucide-users", label: CRMStrings.tasksAssigneesLabel, tag: "task-detail-assignees", onTap: { onPick(.assignees) }) {
                if task.assignees.isEmpty {
                    placeholder(CRMStrings.tasksFieldAssignees)
                } else {
                    VStack(alignment: .leading, spacing: 4) {
                        ForEach(task.assignees) { person in
                            HStack(spacing: 6) {
                                TableAvatar(initials: AvatarView.initials(of: person.name), size: 18)
                                Text(person.name)
                                    .font(.inter(size: 14))
                                    .foregroundStyle(Tokens.Palette.foreground)
                                    .lineLimit(1)
                            }
                        }
                    }
                    .padding(.vertical, 6)
                }
            }
            recordRow
            PropertyRow(icon: "lucide-tag", label: CRMStrings.tasksFieldLabels, tag: "task-detail-labels", onTap: onEdit) {
                if task.labels.isEmpty {
                    placeholder(CRMStrings.tasksFieldLabels)
                } else {
                    FlowTags(tags: task.labels)
                }
            }
            PropertyRow(icon: "lucide-repeat", label: CRMStrings.tasksFieldRepeat, tag: "task-detail-repeat", onTap: { onPick(.repeatRule) }) {
                if let rule = task.`repeat` {
                    Text(repeatLabel(rule.frequency))
                        .font(.inter(size: 14))
                        .foregroundStyle(Tokens.Palette.foreground)
                } else {
                    placeholder(CRMStrings.tasksFieldRepeat)
                }
            }
        }
        .padding(.horizontal, Tokens.Spacing.l)
        .padding(.vertical, Tokens.Spacing.l)
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    /// The description over the rows, as the panel shows it under the title; a tap edits it.
    private var description: some View {
        let text = task.description?.trimmed ?? ""
        return Button(action: onEdit) {
            Group {
                if text.isEmpty {
                    placeholder(CRMStrings.tasksFieldDescription)
                } else {
                    Text(text)
                        .font(.inter(size: 14))
                        .foregroundStyle(Tokens.Palette.foreground)
                        .multilineTextAlignment(.leading)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.vertical, 6)
            .contentShape(Rectangle())
        }
        .buttonStyle(PropertyRowStyle())
        .padding(.bottom, 8)
        .tagged("task-detail-description")
    }

    /// The company or person the task is about; a tap opens it.
    @ViewBuilder
    private var recordRow: some View {
        if let record = task.record {
            let name = record.name ?? ""
            PropertyRow(
                icon: record.kind == .company ? "lucide-building" : "lucide-user",
                label: record.kind == .company ? CRMStrings.companyTitle : CRMStrings.personTitle,
                tag: "task-detail-record",
                onTap: { onOpenRecord(record) }
            ) {
                HStack(spacing: 6) {
                    TableAvatar(
                        initials: record.kind == .company ? String(name.prefix(1)).uppercased() : AvatarView.initials(of: name),
                        size: 18
                    )
                    Text(name)
                        .font(.inter(size: 14))
                        .foregroundStyle(Tokens.Palette.primary)
                        .lineLimit(1)
                }
            }
        } else {
            PropertyRow(icon: "lucide-building", label: CRMStrings.tasksFieldRecord, tag: "task-detail-record", onTap: onEdit) {
                placeholder(CRMStrings.tasksFieldRecord)
            }
        }
    }

    private func placeholder(_ label: String) -> some View {
        Text(CRMStrings.recordsPanelSetField(label: label))
            .font(.inter(size: 14))
            .foregroundStyle(Tokens.Palette.mutedForeground.opacity(0.7))
            .lineLimit(1)
    }
}
