import Observation
import SwiftUI
import WeldCore
import WeldUI

/// A `weldflow://` link the app was opened with, waiting until the tabs are on screen.
@MainActor
@Observable
final class FlowLinks {
    static let shared = FlowLinks()
    var pending: FlowRoute?
}

/// The task on screen, so a push about it doesn't pop up over it.
@MainActor
enum OpenTask {
    static var id: String?
}

enum FlowTab: Hashable {
    case home, projects, myTasks, more
}

/// Which tab is up and each tab's pushed pages.
@MainActor
@Observable
final class FlowNavigator {
    var tab: FlowTab = .home
    var paths: [FlowTab: [FlowRoute]] = [:]
    /// My tasks' "Pick a project" sheet, for a new task.
    var picking = false

    func path(_ tab: FlowTab) -> Binding<[FlowRoute]> {
        Binding(get: { self.paths[tab] ?? [] }, set: { self.paths[tab] = $0 })
    }

    /// A tap, a link or a notification: a tab, or a page pushed on the tab that is up.
    func open(_ route: FlowRoute) {
        switch route {
        case .home: tab = .home
        case .projects: tab = .projects
        case .myTasks: tab = .myTasks
        case .pickProjectForTask:
            tab = .myTasks
            picking = true
        case .more: tab = .more
        default:
            // Not the page on top again (a double tap, the same link twice).
            if paths[tab]?.last != route { paths[tab, default: []].append(route) }
        }
    }
}

/// WeldFlow once signed in, in a workspace and unlocked: Home, Projects, My
/// tasks and More, each with its pages, and the running timer above the tabs.
struct ContentView: View {
    let env: AppEnvironment
    let store: FlowStore
    let person: Person
    let workspace: WorkspaceRef
    let workspaces: [WorkspaceRef]
    @Binding var appearance: AppAppearance

    @State private var nav = FlowNavigator()
    @State private var home: HomeModel
    @State private var projects: ProjectsModel
    @State private var myTasks: MyTasksModel
    @Environment(\.scenePhase) private var scenePhase

    init(env: AppEnvironment, store: FlowStore, person: Person, workspace: WorkspaceRef, workspaces: [WorkspaceRef], appearance: Binding<AppAppearance>) {
        self.env = env
        self.store = store
        self.person = person
        self.workspace = workspace
        self.workspaces = workspaces
        _appearance = appearance
        _home = State(initialValue: HomeModel(store: store))
        _projects = State(initialValue: ProjectsModel(store: store))
        _myTasks = State(initialValue: MyTasksModel(store: store))
    }

    var body: some View {
        TabView(selection: $nav.tab.ticking()) {
            stack(.home) {
                HomeView(env: env, store: store, model: home, workspaceName: workspace.name, open: open)
            }
            .tabItem { Label(FlowStrings.tabsHome, systemImage: "house") }
            .tag(FlowTab.home)
            .accessibilityIdentifier("tab-home")

            stack(.projects) {
                ProjectsView(env: env, store: store, model: projects, open: open)
            }
            .tabItem { Label(FlowStrings.tabsProjects, systemImage: "folder") }
            .tag(FlowTab.projects)
            .accessibilityIdentifier("tab-projects")

            stack(.myTasks) {
                MyTasksView(env: env, store: store, model: myTasks, picking: $nav.picking, open: open)
            }
            .tabItem { Label(FlowStrings.tabsMyTasks, systemImage: "checkmark.circle") }
            .tag(FlowTab.myTasks)
            .accessibilityIdentifier("tab-my-tasks")

            stack(.more) {
                MoreView(env: env, person: person, workspace: workspace, appearance: $appearance, open: open)
            }
            .tabItem { Label(FlowStrings.tabsMore, systemImage: "line.3.horizontal") }
            .tag(FlowTab.more)
            .accessibilityIdentifier("tab-more")
        }
        .task {
            // A push about the task on screen doesn't pop up over it.
            PushCenter.shared.shouldPresent = { payload in
                guard let open = OpenTask.id else { return true }
                return FlowLogic.taskID(fromPush: payload.values) != open
            }
            store.use(person: person.id, workspace: workspace.id)
            takePushTap()
            takeLink()
        }
        // The running timer goes stale after 30 seconds (one started on the web shows up then).
        .task(id: scenePhase) {
            if scenePhase == .active { _ = try? await store.refreshTimer() }
        }
        .onChange(of: nav.tab) { _, _ in Task { _ = try? await store.refreshTimer() } }
        .onChange(of: PushCenter.shared.pendingTap) { _, _ in takePushTap() }
        .onChange(of: FlowLinks.shared.pending) { _, _ in takeLink() }
    }

