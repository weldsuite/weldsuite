import SwiftUI
import WeldCore
import WeldUI

// One task row: `ui/TaskItem.kt` in the Android app.

/// One task row (the Expo app's `TaskItem`): the checkbox, the title, and a
/// line with its status, priority, company or person, due date, repeat and
/// the first three assignees. Tags `task-row` and `task-toggle`.
/// `showRecord` false on a record's own Tasks tab. A row of a `List`; `inset`
/// is its side margin (Home's is wider).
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
        let overdue = due.map { !task.completed && $0 < Day.today } ?? false
        HStack(alignment: .top, spacing: 10) {
            TaskCheckbox(
                checked: task.completed,
                label: task.completed ? CRMStrings.tasksMarkNotDone : CRMStrings.tasksMarkDone,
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
                    WrapLayout(spacing: 6) {
                        Pill(taskStatusLabel(task.status), color: taskStatusColor(task.status))
                        if let priority = task.priority {
                            TaskMetaItem(systemImage: "flag", text: priorityLabel(priority), color: priorityColor(priority))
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
                                text: dueLabel(task.dueDate),
                                color: overdue ? Tokens.Status.danger : Tokens.Palette.mutedForeground
                            )
                        }
                        if let rule = task.`repeat` {
                            Image(systemName: "repeat")
                                .font(.system(size: 11))
                                .foregroundStyle(Tokens.Palette.mutedForeground)
                                .accessibilityLabel(repeatLabel(rule.frequency))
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
        .tagged("task-row")
        .listRowInsets(EdgeInsets(top: 0, leading: inset, bottom: 0, trailing: inset))
        .listRowBackground(Tokens.Palette.background)
        .listRowSeparator(.hidden)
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
        .tagged("task-toggle")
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
