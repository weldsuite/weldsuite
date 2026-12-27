import SwiftUI
import WeldCore
import WeldUI

// A contact's tasks as WeldCRM shows them: its task row (`TaskItem.swift`)
// and its task sheet's details (`TaskSheet.swift`), copied to the point.
// WeldCRM's form to edit a task stays in WeldCRM.

/// One task row: the checkbox, the title, and a line with its status,
/// priority, company or person, due date, repeat and the first three
/// assignees. Tags `task-row` and `task-toggle`. `showRecord` false leaves
/// out the record (the contact's own page).
struct MeetTaskItem: View {
    let task: PersonTask
    var showRecord = true
    let onToggle: () -> Void
    let onClick: () -> Void

    var body: some View {
        let due = TaskFormat.dueDay(task.dueDate)
        // Strictly before today: a task due today isn't overdue until the day has passed.
        let overdue = due.map { !task.completed && $0 < TaskFormat.today } ?? false
        HStack(alignment: .top, spacing: 10) {
            TaskCheckbox(
                checked: task.completed,
                label: task.completed ? MeetStrings.crmTasksMarkNotDone : MeetStrings.crmTasksMarkDone,
                onToggle: onToggle
            )
            Button(action: onClick) {
                VStack(alignment: .leading, spacing: 6) {
                    Text(task.title)
                        .font(.inter(.subheadline, weight: .medium))
                        .strikethrough(task.completed)
                        .foregroundStyle(Tokens.Palette.foreground)
                        .lineLimit(1)
                        .opacity(task.completed ? 0.5 : 1)
                    TaskWrapLayout(spacing: 6) {
                        StatusBadge(TaskFormat.statusLabel(task.status), color: TaskFormat.statusColor(task.status))
                            .lineLimit(1)
                        if let priority = task.priority {
                            TaskMetaItem(systemImage: "flag", text: TaskFormat.priorityLabel(priority), color: TaskFormat.priorityColor(priority))
                        }
                        if showRecord, let recordName = task.record?.name, !recordName.isEmpty {
                            Text(recordName)
                                .font(.inter(.caption2))
                                .foregroundStyle(Tokens.Palette.mutedForeground)
                                .lineLimit(1)
                                .frame(maxWidth: 180, alignment: .leading)
                        }
                        if due != nil {
                            TaskMetaItem(
                                systemImage: "calendar",
                                text: TaskFormat.dueLabel(task.dueDate),
                                color: overdue ? Tokens.Status.danger : Tokens.Palette.mutedForeground
                            )
                        }
                        if let rule = task.repeatFrequency {
                            Image(systemName: "repeat")
                                .font(.system(size: 11))
                                .foregroundStyle(Tokens.Palette.mutedForeground)
                                .accessibilityLabel(TaskFormat.repeatLabel(rule))
                        }
                        ForEach(task.assignees.prefix(3)) { person in
                            Text(AvatarView.initials(of: person.name))
                                .font(.inter(size: 8, weight: .semibold))
                                .foregroundStyle(Tokens.Palette.mutedForeground)
                                .frame(width: 20, height: 20)
                                .background(Tokens.Palette.accent, in: RoundedRectangle(cornerRadius: 4))
                                .accessibilityLabel(person.name)
                        }
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
        }
        .padding(.vertical, 10)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("task-row")
        .listRowInsets(EdgeInsets(top: 0, leading: Tokens.Spacing.l, bottom: 0, trailing: Tokens.Spacing.l))
        .listRowBackground(Tokens.Palette.background)
        .listRowSeparator(.hidden)
    }
}

/// The task's checkbox, with a touch area larger than the box (tag `task-toggle`).
private struct TaskCheckbox: View {
    let checked: Bool
    let label: String
    let onToggle: () -> Void

    var body: some View {
        Button(action: onToggle) {
            ZStack {
                RoundedRectangle(cornerRadius: 5)
                    .fill(checked ? Tokens.Palette.primary : Color.clear)
                RoundedRectangle(cornerRadius: 5)
                    .strokeBorder(checked ? Tokens.Palette.primary : Tokens.Palette.input, lineWidth: 1.25)
                if checked {
                    Image(systemName: "checkmark")
                        .font(.system(size: 12, weight: .bold))
                        .foregroundStyle(Tokens.Palette.primaryForeground)
                }
            }
            .frame(width: 20, height: 20)
            .frame(width: 28, height: 28, alignment: .topLeading)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
        .accessibilityAddTraits(checked ? .isSelected : [])
        .accessibilityIdentifier("task-toggle")
    }
}

/// A small icon and a short text in one colour: the priority, the due date.
private struct TaskMetaItem: View {
    let systemImage: String
    let text: String
    let color: Color

    var body: some View {
        HStack(spacing: 3) {
            Image(systemName: systemImage)
                .font(.system(size: 11))
                .accessibilityHidden(true)
            Text(text)
                .font(.inter(.caption2))
                .lineLimit(1)
        }
        .foregroundStyle(color)
    }
}

// MARK: - The task sheet

/// WeldCRM's task sheet as it opens on a task: its details, Close, delete,
/// and the status a button that changes it. Tags `task-sheet`,
/// `task-close`, `task-delete` and the details' `task-detail-*`.
struct MeetTaskSheet: View {
    let model: PersonTabsModel
    let onOpenRecord: (TaskRecordRef) -> Void

    @Environment(\.dismiss) private var dismiss
    @Environment(Toaster.self) private var toaster
    @State private var current: PersonTask
    @State private var busy = false
    @State private var choosingStatus = false
    @State private var confirmingDelete = false

    init(model: PersonTabsModel, task: PersonTask, onOpenRecord: @escaping (TaskRecordRef) -> Void) {
        self.model = model
        self.onOpenRecord = onOpenRecord
        _current = State(initialValue: task)
    }

    var body: some View {
        NavigationStack {
            TaskDetails(
                task: current,
                busy: busy,
                onStatus: { choosingStatus = true },
                onRecord: { record in
                    dismiss()
                    onOpenRecord(record)
                }
            )
            .navigationTitle(MeetStrings.crmTasksDetailsTitle)
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("task-sheet")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(MeetStrings.crmTasksClose) { dismiss() }
                        .accessibilityIdentifier("task-close")
                }
                ToolbarItemGroup(placement: .topBarTrailing) {
                    Button {
                        confirmingDelete = true
                    } label: {
                        Image(systemName: "trash")
                            .foregroundStyle(Tokens.Status.danger)
                    }
                    .accessibilityLabel(MeetStrings.crmTasksDeleteTask)
                    .accessibilityIdentifier("task-delete")
                }
            }
        }
        .sheet(isPresented: $choosingStatus) {
            TaskOptionSheet(
                MeetStrings.crmTasksFieldStatus,
                options: TaskFormat.statuses.map { TaskOption(value: $0, label: TaskFormat.statusLabel($0), color: TaskFormat.statusColor($0)) },
                selected: [current.status]
            ) { value in
                choosingStatus = false
                if let value { changeStatus(value) }
            }
        }
        .alert(MeetStrings.crmTasksDeleteTitle, isPresented: $confirmingDelete) {
            Button(MeetStrings.crmTasksCancel, role: .cancel) {}
                .accessibilityIdentifier("cancel")
            Button(MeetStrings.crmTasksDelete, role: .destructive) { delete() }
                .accessibilityIdentifier("confirm")
        } message: {
            Text(MeetStrings.crmTasksDeleteMessage(title: current.title))
        }
    }

    private func changeStatus(_ next: String) {
        guard next != current.status, !busy else { return }
        busy = true
        Task {
            if let updated = await model.setStatus(current, next) {
                current = updated
            } else {
                toaster.show(MeetStrings.crmTasksUpdateFailed)
            }
            busy = false
        }
    }

    private func delete() {
        busy = true
        Task {
            if await model.delete(current) {
                toaster.show(MeetStrings.crmTasksDeletedToast)
                dismiss()
            } else {
                toaster.show(MeetStrings.crmTasksDeleteFailed)
            }
            busy = false
        }
    }
}

/// A task's details: each value under its label, the status a button that changes it.
private struct TaskDetails: View {
    let task: PersonTask
    let busy: Bool
    let onStatus: () -> Void
    let onRecord: (TaskRecordRef) -> Void

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                TaskDetailSection(MeetStrings.crmTasksFieldTitle, tag: "task-detail-title") {
                    Text(task.title)
                        .font(.inter(.callout, weight: .semibold))
                        .foregroundStyle(Tokens.Palette.foreground)
                }
                if let description = task.description {
                    TaskDetailSection(MeetStrings.crmTasksFieldDescription) {
                        Text(description)
                            .font(.inter(.callout))
                            .foregroundStyle(Tokens.Palette.foreground)
                    }
                }
                TaskDetailSection(MeetStrings.crmTasksFieldStatus) {
                    statusButton
                }
                if let priority = task.priority {
                    TaskDetailSection(MeetStrings.crmTasksFieldPriority) {
                        Text(TaskFormat.priorityLabel(priority))
                            .font(.inter(.callout))
                            .foregroundStyle(TaskFormat.priorityColor(priority))
                    }
                }
                if let record = task.record {
                    TaskDetailSection(MeetStrings.crmTasksFieldRecord) {
                        Button {
                            onRecord(record)
                        } label: {
                            HStack(spacing: Tokens.Spacing.s) {
                                Text(record.name ?? MeetStrings.crmTasksUnknown)
                                    .font(.inter(.callout))
                                    .foregroundStyle(Tokens.Palette.link)
                                Image(systemName: "chevron.right")
                                    .font(.system(size: 12, weight: .medium))
                                    .foregroundStyle(Tokens.Palette.mutedForeground)
                                    .accessibilityHidden(true)
                            }
                            .padding(.vertical, 2)
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .accessibilityIdentifier("task-detail-record")
                    }
                }
                if TaskFormat.dueDay(task.dueDate) != nil {
                    TaskDetailSection(MeetStrings.crmTasksFieldDueDate) {
                        TaskIconLine(systemImage: "calendar", text: TaskFormat.dueLabel(task.dueDate))
                    }
                }
                if let rule = task.repeatFrequency {
                    TaskDetailSection(MeetStrings.crmTasksFieldRepeat) {
                        TaskIconLine(systemImage: "repeat", text: TaskFormat.repeatLabel(rule))
                    }
                }
                if !task.assignees.isEmpty {
                    TaskDetailSection(MeetStrings.crmTasksFieldAssignees) {
                        Text(task.assignees.map { $0.name.isEmpty ? MeetStrings.crmTasksUnknown : $0.name }.joined(separator: ", "))
                            .font(.inter(.callout))
                            .foregroundStyle(Tokens.Palette.foreground)
                    }
                }
                if !task.labels.isEmpty {
                    TaskDetailSection(MeetStrings.crmTasksFieldLabels) {
                        TaskWrapLayout(spacing: 6) {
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
                TaskDetailSection(MeetStrings.crmTasksFieldCreated) {
                    Text(task.createdAt?.formatted(date: .long, time: .omitted) ?? MeetStrings.peopleEmptyValue)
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
        let color = TaskFormat.statusColor(task.status)
        let label = TaskFormat.statusLabel(task.status)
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
        .accessibilityLabel("\(MeetStrings.crmTasksFieldStatus): \(label)")
        .accessibilityIdentifier("task-detail-status")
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
                .accessibilityIdentifier(tag)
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
    let systemImage: String
    let text: String

    var body: some View {
        HStack(spacing: Tokens.Spacing.s) {
            Image(systemName: systemImage)
                .font(.system(size: 15))
                .accessibilityHidden(true)
            Text(text)
                .font(.inter(.callout))
        }
        .foregroundStyle(Tokens.Palette.foreground)
    }
}

// MARK: - The status picker (WeldCRM's `OptionSheet`)

private struct TaskOption: Identifiable, Hashable {
    let value: String
    let label: String
    var color: Color?

    var id: String { value }
}

/// A list of options in a sheet, a check on the chosen one. Rows are
/// tagged `option-<value>`.
private struct TaskOptionSheet: View {
    let title: String
    let options: [TaskOption]
    let selected: Set<String>
    let onSelect: (String?) -> Void

    @Environment(\.dismiss) private var dismiss

    init(_ title: String, options: [TaskOption], selected: Set<String>, onSelect: @escaping (String?) -> Void) {
        self.title = title
        self.options = options
        self.selected = selected
        self.onSelect = onSelect
    }

    var body: some View {
        NavigationStack {
            List {
                ForEach(options) { option in
                    Button {
                        onSelect(option.value)
                    } label: {
                        HStack(spacing: Tokens.Spacing.m) {
                            if let color = option.color {
                                Circle()
                                    .fill(color)
                                    .frame(width: 8, height: 8)
                                    .accessibilityHidden(true)
                            }
                            Text(option.label)
                                .font(.inter(.body))
                                .foregroundStyle(Tokens.Palette.foreground)
                                .lineLimit(1)
                            Spacer(minLength: 0)
                            if selected.contains(option.value) {
                                Image(systemName: "checkmark")
                                    .font(.system(size: 14, weight: .semibold))
                                    .foregroundStyle(Tokens.Palette.ink)
                            }
                        }
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityAddTraits(selected.contains(option.value) ? .isSelected : [])
                    .accessibilityIdentifier("option-\(option.value)")
                    .listRowInsets(EdgeInsets(top: Tokens.Spacing.m, leading: Tokens.Spacing.l, bottom: Tokens.Spacing.m, trailing: Tokens.Spacing.l))
                    .listRowBackground(Tokens.Palette.background)
                    .listRowSeparatorTint(Tokens.Palette.border)
                }
            }
            .listStyle(.plain)
            .scrollContentBackground(.hidden)
            .background(Tokens.Palette.background)
            .navigationTitle(title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button(MeetStrings.crmTasksDone) { dismiss() }
                }
            }
        }
        .presentationDetents([.medium, .large])
    }
}

// MARK: - Layout and labels

/// Chips that wrap onto the next line, each centred in its line (WeldCRM's `WrapLayout`).
private struct TaskWrapLayout: Layout {
    var spacing: CGFloat = 6

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let rows = arrange(width: proposal.width ?? .infinity, subviews: subviews)
        let width = rows.map(\.width).max() ?? 0
        let height = rows.map(\.height).reduce(0, +) + spacing * CGFloat(max(rows.count - 1, 0))
        return CGSize(width: width, height: height)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        var y = bounds.minY
        for row in arrange(width: bounds.width, subviews: subviews) {
            var x = bounds.minX
            for index in row.indices {
                let size = subviews[index].sizeThatFits(.unspecified)
                subviews[index].place(at: CGPoint(x: x, y: y + (row.height - size.height) / 2), proposal: ProposedViewSize(size))
                x += size.width + spacing
            }
            y += row.height + spacing
        }
    }

    private struct Row {
        var indices: [Int] = []
        var width: CGFloat = 0
        var height: CGFloat = 0
    }

    private func arrange(width: CGFloat, subviews: Subviews) -> [Row] {
        var rows: [Row] = []
        var current = Row()
        for index in subviews.indices {
            let size = subviews[index].sizeThatFits(.unspecified)
            let needed = current.indices.isEmpty ? size.width : current.width + spacing + size.width
            if !current.indices.isEmpty, needed > width {
                rows.append(current)
                current = Row()
            }
            current.width = current.indices.isEmpty ? size.width : current.width + spacing + size.width
            current.height = max(current.height, size.height)
            current.indices.append(index)
        }
        if !current.indices.isEmpty { rows.append(current) }
        return rows
    }
}

/// WeldCRM's words and colours for a task (`Format.swift`, `CRMLogic`).
enum TaskFormat {
    static let statuses = ["backlog", "todo", "in_progress", "review", "testing", "done", "cancelled"]

    static func statusLabel(_ status: String) -> String {
        switch status {
        case "backlog": MeetStrings.crmTasksStatusBacklog
        case "in_progress": MeetStrings.crmTasksStatusInProgress
        case "review": MeetStrings.crmTasksStatusReview
        case "testing": MeetStrings.crmTasksStatusTesting
        case "done": MeetStrings.crmTasksStatusDone
        case "cancelled": MeetStrings.crmTasksStatusCancelled
        default: MeetStrings.crmTasksStatusTodo
        }
    }

    /// A task status's colour, as the platform's task board.
    static func statusColor(_ status: String) -> Color {
        switch status {
        case "backlog": rgb(0x9CA3AF)
        case "in_progress": rgb(0x3B82F6)
        case "review": rgb(0xA855F7)
        case "testing": rgb(0xF59E0B)
        case "done": rgb(0x10B981)
        case "cancelled": rgb(0xEF4444)
        default: rgb(0x6B7280)
        }
    }

    static func priorityLabel(_ priority: String) -> String {
        switch priority {
        case "low": MeetStrings.crmTasksPriorityLow
        case "medium": MeetStrings.crmTasksPriorityMedium
        case "high": MeetStrings.crmTasksPriorityHigh
        case "urgent": MeetStrings.crmTasksPriorityUrgent
        default: priority
        }
    }

    static func priorityColor(_ priority: String) -> Color {
        switch priority {
        case "medium": rgb(0x3B82F6)
        case "high": rgb(0xF97316)
        case "urgent": rgb(0xEF4444)
        default: rgb(0x6B7280)
        }
    }

    static func repeatLabel(_ frequency: String) -> String {
        switch frequency {
        case "daily": MeetStrings.crmTasksRepeatDaily
        case "weekly": MeetStrings.crmTasksRepeatWeekly
        case "biweekly": MeetStrings.crmTasksRepeatBiweekly
        case "monthly": MeetStrings.crmTasksRepeatMonthly
        case "yearly": MeetStrings.crmTasksRepeatYearly
        default: MeetStrings.crmTasksRepeatCustom
        }
    }

    /// Today in the workspace's time zone, as `dueDay` gives a day.
    static var today: Date {
        midnight(of: Date(), in: .workspace)
    }

    /// The day a due date falls on in the workspace's time zone, as its
    /// midnight on the phone's calendar: `2026-12-18` as that day, a
    /// timestamp at UTC midnight (a day sent without a time) as that day.
    static func dueDay(_ value: String?, calendar: Calendar = .workspace) -> Date? {
        guard let value = value?.trimmingCharacters(in: .whitespaces), !value.isEmpty else { return nil }
        if value.count == 10 {
            let parts = value.split(separator: "-").compactMap { Int($0) }
            guard parts.count == 3 else { return nil }
            return Calendar.current.date(from: DateComponents(year: parts[0], month: parts[1], day: parts[2]))
        }
        return WeldDate.parse(value).map { midnight(of: $0, in: WorkspaceClock.calendar(forDayOf: $0, otherwise: calendar)) }
    }

    /// The day `moment` falls on in `calendar`, as its midnight on the phone's.
    private static func midnight(of moment: Date, in calendar: Calendar) -> Date {
        var gregorian = Calendar(identifier: .gregorian)
        gregorian.timeZone = calendar.timeZone
        let day = gregorian.dateComponents([.year, .month, .day], from: moment)
        gregorian.timeZone = .current
        return gregorian.date(from: day) ?? moment
    }

    /// "Today", "Tomorrow" or the short date: a task's due date.
    static func dueLabel(_ value: String?) -> String {
        guard let day = dueDay(value) else { return "" }
        let today = self.today
        if day == today { return MeetStrings.crmTasksToday }
        if let tomorrow = Calendar.current.date(byAdding: .day, value: 1, to: today), day == tomorrow { return MeetStrings.crmTasksTomorrow }
        return day.formatted(.dateTime.day().month(.abbreviated))
    }

    private static func rgb(_ value: UInt32) -> Color {
        Color(light: value, dark: value)
    }
}