    /// Opens a route on the navigator.
    private var open: (FlowRoute) -> Void {
        { route in nav.open(route) }
    }

    private func stack<Root: View>(_ tab: FlowTab, @ViewBuilder root: () -> Root) -> some View {
        NavigationStack(path: nav.path(tab)) {
            root()
                // Only on the tab's first page, as on Android, where the tab bar is.
                .safeAreaInset(edge: .bottom) { RunningTimerBar(store: store, open: open) }
                .panelScreen(route: tab)
                .navigationDestination(for: FlowRoute.self) { route in destination(route).pageSurface().panelScreen(route: route) }
        }
    }

    @ViewBuilder
    private func destination(_ route: FlowRoute) -> some View {
        switch route {
        case let .project(projectID):
            ProjectView(env: env, store: store, projectID: projectID, open: open)
        case let .sprintBoard(projectID):
            SprintView(env: env, store: store, projectID: projectID, userID: person.id, open: open)
        case let .boards(projectID):
            BoardsView(env: env, store: store, projectID: projectID, open: open)
        case let .board(boardID, name, legacy):
            BoardView(store: store, boardID: boardID, name: name, legacy: legacy)
        case let .task(projectID, taskID):
            TaskView(env: env, store: store, projectID: projectID, taskID: taskID, open: open)
                .id(taskID)
        case let .newTask(projectID):
            TaskFormView(store: store, projectID: projectID, taskID: nil)
        case let .editTask(projectID, taskID):
            TaskFormView(store: store, projectID: projectID, taskID: taskID)
        case .time:
            TimeView(env: env, store: store, open: open)
        case .settings:
            FlowSettingsView(env: env, person: person, workspace: workspace, workspaces: workspaces, appearance: $appearance, open: open)
        case .privacy:
            PrivacyView(env: env)
        case .home, .projects, .myTasks, .pickProjectForTask, .more:
            // Tabs, never pushed (FlowNavigator.open switches to them).
            EmptyView()
        }
    }

    /// A tapped notification: its task or project.
    private func takePushTap() {
        guard let tap = env.takePushTap(), let route = FlowLogic.route(forPush: tap.values) else { return }
        nav.open(route)
    }

    private func takeLink() {
        guard let route = FlowLinks.shared.pending else { return }
        FlowLinks.shared.pending = nil
        nav.open(route)
    }
}

/// The pill above the tab bar while a timer runs: its task (or note) and the time; a tap opens the task.
private struct RunningTimerBar: View {
    let store: FlowStore
    let open: (FlowRoute) -> Void
    @State private var taskTitle: String?

    var body: some View {
        if let timer = store.timer.timer {
            let title = taskTitle ?? timer.description ?? FlowStrings.timeRunning
            Button {
                if let projectID = timer.projectID, let taskID = timer.taskID { open(.task(projectID: projectID, taskID: taskID)) }
            } label: {
                HStack(spacing: Tokens.Spacing.s) {
                    Image(systemName: "clock")
                        .font(.system(size: 14))
                        .foregroundStyle(FlowLogic.brandColor)
                    Text(title)
                        .font(.inter(.subheadline, weight: .medium))
                        .foregroundStyle(Tokens.Palette.foreground)
                        .lineLimit(1)
                    Spacer(minLength: 0)
                    TimelineView(.periodic(from: .now, by: 1)) { context in
                        Text(FlowLogic.elapsed(since: timer.startedAt, now: context.date))
                            .font(.inter(.subheadline, weight: .semibold))
                            .monospacedDigit()
                            .foregroundStyle(FlowLogic.brandColor)
                    }
                }
                .padding(.horizontal, 14)
                .frame(maxWidth: 420, minHeight: 44)
                .background(Tokens.Palette.background, in: RoundedRectangle(cornerRadius: 22))
                .overlay(RoundedRectangle(cornerRadius: 22).stroke(Tokens.Palette.border, lineWidth: 1))
                .shadow(color: .black.opacity(0.08), radius: 6, y: 2)
            }
            .buttonStyle(.plain)
            .padding(.horizontal, 20)
            .padding(.vertical, Tokens.Spacing.s)
            .accessibilityElement(children: .combine)
            .accessibilityLabel(FlowStrings.commonJoined(first: FlowStrings.timeRunning, second: title))
            .accessibilityIdentifier("running-timer-bar")
            .task(id: timer.taskID) {
                taskTitle = nil
                if let id = timer.taskID { taskTitle = try? await store.task(id).title }
            }
        }
    }
}

extension FlowLogic {
    /// WeldFlow's coral.
    static let brandColor = Color(light: brandRGB, dark: brandRGB)
}
