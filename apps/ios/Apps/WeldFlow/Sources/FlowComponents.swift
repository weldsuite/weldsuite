import SwiftUI
import WeldCore
import WeldUI

// WeldFlow's pieces of the web platform's look: its status and priority
// colours, the list row, the filter chips, the search field, the empty and
// error state, section cards and sheet rows. The same as FlowComponents.kt.

/// The hub topics that change what WeldFlow shows (the Expo app's sync map).
let flowTopics = [
    "project", "project_task", "project_member", "project_label", "project_milestone", "project_sprint",
    "project_goal", "project_document", "project_whiteboard", "project_file", "project_time_entry",
    "project_timesheet", "task", "personal_task",
]

/// The Tailwind colours of the platform's WeldFlow badges, light and dark.
enum FlowColors {
    static let gray = Color(light: 0x6B7280, dark: 0x9CA3AF)
    static let blue = Color(light: 0x2563EB, dark: 0x60A5FA)
    static let yellow = Color(light: 0xCA8A04, dark: 0xFACC15)
    static let purple = Color(light: 0x9333EA, dark: 0xC084FC)
    static let emerald = Color(light: 0x059669, dark: 0x34D399)
    static let orange = Color(light: 0xEA580C, dark: 0xFB923C)
    static let green = Color(light: 0x16A34A, dark: 0x4ADE80)
    static let violet = Color(light: 0x7C3AED, dark: 0xA78BFA)
    static let pink = Color(light: 0xDB2777, dark: 0xF472B6)
    static let amber = Color(light: 0xB45309, dark: 0xFBBF24)
    static let red = Color(light: 0xDC2626, dark: 0xF87171)
}

/// The platform's colour for a task status.
func taskStatusColor(_ status: String) -> Color {
    switch status {
    case "in_progress": FlowColors.blue
    case "review": FlowColors.yellow
    case "testing": FlowColors.purple
    case "done": FlowColors.emerald
    default: FlowColors.gray
    }
}

/// The platform's colour for a priority.
func priorityColor(_ priority: String) -> Color {
    switch priority {
    case "critical", "urgent": FlowColors.red
    case "high": FlowColors.orange
    case "medium": FlowColors.blue
    default: FlowColors.gray
    }
}

/// The platform's colour for a project status.
func projectStatusColor(_ status: String) -> Color {
    switch FlowLogic.projectStatusKey(status) {
    case "active": FlowColors.emerald
    case "planning": FlowColors.blue
    default: FlowColors.gray
    }
}

func taskStatusName(_ status: String) -> String {
    switch status {
    case "backlog": FlowStrings.taskStatusBacklog
    case "todo": FlowStrings.taskStatusTodo
    case "in_progress": FlowStrings.taskStatusInProgress
    case "review": FlowStrings.taskStatusReview
    case "testing": FlowStrings.taskStatusTesting
    case "done": FlowStrings.taskStatusDone
    case "cancelled": FlowStrings.taskStatusCancelled
    default: status
    }
}

func projectStatusName(_ status: String) -> String {
    switch FlowLogic.projectStatusKey(status) {
    case "planning": FlowStrings.projectStatusPlanning
    case "active": FlowStrings.projectStatusActive
    case "onhold": FlowStrings.projectStatusOnHold
    case "completed": FlowStrings.projectStatusCompleted
    case "cancelled": FlowStrings.projectStatusCancelled
    case "closed": FlowStrings.projectStatusClosed
    default: status
    }
}

func priorityName(_ priority: String) -> String {
    switch priority {
    case "critical": FlowStrings.priorityCritical
    case "urgent": FlowStrings.priorityUrgent
    case "high": FlowStrings.priorityHigh
    case "medium": FlowStrings.priorityMedium
    case "low": FlowStrings.priorityLow
    case "none": FlowStrings.priorityNone
    default: priority
    }
}

/// The platform's colour for an item type.
func itemTypeColor(_ type: ItemType) -> Color {
    switch type {
    case .epic: FlowColors.violet
    case .feature: FlowColors.pink
    case .story: FlowColors.green
    case .bug: FlowColors.red
    case .task: FlowColors.blue
    case .spike: FlowColors.amber
    case .subtask: FlowColors.gray
    }
}

