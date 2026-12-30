import SwiftUI
import WeldCore
import WeldUI

/// A `weldagent://` link the app was opened with, waiting until the tabs are on screen.
@MainActor
@Observable
final class AgentLinks {
    static let shared = AgentLinks()
    var pending: AgentRoute?
}

/// The chat on screen, so a notification about it doesn't pop up over it.
enum OpenChat {
    static var id: String?
}

/// The bottom tabs. "New chat" isn't a screen of its own: like the Expo
/// app's placeholder tab it opens the new-chat screen on top.
enum AgentTab: Hashable {
    case home, agents, newChat, activity, more
}

/// Which tab is shown and what each tab has pushed.
@MainActor
@Observable
final class AgentNavigator {
    var tab = AgentTab.home
    var home: [AgentRoute] = []
    var agents: [AgentRoute] = []
    var activity: [AgentRoute] = []
    var more: [AgentRoute] = []

    /// The tab bar's selection: the new-chat tab opens the new-chat screen and
    /// stays where it was. The screen opens just after the tap: opened during
    /// it, the stack kept the screen after going back, and the tabs stayed away.
    var selection: Binding<AgentTab> {
        Binding(
            get: { self.tab },
            set: { [weak self] next in
                guard let self else { return }
                if next == .newChat {
                    Task { @MainActor in self.open(.newChat) }
                } else {
                    self.tab = next
                }
            }
        )
    }

    func path(_ tab: AgentTab) -> Binding<[AgentRoute]> {
        Binding(
            get: { self.stack(tab) },
            set: { [weak self] value in self?.setStack(tab, value) }
        )
    }

    func open(_ route: AgentRoute) {
        switch route {
        case .home:
            tab = .home
            home = []
        case .agents:
            tab = .agents
        case .activity:
            tab = .activity
        case .more:
            tab = .more
        default:
            var current = stack(tab)
            if current.last != route { current.append(route) }
            setStack(tab, current)
        }
    }

    /// Back from the screen on top.
    func pop() {
        var current = stack(tab)
        if !current.isEmpty { current.removeLast() }
        setStack(tab, current)
    }

    /// The screen on top makes way for `route` (a new agent or chat, once created).
    func replaceTop(with route: AgentRoute) {
        var current = stack(tab)
        if !current.isEmpty { current.removeLast() }
        current.append(route)
        setStack(tab, current)
    }

    private func stack(_ tab: AgentTab) -> [AgentRoute] {
        switch tab {
        case .home, .newChat: home
        case .agents: agents
        case .activity: activity
        case .more: more
        }
    }

    private func setStack(_ tab: AgentTab, _ value: [AgentRoute]) {
        switch tab {
        case .home, .newChat: home = value
        case .agents: agents = value
        case .activity: activity = value
        case .more: more = value
        }
    }
}

/// WeldAgent once signed in, in a workspace and unlocked: Home, Agents, the
/// new-chat tab, Activity and More, each with its own stack of screens.
struct ContentView: View {
    let env: AppEnvironment
    let store: AgentStore
    let person: Person
    let workspace: WorkspaceRef
    let workspaces: [WorkspaceRef]
    @Binding var appearance: AppAppearance

    @State private var navigator = AgentNavigator()

    var body: some View {
        TabView(selection: navigator.selection.ticking()) {
            stack(.home) { HomeView(store: store) }
                .tabItem { Label(AgentStrings.tabsHome, systemImage: "square.grid.2x2") }
                .tag(AgentTab.home)
                .accessibilityIdentifier("tab-home")

            stack(.agents) { AgentsView(store: store) }
                .tabItem { Label(AgentStrings.tabsAgents, systemImage: "cpu") }
                .tag(AgentTab.agents)
                .accessibilityIdentifier("tab-agents")

            // Never shown: selecting it opens the new-chat screen on the current tab.
            Color.clear
                .tabItem { Label(AgentStrings.tabsNewChat, systemImage: "sparkles") }
                .tag(AgentTab.newChat)
                .accessibilityIdentifier("tab-new-chat")

            stack(.activity) { ActivityView(store: store) }
                .tabItem { Label(AgentStrings.tabsActivity, systemImage: "waveform.path.ecg") }
                .tag(AgentTab.activity)
                .accessibilityIdentifier("tab-activity")

            stack(.more) { MoreView(workspace: workspace) }
                .tabItem { Label(AgentStrings.tabsMore, systemImage: "ellipsis") }
                .tag(AgentTab.more)
                .accessibilityIdentifier("tab-more")
        }
        .environment(navigator)
        .task {
            // A push about the chat on screen doesn't pop up over it.
            PushCenter.shared.shouldPresent = { payload in
                guard let open = OpenChat.id else { return true }
                return AgentLogic.chatID(fromPush: payload.values) != open
            }
            store.clear()
            takePushTap()
            takeLink()
        }
        .onChange(of: PushCenter.shared.pendingTap) { _, _ in takePushTap() }
        .onChange(of: AgentLinks.shared.pending) { _, _ in takeLink() }
    }

    private func stack<Root: View>(_ tab: AgentTab, @ViewBuilder root: () -> Root) -> some View {
        NavigationStack(path: navigator.path(tab)) {
            root()
                .panelScreen(route: tab)
                .navigationDestination(for: AgentRoute.self) { route in destination(route) }
        }
        // A pushed screen has no tabs (as on Android). Set on the stack, not on
        // the screen: a new chat takes the place of the screen that hid them,
        // and they stayed away after going back.
        .toolbar(navigator.path(tab).wrappedValue.isEmpty ? .visible : .hidden, for: .tabBar)
    }

    private func destination(_ route: AgentRoute) -> some View {
        screen(route)
            .pageSurface()
            .panelScreen(route: route)
    }

    @ViewBuilder
    private func screen(_ route: AgentRoute) -> some View {
        switch route {
        case let .agent(id):
            AgentDetailView(env: env, store: store, id: id)
        case let .chat(id):
            ChatView(env: env, store: store, id: id)
        case .newAgent:
            AgentNewView(store: store)
        case .newChat:
            ChatNewView(store: store)
        case .credits:
            CreditsView(store: store)
        case .settings:
            SettingsView(env: env, person: person, workspace: workspace, workspaces: workspaces, appearance: $appearance)
        case .home, .agents, .activity, .more:
            // Tabs, never pushed.
            EmptyView()
        }
    }

    /// A tapped notification: its chat or agent.
    private func takePushTap() {
        guard let tap = env.takePushTap(), let route = AgentLogic.route(forPush: tap.values) else { return }
        navigator.open(route)
    }

    private func takeLink() {
        guard let route = AgentLinks.shared.pending else { return }
        AgentLinks.shared.pending = nil
        navigator.open(route)
    }
}
