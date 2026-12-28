import Observation
import SwiftUI
import WeldCore
import WeldUI

/// `SprintViewModel` in SprintScreen.kt.
@MainActor
@Observable
final class SprintModel {
    let board = Loader<SprintBoard>()
    /// The item being moved to another column.
    private(set) var moving: String?
    @ObservationIgnored let projectID: String
    @ObservationIgnored private let store: FlowStore

    init(store: FlowStore, projectID: String) {
        self.store = store
        self.projectID = projectID
        board.fetch = { [store] in try await store.sprintBoard(projectID) }
    }

    func move(_ taskID: String, to stageID: String, onError: @escaping (FlowFailure) -> Void) {
        guard moving == nil else { return }
        moving = taskID
        Task {
            do {
                try await store.moveTask(taskID, stageID: stageID)
            } catch {
                onError(FlowFailure.from(error))
            }
            moving = nil
        }
    }
}

/// A project's active sprint: its dates, goal and progress, then the board's
/// columns side by side. A card opens its task; its button moves it to
/// another column. Planning and starting a sprint stay on the web.
struct SprintView: View {
    let env: AppEnvironment
    let store: FlowStore
    let userID: String
    let open: (FlowRoute) -> Void
    @State private var model: SprintModel
    @State private var mine = false
    @State private var movingItem: TaskItem?
    @Environment(Toaster.self) private var toaster

    init(env: AppEnvironment, store: FlowStore, projectID: String, userID: String, open: @escaping (FlowRoute) -> Void) {
        self.env = env
        self.store = store
        self.userID = userID
        self.open = open
        _model = State(initialValue: SprintModel(store: store, projectID: projectID))
    }

    var body: some View {
        let state = model.board.state
        Group {
            if let board = state.data {
                if let sprint = board.sprint {
                    content(board, sprint)
                } else {
                    ScrollView {
                        FlowEmptyState(systemImage: "rectangle.split.3x1", title: FlowStrings.sprintNone, description: FlowStrings.sprintNoneDescription)
                    }
                    .refreshable { await model.board.load() }
                    .accessibilityIdentifier("sprint-none")
                }
            } else if state.error == nil {
                FlowLoadingView(identifier: "sprint-loading")
            } else {
                FlowLoadError(title: FlowStrings.sprintLoadError, error: state.error) { await model.board.load() }
            }
        }
        .navigationTitle(state.data?.sprint?.name ?? FlowStrings.sprintTitle)
        .navigationBarTitleDisplayMode(.inline)
        .task { await model.board.load() }
        .onChange(of: store.changes) { _, _ in Task { await model.board.load() } }
        .realtimeRefresh(env, topics: flowTopics) { await model.board.load() }
        .sheet(item: $movingItem) { item in
            if let board = state.data { moveSheet(item, board) }
        }
    }