func itemTypeName(_ type: ItemType, delivery: Delivery) -> String {
    switch type {
    case .epic: FlowStrings.itemTypeEpic
    case .feature: FlowStrings.itemTypeFeature
    case .story: delivery.userStories ? FlowStrings.itemTypeStory : FlowStrings.itemTypePbi
    case .bug: FlowStrings.itemTypeBug
    case .task: FlowStrings.itemTypeTask
    case .spike: FlowStrings.itemTypeSpike
    case .subtask: FlowStrings.itemTypeSubtask
    }
}

/// An item's type as a letter on a soft square, as on the platform; the type's name is what VoiceOver says.
struct ItemTypeBadge: View {
    let type: ItemType
    let delivery: Delivery
    var size: CGFloat = 20

    var body: some View {
        let color = itemTypeColor(type)
        Text(FlowLogic.itemTypeLetter(type, delivery: delivery))
            .font(.system(size: size * 0.55, weight: .bold))
            .foregroundStyle(color)
            .frame(width: size, height: size)
            .background(color.opacity(0.15), in: RoundedRectangle(cornerRadius: size * 0.25))
            .accessibilityLabel(itemTypeName(type, delivery: delivery))
    }
}

/// A colour stored on a project or label.
func storedColor(_ value: String?, fallback: UInt32 = FlowLogic.brandRGB) -> Color {
    let rgb = FlowLogic.colorRGB(value, fallback: fallback)
    return Color(light: rgb, dark: rgb)
}

/// "5 Dec 2026".
func longDate(_ day: Day) -> String {
    day.date().formatted(date: .abbreviated, time: .omitted)
}

/// "5 Dec", for dense rows.
func shortDate(_ day: Day) -> String {
    day.date().formatted(.dateTime.day().month(.abbreviated))
}

/// A due date for a row: "Due 5 Dec".
func dueText(_ dueDate: String?) -> String? {
    FlowLogic.day(dueDate).map { FlowStrings.commonDueOn(date: shortDate($0)) }
}

/// Minutes as "1h 05m" or "45m".
func minutesText(_ minutes: Double) -> String {
    let (hours, rest) = FlowLogic.splitMinutes(minutes)
    if hours == 0 { return FlowStrings.timeMinutesOnly(minutes: String(rest)) }
    return FlowStrings.timeHoursMinutes(hours: String(hours), minutes: String(format: "%02d", rest))
}

/// A task status as a badge.
struct TaskStatusBadge: View {
    let status: String

    var body: some View {
        StatusBadge(taskStatusName(status), color: taskStatusColor(status))
    }
}

/// A project status as a badge.
struct ProjectStatusBadge: View {
    let status: String

    var body: some View {
        StatusBadge(projectStatusName(status), color: projectStatusColor(status))
    }
}

/// A priority: the platform's flag in its colour, with the name when `showLabel`.
struct PriorityIndicator: View {
    let priority: String
    var showLabel = true

    var body: some View {
        let color = priorityColor(priority)
        HStack(spacing: 4) {
            Image(systemName: "flag.fill")
                .font(.system(size: 11))
                .foregroundStyle(color)
                .accessibilityHidden(true)
            if showLabel {
                Text(priorityName(priority))
                    .font(.inter(.caption, weight: .semibold))
                    .foregroundStyle(color)
            }
        }
    }
}

/// A spinner where a list will be.
struct FlowLoadingView: View {
    var identifier = "loading"

    var body: some View {
        ProgressView()
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .padding(.vertical, 56)
            .accessibilityIdentifier(identifier)
    }
}

/// An empty or failed list, as the platform draws one: the icon on a muted
/// rounded square, a semibold title, a muted description, and an action.
struct FlowEmptyState<Actions: View>: View {
    let systemImage: String
    let title: String
    let description: String?
    var iconTint: Color = Tokens.Palette.mutedForeground
    var iconBackground: Color = Tokens.Palette.muted
    @ViewBuilder var actions: () -> Actions

