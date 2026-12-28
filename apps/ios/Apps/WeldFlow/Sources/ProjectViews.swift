import Observation
import SwiftUI
import WebKit
import WeldCore
import WeldUI

// MARK: - A project

/// `ProjectViewModel` in ProjectScreens.kt.
@MainActor
@Observable
final class ProjectModel {
    let project = Loader<Project>()
    private(set) var filter = "all"
    /// Top-level tasks; the first page offset-paged, the next ones by cursor.
    let tasks = PagedList<TaskItem>()
    @ObservationIgnored let projectID: String
    @ObservationIgnored private var started = false

    init(store: FlowStore, projectID: String) {
        self.projectID = projectID
        project.fetch = { [store] in try await store.project(projectID) }
        tasks.fetch = { [weak self, store] _, cursor in
            let filter = self?.filter ?? "all"
            return try await store.projectTasks(projectID, status: filter == "all" ? nil : filter, cursor: cursor)
        }
    }

    func appeared() async {
        if started {
            reload()
        } else {
            started = true
            Task { await project.load() }
            await tasks.load(reset: true)
        }
    }

    func reload() {
        Task { await project.load() }
        Task { await tasks.load(reset: false) }
    }

    func refresh() async {
        Task { await project.load() }
        await tasks.load(reset: false)
    }

    func setFilter(_ value: String) {
        guard value != filter else { return }
        filter = value
        Task { await tasks.load(reset: true) }
    }
}

/// A project: its status, description and counts, its tasks by status, and the way to its whiteboards and a new task.
struct ProjectView: View {
    let env: AppEnvironment
    let store: FlowStore
    let open: (FlowRoute) -> Void
    @State private var model: ProjectModel

    init(env: AppEnvironment, store: FlowStore, projectID: String, open: @escaping (FlowRoute) -> Void) {
        self.env = env
        self.store = store
        self.open = open
        _model = State(initialValue: ProjectModel(store: store, projectID: projectID))
    }

    var body: some View {
        let state = model.project.state
        Group {
            if let project = state.data {
                content(project)
            } else if state.error == nil {
                FlowLoadingView(identifier: "project-loading")
            } else {
                FlowLoadError(title: FlowStrings.projectsNotFound, error: state.error) { model.reload() }
            }
        }
        .navigationTitle(state.data?.name ?? FlowStrings.projectsTitle)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            if state.data != nil {
                ToolbarItemGroup(placement: .primaryAction) {
                    Button { open(.boards(projectID: model.projectID)) } label: { Image(systemName: "rectangle.on.rectangle.angled") }
                        .accessibilityLabel(FlowStrings.boardsOpen)
                        .accessibilityIdentifier("open-boards")
                    Button { open(.newTask(projectID: model.projectID)) } label: { Image(systemName: "plus") }
                        .accessibilityLabel(FlowStrings.projectsNewTask)
                        .accessibilityIdentifier("project-new-task")
                }
            }
        }
        .task { await model.appeared() }
        .onChange(of: store.changes) { _, _ in model.reload() }
        .realtimeRefresh(env, topics: flowTopics) { model.reload() }
    }

    private func content(_ project: Project) -> some View {
        let tasks = model.tasks
        return List {
            header(project)
                .listRowSeparator(.hidden)
                .listRowInsets(EdgeInsets(top: Tokens.Spacing.s, leading: Tokens.Spacing.l, bottom: Tokens.Spacing.m, trailing: Tokens.Spacing.l))
            if tasks.loading && tasks.items.isEmpty {
                FlowLoadingView(identifier: "project-tasks-loading").listRowSeparator(.hidden)
            } else if tasks.error != nil && tasks.items.isEmpty {
                FlowLoadError(title: FlowStrings.taskLoadError, error: tasks.error) { await tasks.load(reset: true) }
                    .listRowSeparator(.hidden)
            } else {
                PagedRows(list: tasks, rowIdentifier: "project-task-row") {
                    FlowEmptyState(systemImage: "checkmark.square", title: FlowStrings.projectsNoTasksTitle, description: FlowStrings.projectsNoTasksDescription)
                } row: { task in
                    Button { open(.task(projectID: model.projectID, taskID: task.id)) } label: { TaskRow(task: task, showProject: false, delivery: project.delivery) }
                        .buttonStyle(.plain)
                        .listRowInsets(flowRowInsets)
                }
            }
        }
        .listStyle(.plain)
        .refreshable { await model.refresh() }
        .accessibilityIdentifier("project-task-list")
    }

    private func header(_ project: Project) -> some View {
        VStack(alignment: .leading, spacing: Tokens.Spacing.m) {
            if let code = project.code {
                Text(code)
                    .font(.inter(.subheadline))
                    .foregroundStyle(Tokens.Palette.mutedForeground)
            }
            HStack(spacing: Tokens.Spacing.s) {
                Circle().fill(storedColor(project.color)).frame(width: 10, height: 10)
                ProjectStatusBadge(status: project.status)
            }
            if let description = project.description {
                Text(description)
                    .font(.inter(.subheadline))
                    .foregroundStyle(Tokens.Palette.mutedForeground)
                    .lineLimit(3)
            }
            HStack(spacing: Tokens.Spacing.s) {
                Stat(label: FlowStrings.projectsTotal, value: String(project.totalTasks), identifier: "stat-total")
                Stat(label: FlowStrings.projectsOpen, value: String(project.openTasks), identifier: "stat-open")
                Stat(label: FlowStrings.projectsCompleted, value: String(project.completedTasks), identifier: "stat-done")
                Stat(label: FlowStrings.projectsProgress, value: FlowStrings.commonProgressPct(value: FlowLogic.percent(project.progress)), identifier: "stat-progress")
            }
            if project.delivery.usesSprints {
                Button { open(.sprintBoard(projectID: model.projectID)) } label: {
                    Label(FlowStrings.sprintOpen, systemImage: "rectangle.split.3x1").frame(maxWidth: .infinity)
                }
                .buttonStyle(.soft)
                .accessibilityIdentifier("open-sprint-board")
            }
            WrapLayout {
                ForEach(FlowLogic.projectTaskFilters, id: \.self) { key in
                    FlowChip(title: taskFilterLabel(key), selected: model.filter == key, identifier: "project-task-filter-\(key)") { model.setFilter(key) }
                }
            }
        }
    }
}

