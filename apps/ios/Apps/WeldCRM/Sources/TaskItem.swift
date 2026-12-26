import SwiftUI
import WeldCore
import WeldUI

// One task row: `ui/TaskItem.kt` in the Android app.

/// One task row: the checkbox; the title with its due date on the right (red
/// once overdue); under it the priority (flag and name), whether it repeats,
/// and the company or person, with the status as a chip on the right when
/// the task is under way (not to do, not done). Rows are split by hairlines.
/// Tags `task-row` and `task-toggle`. `showRecord` false on a record's own
/// Tasks tab, where the assignees take the record's place. A row of a
/// `List`; `inset` is its side margin (Home's is wider).
struct TaskItem: View {
    let task: CRMTask
    var showRecord = true
    let onToggle: () -> Void
    let onClick: () -> Void
    var inset: CGFloat = Tokens.Spacing.l

    init(task: CRMTask, showRecord: Bool = true, onToggle: @escaping () -> Void, onClick: @escaping () -> Void, inset: CGFloat = Tokens.Spacing.l) {
        self.task = task
        self.showRecord = showRecord
        self.onToggle = onToggle
        self.onClick = onClick
        self.inset = inset
    }

    var body: some View {
        let due = CRMLogic.dueDay(task.dueDate)
        // Strictly before today: a task due today isn't overdue until the day has passed.
        let overdue = due.map { !task.completed && $0 < Day.workspaceToday } ?? false
        let status = CRMLogic.normalizeTaskStatus(task.status)
        let showStatus = !task.completed && status != "todo" && status != "done"
        let who = showRecord
            ? (task.record?.name ?? "")
            : task.assignees.map(\.name).joined(separator: ", ")
        let hasMeta = task.priority != nil || task.`repeat` != nil || !who.isEmpty || showStatus
        HStack(alignment: .top, spacing: 10) {
            TaskCheckbox(
                checked: task.completed,
                label: task.completed ? CRMStrings.tasksMarkNotDone : CRMStrings.tasksMarkDone,
                onToggle: onToggle
            )
            Button(action: onClick) {
                VStack(alignment: .leading, spacing: 4) {
                    HStack(alignment: .firstTextBaseline, spacing: 8) {
                        Text(task.title)
                            .font(.inter(.subheadline, weight: .medium))
                            .strikethrough(task.completed)
                            .foregroundStyle(Tokens.Palette.foreground)
                            .lineLimit(1)
                            .opacity(task.completed ? 0.5 : 1)
                            .frame(maxWidth: .infinity, alignment: .leading)
                        if due != nil {
                            Text(dueLabel(task.dueDate))
                                .font(.inter(.caption))
                                .monospacedDigit()
                                .foregroundStyle(overdue ? Tokens.Status.danger : Tokens.Palette.mutedForeground)
                                .lineLimit(1)
                                .fixedSize()
                        }
                    }
                    if hasMeta {
                        HStack(spacing: 6) {
                            if let priority = task.priority {
                                HStack(spacing: 4) {
                                    LucideIcon("lucide-flag")
                                        .font(.system(size: 12))
                                        .accessibilityHidden(true)
                                    Text(priorityLabel(priority))
                                        .lineLimit(1)
                                        .fixedSize()
                                }
                                .foregroundStyle(priorityColor(priority))
                            }
                            if let rule = task.`repeat` {
                                LucideIcon("lucide-repeat")
                                    .font(.system(size: 12))
                                    .foregroundStyle(Tokens.Palette.mutedForeground)
                                    .accessibilityLabel(repeatLabel(rule.frequency))
                            }
                            if !who.isEmpty {
                                if task.priority != nil || task.`repeat` != nil {
                                    Text(verbatim: "·")
                                        .accessibilityHidden(true)
                                }
                                Text(who)
                                    .lineLimit(1)
                            }
                            Spacer(minLength: 0)
                            if showStatus {
                                Pill(taskStatusLabel(status), color: taskStatusColor(status))
                            }
                        }
                        .font(.inter(.caption))
                        .foregroundStyle(Tokens.Palette.mutedForeground)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
        }
        .padding(.vertical, 12)
        .accessibilityElement(children: .contain)
        .tagged("task-row")
        .listRowInsets(EdgeInsets(top: 0, leading: inset, bottom: 0, trailing: inset))
        .listRowBackground(Tokens.Palette.background)
        // A line under each row; none on top, where a section's grey header already ends it.
        .listRowSeparator(.hidden, edges: .top)
        .listRowSeparator(.visible, edges: .bottom)
        .listRowSeparatorTint(Tokens.Palette.border)
        // The hairline runs the full width, edge to edge.
        .alignmentGuide(.listRowSeparatorLeading) { _ in -inset }
        .alignmentGuide(.listRowSeparatorTrailing) { d in d.width + inset }
    }
}

extension TaskItem {
    /// The task as a tick shows it before the server answers: `status`, and done
    /// only when that is "done" (Kotlin's `task.copy(status, completed)`).
    static func marked(_ task: CRMTask, status: String) -> CRMTask {
        CRMTask(
            id: task.id,
            number: task.number,
            title: task.title,
            description: task.description,
            status: status,
            completed: status == "done",
            priority: task.priority,
            dueDate: task.dueDate,
            labels: task.labels,
            repeat: task.`repeat`,
            assignees: task.assignees,
            record: task.record,
            createdAt: task.createdAt
        )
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
                    LucideIcon("lucide-check")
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
        .tagged("task-toggle")
    }
}