    var body: some View {
        VStack(spacing: Tokens.Spacing.s) {
            Image(systemName: systemImage)
                .font(.system(size: 18))
                .foregroundStyle(iconTint)
                .frame(width: 44, height: 44)
                .background(iconBackground, in: RoundedRectangle(cornerRadius: Tokens.Radius.large))
                .accessibilityHidden(true)
            Text(title)
                .font(.inter(.subheadline, weight: .semibold))
                .multilineTextAlignment(.center)
                .padding(.top, Tokens.Spacing.xs)
            if let description {
                Text(description)
                    .font(.inter(.footnote))
                    .foregroundStyle(Tokens.Palette.mutedForeground)
                    .multilineTextAlignment(.center)
            }
            actions()
                .padding(.top, Tokens.Spacing.s)
        }
        .frame(maxWidth: .infinity)
        .padding(.horizontal, Tokens.Spacing.xl)
        .padding(.vertical, 56)
    }
}

extension FlowEmptyState where Actions == EmptyView {
    init(systemImage: String, title: String, description: String?) {
        self.init(systemImage: systemImage, title: title, description: description) { EmptyView() }
    }
}

/// What couldn't load, why, and a way to try again.
struct FlowLoadError: View {
    let title: String
    let error: APIError?
    let retry: () async -> Void

    var body: some View {
        FlowEmptyState(
            systemImage: error?.isNetwork == true ? "wifi.slash" : "exclamationmark.triangle",
            title: title,
            description: apiErrorMessage(error),
            iconTint: Tokens.Status.danger,
            iconBackground: Tokens.Status.danger.opacity(0.12)
        ) {
            Button(FlowStrings.commonTryAgain) { Task { await retry() } }
                .buttonStyle(.soft)
                .accessibilityIdentifier("retry")
        }
        .accessibilityIdentifier("load-error")
    }
}

/// A coloured rounded square: a project's colour.
struct ColorSwatch: View {
    let color: Color
    var size: CGFloat = 36

    var body: some View {
        RoundedRectangle(cornerRadius: Tokens.Radius.medium)
            .fill(color.opacity(0.15))
            .frame(width: size, height: size)
            .overlay(Circle().fill(color).frame(width: size * 0.36, height: size * 0.36))
            .accessibilityHidden(true)
    }
}

/// An icon on the platform's neutral square.
struct IconTile: View {
    let systemImage: String
    var tint: Color = Tokens.Palette.mutedForeground

    var body: some View {
        Image(systemName: systemImage)
            .font(.system(size: 15))
            .foregroundStyle(tint)
            .frame(width: 36, height: 36)
            .background(Tokens.Palette.muted, in: RoundedRectangle(cornerRadius: Tokens.Radius.medium))
            .accessibilityHidden(true)
    }
}

/// A list row's content: a leading square, the title with a subtitle, then a
/// meta line and a badge or amount at the end.
struct RecordRow<Leading: View, Badge: View>: View {
    let title: String
    var subtitle: String?
    var meta: String?
    var metaColor: Color?
    var amount: String?
    @ViewBuilder var leading: () -> Leading
    @ViewBuilder var badge: () -> Badge

    var body: some View {
        HStack(spacing: Tokens.Spacing.m) {
            leading()
            VStack(alignment: .leading, spacing: 2) {
                Text(title)
                    .font(.inter(.subheadline, weight: .medium))
                    .foregroundStyle(Tokens.Palette.foreground)
                    .lineLimit(2)
                if let subtitle {
                    Text(subtitle)
                        .font(.inter(.caption))
                        .foregroundStyle(Tokens.Palette.mutedForeground)
                        .lineLimit(1)
                }
                if let meta {
                    Text(meta)
                        .font(.inter(.caption))
                        .foregroundStyle(metaColor ?? Tokens.Palette.mutedForeground)
                        .lineLimit(1)
                }
            }
            Spacer(minLength: 0)
            VStack(alignment: .trailing, spacing: 4) {
                if let amount {
                    Text(amount)
                        .font(.inter(.subheadline, weight: .semibold))
                        .foregroundStyle(Tokens.Palette.foreground)
                }
                badge()
            }
        }
        .contentShape(Rectangle())
    }
}

extension RecordRow where Badge == EmptyView {
    init(title: String, subtitle: String? = nil, meta: String? = nil, metaColor: Color? = nil, amount: String? = nil, @ViewBuilder leading: @escaping () -> Leading) {
        self.init(title: title, subtitle: subtitle, meta: meta, metaColor: metaColor, amount: amount, leading: leading) { EmptyView() }
    }
}