    private func content(_ board: SprintBoard, _ sprint: Sprint) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            header(sprint, items: board.items)
                .padding(.horizontal, Tokens.Spacing.l)
                .padding(.bottom, Tokens.Spacing.m)
            Divider()
            columns(board)
        }
    }

    private func header(_ sprint: Sprint, items: [TaskItem]) -> some View {
        let progress = FlowLogic.sprintProgress(items)
        return VStack(alignment: .leading, spacing: Tokens.Spacing.s) {
            if let when = FlowLogic.joinSubtitle(dates(sprint), day(sprint)) {
                Text(when)
                    .font(.inter(.subheadline))
                    .foregroundStyle(Tokens.Palette.mutedForeground)
                    .accessibilityIdentifier("sprint-dates")
            }
            if let goal = sprint.goal {
                Text(FlowStrings.sprintGoal(goal: goal))
                    .font(.inter(.subheadline))
                    .lineLimit(2)
                    .accessibilityIdentifier("sprint-goal")
            }
            if progress.total > 0 {
                ProgressView(value: Double(progress.done), total: Double(progress.total))
                    .tint(FlowColors.emerald)
                    .accessibilityHidden(true)
                Text(progressText(progress))
                    .font(.inter(.caption))
                    .foregroundStyle(Tokens.Palette.mutedForeground)
                    .accessibilityIdentifier("sprint-progress")
            }
            HStack(spacing: 6) {
                FlowChip(title: FlowStrings.sprintEveryone, selected: !mine, identifier: "sprint-everyone") { mine = false }
                FlowChip(title: FlowStrings.sprintMine, selected: mine, identifier: "sprint-mine") { mine = true }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func dates(_ sprint: Sprint) -> String? {
        guard let start = FlowLogic.day(sprint.startDate), let end = FlowLogic.day(sprint.endDate) else { return nil }
        return FlowStrings.sprintDates(start: shortDate(start), end: shortDate(end))
    }

    private func day(_ sprint: Sprint) -> String? {
        FlowLogic.sprintDay(sprint).map { FlowStrings.sprintDay(day: String($0.day), total: String($0.total)) }
    }

    private func progressText(_ progress: SprintProgress) -> String {
        let done = String(progress.done)
        let total = String(progress.total)
        return progress.inPoints ? FlowStrings.sprintPointsDone(done: done, total: total) : FlowStrings.sprintItemsDone(done: done, total: total)
    }

    /// The columns side by side, each a list of its own; a swipe settles on a column, with the next one's edge in view.
    private func columns(_ board: SprintBoard) -> some View {
        ScrollView(.horizontal) {
            LazyHStack(alignment: .top, spacing: Tokens.Spacing.m) {
                ForEach(FlowLogic.boardColumns(board, userID: mine ? userID : nil)) { column in
                    self.column(column, board)
                        .containerRelativeFrame(.horizontal) { width, _ in width * 0.86 }
                }
            }
            .scrollTargetLayout()
        }
        .scrollIndicators(.hidden)
        .scrollTargetBehavior(.viewAligned)
        .contentMargins(.horizontal, Tokens.Spacing.l, for: .scrollContent)
        .padding(.vertical, Tokens.Spacing.m)
        .accessibilityIdentifier("sprint-board")
    }

    private func column(_ column: BoardColumn, _ board: SprintBoard) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: Tokens.Spacing.s) {
                StageDot(stage: column.stage)
                Text(stageName(column.stage))
                    .font(.inter(.subheadline, weight: .semibold))
                    .lineLimit(1)
                Text(String(column.items.count))
                    .font(.inter(.caption))
                    .foregroundStyle(Tokens.Palette.mutedForeground)
                Spacer(minLength: 0)
                if column.points > 0 {
                    Text(FlowStrings.sprintPoints(column.points))
                        .font(.inter(.caption))
                        .foregroundStyle(Tokens.Palette.mutedForeground)
                }
            }
            .padding(Tokens.Spacing.m)
            ScrollView {
                LazyVStack(alignment: .leading, spacing: Tokens.Spacing.s) {
                    if column.items.isEmpty {
                        Text(FlowStrings.sprintColumnEmpty)
                            .font(.inter(.caption))
                            .foregroundStyle(Tokens.Palette.mutedForeground)
                            .padding(.horizontal, Tokens.Spacing.s)
                            .padding(.vertical, Tokens.Spacing.m)
                    }
                    ForEach(column.items) { item in
                        SprintCard(item: item, board: board, moving: model.moving == item.id, canMove: model.moving == nil) {
                            open(.task(projectID: model.projectID, taskID: item.id))
                        } move: {
                            movingItem = item
                        }
                    }
                }
                .padding(.horizontal, Tokens.Spacing.s)
                .padding(.bottom, Tokens.Spacing.m)
            }
            .refreshable { await model.board.load() }
            .accessibilityIdentifier("sprint-column-\(column.stage.status)")
        }
        .frame(maxHeight: .infinity, alignment: .top)
        .background(Tokens.Palette.muted.opacity(0.4), in: RoundedRectangle(cornerRadius: Tokens.Radius.large))
    }

    private func moveSheet(_ item: TaskItem, _ board: SprintBoard) -> some View {
        let current = FlowLogic.stage(of: item, in: board.stages)
        return NavigationStack {
            List(board.stages) { stage in
                SheetOption(selected: stage.id == current?.id, identifier: "move-option-\(stage.status)") {
                    movingItem = nil
                    if stage.id != current?.id {
                        model.move(item.id, to: stage.id) { failure in toaster.show(failure.text(fallback: FlowStrings.sprintMoveFailed)) }
                    }
                } label: {
                    StageDot(stage: stage)
                    Text(stageName(stage)).font(.inter(.body))
                }
            }
            .listStyle(.plain)
            .navigationTitle(FlowStrings.sprintMoveTo)
            .navigationBarTitleDisplayMode(.inline)
        }
        .presentationDetents([.medium, .large])
        .accessibilityIdentifier("move-sheet")
    }
}