private struct Stat: View {
    let label: String
    let value: String
    let identifier: String

    var body: some View {
        VStack(spacing: 2) {
            Text(value).font(.inter(.headline, weight: .bold))
            Text(label)
                .font(.inter(.caption2))
                .foregroundStyle(Tokens.Palette.mutedForeground)
                .lineLimit(1)
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, 10)
        .background(Tokens.Palette.muted.opacity(0.5), in: RoundedRectangle(cornerRadius: Tokens.Radius.large))
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier(identifier)
    }
}

// MARK: - Whiteboards

/// A project's whiteboards, read only on the phone. `BoardsViewModel` in ProjectScreens.kt.
struct BoardsView: View {
    let env: AppEnvironment
    let store: FlowStore
    let projectID: String
    let open: (FlowRoute) -> Void
    @State private var boards = Loader<[Board]>()
    @State private var project = Loader<Project>()

    var body: some View {
        let state = boards.state
        Group {
            if let list = state.data {
                List {
                    if let name = project.state.data?.name {
                        Text(name)
                            .font(.inter(.subheadline))
                            .foregroundStyle(Tokens.Palette.mutedForeground)
                            .listRowSeparator(.hidden)
                    }
                    if list.isEmpty {
                        FlowEmptyState(systemImage: "rectangle.on.rectangle.angled", title: FlowStrings.boardsEmptyTitle, description: FlowStrings.boardsEmptyDescription)
                            .listRowSeparator(.hidden)
                    }
                    ForEach(list) { board in
                        Button { open(.board(boardID: board.id, name: board.name, legacy: board.legacy)) } label: {
                            RecordRow(title: board.name, meta: board.updatedAt.map { FlowStrings.boardsUpdated(date: longDate(Day($0))) }) {
                                IconTile(systemImage: "rectangle.on.rectangle.angled")
                            }
                        }
                        .buttonStyle(.plain)
                        .listRowInsets(flowRowInsets)
                        .accessibilityIdentifier("project-board-row")
                    }
                }
                .listStyle(.plain)
                .refreshable { await boards.load() }
                .accessibilityIdentifier("board-list")
            } else if state.error == nil {
                FlowLoadingView(identifier: "boards-loading")
            } else {
                FlowLoadError(title: FlowStrings.boardsLoadError, error: state.error) { await boards.load() }
            }
        }
        .navigationTitle(FlowStrings.boardsTitle)
        .navigationBarTitleDisplayMode(.inline)
        .task {
            boards.fetch = { [store, projectID] in try await store.boards(projectID) }
            project.fetch = { [store, projectID] in try await store.project(projectID) }
            Task { await project.load() }
            await boards.load()
        }
        .realtimeRefresh(env, topics: ["project_whiteboard", "board"]) { await boards.load() }
    }
}