/// The platform's outline toggle (`Toggle variant="outline" size="sm"`):
/// bordered, `rounded-md`, filled with the primary colour while on.
struct FlowChip: View {
    let title: String
    let selected: Bool
    let identifier: String
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Text(title)
                .font(.inter(.caption, weight: .medium))
                .lineLimit(1)
                .padding(.horizontal, 10)
                .frame(height: 30)
                .foregroundStyle(selected ? Tokens.Palette.primaryForeground : Tokens.Palette.foreground)
                .background(selected ? Tokens.Palette.primary : Color.clear, in: RoundedRectangle(cornerRadius: Tokens.Radius.medium))
                .overlay(RoundedRectangle(cornerRadius: Tokens.Radius.medium).stroke(selected ? Tokens.Palette.primary : Tokens.Palette.input, lineWidth: 1))
                .contentShape(RoundedRectangle(cornerRadius: Tokens.Radius.medium))
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(selected ? .isSelected : [])
        .accessibilityIdentifier(identifier)
    }
}

/// The platform's search input: a bordered `rounded-md` field with the search icon.
struct FlowSearchField: View {
    @Binding var text: String
    let placeholder: String
    let identifier: String

    var body: some View {
        HStack(spacing: Tokens.Spacing.s) {
            Image(systemName: "magnifyingglass")
                .font(.system(size: 13))
                .foregroundStyle(Tokens.Palette.mutedForeground)
                .accessibilityHidden(true)
            TextField(placeholder, text: $text)
                .font(.inter(.subheadline))
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .submitLabel(.search)
                .accessibilityIdentifier(identifier)
            if !text.isEmpty {
                Button { text = "" } label: {
                    Image(systemName: "xmark")
                        .font(.system(size: 12))
                        .foregroundStyle(Tokens.Palette.mutedForeground)
                        .frame(width: 32, height: 32)
                }
                .buttonStyle(.plain)
                .accessibilityLabel(FlowStrings.commonClearSearch)
                .accessibilityIdentifier("\(identifier)-clear")
            }
        }
        .padding(.leading, 10)
        .frame(height: 40)
        .background(Tokens.Palette.background, in: RoundedRectangle(cornerRadius: Tokens.Radius.medium))
        .overlay(RoundedRectangle(cornerRadius: Tokens.Radius.medium).stroke(Tokens.Palette.border, lineWidth: 1))
    }
}

/// A titled card on a detail screen, with an optional action at the right of the title.
struct SectionCard<Content: View, Action: View>: View {
    let title: String
    var padded = true
    @ViewBuilder var action: () -> Action
    @ViewBuilder var content: () -> Content

    var body: some View {
        VStack(alignment: .leading, spacing: Tokens.Spacing.s) {
            HStack {
                Text(title)
                    .font(.inter(.subheadline, weight: .medium))
                    .foregroundStyle(Tokens.Palette.mutedForeground)
                Spacer()
                action()
            }
            VStack(alignment: .leading, spacing: 0) { content() }
                .padding(padded ? Tokens.Spacing.l : 0)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(Tokens.Palette.card, in: RoundedRectangle(cornerRadius: Tokens.Radius.xlarge))
                .overlay(RoundedRectangle(cornerRadius: Tokens.Radius.xlarge).stroke(Tokens.Palette.border, lineWidth: 1))
        }
        .padding(.horizontal, Tokens.Spacing.l)
        .padding(.vertical, Tokens.Spacing.s)
    }
}

extension SectionCard where Action == EmptyView {
    init(title: String, padded: Bool = true, @ViewBuilder content: @escaping () -> Content) {
        self.init(title: title, padded: padded, action: { EmptyView() }, content: content)
    }
}

/// A label and its value, on one line.
struct DetailRow: View {
    let label: String
    let value: String

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: Tokens.Spacing.m) {
            Text(label)
                .font(.inter(.subheadline))
                .foregroundStyle(Tokens.Palette.mutedForeground)
            Spacer(minLength: Tokens.Spacing.m)
            Text(value)
                .font(.inter(.subheadline, weight: .medium))
                .multilineTextAlignment(.trailing)
        }
        .padding(.vertical, 6)
    }
}