/// An item on the board: its type, title, epic, points, who it is assigned to and its priority.
private struct SprintCard: View {
    let item: TaskItem
    let board: SprintBoard
    let moving: Bool
    let canMove: Bool
    let open: () -> Void
    let move: () -> Void

    var body: some View {
        HStack(alignment: .top, spacing: 0) {
            Button(action: open) {
                HStack(alignment: .top, spacing: Tokens.Spacing.s) {
                    ItemTypeBadge(type: FlowLogic.itemType(item, delivery: board.delivery), delivery: board.delivery)
                    VStack(alignment: .leading, spacing: 4) {
                        Text(item.title)
                            .font(.inter(.subheadline, weight: .medium))
                            .foregroundStyle(Tokens.Palette.foreground)
                            .multilineTextAlignment(.leading)
                            .lineLimit(3)
                        if let line = FlowLogic.joinSubtitle(FlowLogic.taskNumber(item.number), item.storyPoints.map { FlowStrings.sprintPoints($0) }) {
                            detail(line)
                        }
                        if let epic = item.epicID.flatMap({ board.epics[$0] }) { detail(epic, color: FlowColors.violet) }
                        if let assignees = FlowLogic.assigneeDisplay(item, members: []) { detail(assignees) }
                        if item.priority != "none" { PriorityIndicator(priority: item.priority) }
                    }
                    Spacer(minLength: 0)
                }
                .padding(.leading, Tokens.Spacing.m)
                .padding(.vertical, Tokens.Spacing.m)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("sprint-card")
            Button(action: move) {
                Group {
                    if moving {
                        ProgressView()
                    } else {
                        Image(systemName: "arrow.left.arrow.right")
                            .font(.system(size: 14))
                            .foregroundStyle(Tokens.Palette.mutedForeground)
                    }
                }
                .frame(width: 44, height: 44)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .disabled(!canMove)
            .accessibilityLabel(FlowStrings.sprintMoveItem(title: item.title))
            .accessibilityIdentifier("sprint-move")
        }
        .background(Tokens.Palette.card, in: RoundedRectangle(cornerRadius: Tokens.Radius.large))
        .overlay(RoundedRectangle(cornerRadius: Tokens.Radius.large).stroke(Tokens.Palette.border, lineWidth: 1))
    }

    private func detail(_ text: String, color: Color = Tokens.Palette.mutedForeground) -> some View {
        Text(text)
            .font(.inter(.caption))
            .foregroundStyle(color)
            .lineLimit(1)
    }
}

private struct StageDot: View {
    let stage: Stage

    var body: some View {
        Circle()
            .fill(storedColor(stage.color, fallback: FlowLogic.stageRGB))
            .frame(width: 10, height: 10)
            .accessibilityHidden(true)
    }
}

/// A column's name: one the project never renamed in the app's language, any other as typed.
private func stageName(_ stage: Stage) -> String {
    FlowLogic.isDefaultStage(stage) ? taskStatusName(FlowLogic.taskStatusKey(stage.status)) : stage.name
}