/// A whiteboard, read only: the board as it is now, drawn by the server as
/// one SVG, in a web view that scrolls both ways, with zoom buttons (and
/// pinch). Editing stays on the web.
struct BoardView: View {
    let store: FlowStore
    let boardID: String
    let name: String?
    let legacy: Bool
    @State private var image = Loader<BoardImage>()
    /// Converted once at most: after the first render the board is a board.
    @State private var converted = false
    @State private var zoom = 1.0
    @Environment(\.colorScheme) private var colorScheme

    var body: some View {
        let state = image.state
        let title = name ?? FlowStrings.boardsTitle
        Group {
            if let drawn = state.data, FlowLogic.svgSize(drawn.svg) != nil {
                VStack(spacing: 0) {
                    Text(note(drawn))
                        .font(.inter(.caption))
                        .foregroundStyle(Tokens.Palette.mutedForeground)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(.horizontal, Tokens.Spacing.l)
                        .padding(.vertical, Tokens.Spacing.s)
                        .accessibilityIdentifier("board-note")
                    BoardWebView(page: FlowLogic.boardPage(svg: drawn.svg, zoom: zoom, background: colorScheme == .dark ? "#1C1D1F" : "#FFFFFF"))
                        .accessibilityLabel(title)
                        .accessibilityIdentifier("board-image")
                }
            } else if state.data == nil, state.error == nil {
                FlowLoadingView(identifier: "board-loading")
            } else {
                FlowLoadError(title: FlowStrings.boardsBoardError, error: state.error) { await image.load() }
            }
        }
        .navigationTitle(title)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItemGroup(placement: .primaryAction) {
                Button { zoom = FlowLogic.nextZoom(zoom, up: false) } label: { Image(systemName: "minus.magnifyingglass") }
                    .accessibilityLabel(FlowStrings.boardsZoomOut)
                    .accessibilityIdentifier("zoom-out")
                Button { zoom = 1 } label: { Image(systemName: "arrow.up.left.and.arrow.down.right") }
                    .accessibilityLabel(FlowStrings.boardsFit)
                    .accessibilityIdentifier("zoom-fit")
                Button { zoom = FlowLogic.nextZoom(zoom, up: true) } label: { Image(systemName: "plus.magnifyingglass") }
                    .accessibilityLabel(FlowStrings.boardsZoomIn)
                    .accessibilityIdentifier("zoom-in")
            }
        }
        .task {
            image.fetch = { [store, boardID, legacy] in
                let drawn = try await store.boardImage(boardID, legacy: legacy && !converted)
                converted = true
                return drawn
            }
            await image.load()
        }
    }

    private func note(_ drawn: BoardImage) -> String {
        if drawn.drawn < drawn.elements {
            return FlowStrings.commonJoined(first: FlowStrings.boardsViewOnly, second: FlowStrings.boardsPartial(drawn: String(drawn.drawn), total: String(drawn.elements)))
        }
        return FlowStrings.boardsViewOnly
    }
}

/// The SVG in a web view: no script and nothing stored; only the image.
private struct BoardWebView: UIViewRepresentable {
    let page: String

    func makeCoordinator() -> Coordinator { Coordinator() }

    func makeUIView(context: Context) -> WKWebView {
        let configuration = WKWebViewConfiguration()
        configuration.defaultWebpagePreferences.allowsContentJavaScript = false
        configuration.websiteDataStore = .nonPersistent()
        let view = WKWebView(frame: .zero, configuration: configuration)
        view.isOpaque = false
        view.backgroundColor = .clear
        view.scrollView.backgroundColor = .clear
        return view
    }

    func updateUIView(_ view: WKWebView, context: Context) {
        guard context.coordinator.loaded != page else { return }
        context.coordinator.loaded = page
        view.loadHTMLString(page, baseURL: nil)
    }

    /// The page last loaded, so an unchanged page isn't loaded again.
    final class Coordinator {
        var loaded: String?
    }
}