/// A row of a picker sheet, with a check when it is the current choice.
struct SheetOption<Content: View>: View {
    let selected: Bool
    let identifier: String
    let action: () -> Void
    @ViewBuilder var label: () -> Content

    var body: some View {
        Button(action: action) {
            HStack(spacing: Tokens.Spacing.m) {
                label()
                Spacer(minLength: 0)
                if selected {
                    Image(systemName: "checkmark")
                        .font(.system(size: 14, weight: .semibold))
                        .foregroundStyle(Tokens.Palette.ink)
                }
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(selected ? .isSelected : [])
        .accessibilityIdentifier(identifier)
    }
}

/// Chips that wrap onto the next line.
struct WrapLayout: Layout {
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

/// A filter chip's label: the status filters My tasks and a project share.
func taskFilterLabel(_ key: String) -> String {
    switch key {
    case "open": FlowStrings.myTasksFilterOpen
    case "todo": FlowStrings.myTasksFilterTodo
    case "in_progress": FlowStrings.myTasksFilterInProgress
    case "review": FlowStrings.myTasksFilterInReview
    case "done": FlowStrings.myTasksFilterDone
    default: FlowStrings.projectsFilterAll
    }
}

func projectFilterLabel(_ key: String) -> String {
    switch key {
    case "Planning": FlowStrings.projectsFilterPlanning
    case "Active": FlowStrings.projectsFilterActive
    case "OnHold": FlowStrings.projectsFilterOnHold
    case "Completed": FlowStrings.projectsFilterCompleted
    default: FlowStrings.projectsFilterAll
    }
}

/// A project in a list: its colour, name and code, its tasks or end date, progress and status.
struct ProjectRow: View {
    let project: Project
    var showEndDate = false

    var body: some View {
        RecordRow(
            title: project.name,
            subtitle: project.code,
            meta: meta,
            amount: FlowStrings.commonProgressPct(value: FlowLogic.percent(project.progress))
        ) {
            ColorSwatch(color: storedColor(project.color))
        } badge: {
            ProjectStatusBadge(status: project.status)
        }
    }

    private var meta: String {
        if showEndDate, let end = FlowLogic.day(project.endDate) { return FlowStrings.commonDueOn(date: longDate(end)) }
        return FlowStrings.commonTasksDone(done: String(project.completedTasks), total: String(project.totalTasks))
    }
}

/// A task in a list: its number with the project or subtask progress, its due date (red once overdue) and status.
struct TaskRow: View {
    let task: TaskItem
    let showProject: Bool
    /// The project's delivery setting: with item types on, the row shows the type and the story points.
    var delivery: Delivery?

    private var agile: Delivery? { delivery.flatMap { $0.usesItemTypes ? $0 : nil } }
    private var points: String? { agile == nil ? nil : task.storyPoints.map { FlowStrings.sprintPoints($0) } }

    var body: some View {
        RecordRow(
            title: task.title,
            subtitle: FlowLogic.joinSubtitle(FlowLogic.taskNumber(task.number), points, second),
            meta: dueText(task.dueDate),
            metaColor: FlowLogic.isOverdue(task.dueDate, status: task.status) ? Tokens.Status.danger : nil
        ) {
            if let agile {
                ItemTypeBadge(type: FlowLogic.itemType(task, delivery: agile), delivery: agile, size: 36)
            } else {
                IconTile(systemImage: "checkmark.square", tint: FlowColors.blue)
            }
        } badge: {
            TaskStatusBadge(status: task.status)
        }
    }

    private var second: String? {
        if showProject { return task.projectName }
        if task.subtaskCount > 0 {
            return FlowStrings.taskSubtaskProgress(done: String(task.completedSubtaskCount), total: String(task.subtaskCount))
        }
        return nil
    }
}

/// A section's title in a list.
struct GroupTitle: View {
    let text: String

    var body: some View {
        Text(text)
            .font(.inter(.subheadline, weight: .medium))
            .foregroundStyle(Tokens.Palette.mutedForeground)
            .frame(maxWidth: .infinity, alignment: .leading)
    }
}
