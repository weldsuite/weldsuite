import SwiftUI
import WeldCore
import WeldUI

/// A `welddesk://` link the app was opened with, waiting until the inbox is on screen.
@MainActor
@Observable
final class DeskLinks {
    static let shared = DeskLinks()
    var pending: DeskRoute?
}

/// WeldDesk once signed in, in a workspace and unlocked: the inbox and the
/// screens it opens on one stack (a conversation, search from the header,
/// settings from the avatar), as WeldMail. No tab bar.
struct ContentView: View {
    let env: AppEnvironment
    let store: DeskStore
    let person: Person
    let workspace: WorkspaceRef
    let workspaces: [WorkspaceRef]
    @Binding var appearance: AppAppearance

    @Environment(Toaster.self) private var toaster
    @State private var nav = DeskNavigator()
    @State private var inbox: InboxModel

    init(env: AppEnvironment, store: DeskStore, person: Person, workspace: WorkspaceRef, workspaces: [WorkspaceRef], appearance: Binding<AppAppearance>) {
        self.env = env
        self.store = store
        self.person = person
        self.workspace = workspace
        self.workspaces = workspaces
        _appearance = appearance
        _inbox = State(initialValue: InboxModel(store: store, userID: person.id))
    }

    var body: some View {
        NavigationStack(path: $nav.path) {
            InboxView(env: env, model: inbox, person: person, workspace: workspace, workspaces: workspaces)
                .panelScreen("inbox")
                .navigationDestination(for: DeskScreen.self) { screen in
                    switch screen {
                    case let .conversation(route):
                        ConversationView(env: env, store: store, toaster: toaster, route: route, userID: person.id)
                            .pageSurface()
                            .panelScreen("conversation")
                    case .search:
                        DeskSearchView(store: store, userID: person.id)
                            .pageSurface()
                            .panelScreen("search")
                    case .settings:
                        SettingsView(env: env, person: person, workspace: workspace, workspaces: workspaces, appearance: $appearance)
                            .navigationTitle(CoreStrings.settingsTitle)
                            .navigationBarTitleDisplayMode(.inline)
                            .pageSurface()
                            .panelScreen("settings")
                    }
                }
        }
        .environment(nav)
        .task {
            // A push about the conversation on screen doesn't pop up over it.
            PushCenter.shared.shouldPresent = { payload in
                guard let open = OpenConversation.id else { return true }
                return DeskLogic.conversationID(fromPush: payload.values) != open
            }
            store.clear()
            takePushTap()
            takeLink()
        }
        .onChange(of: PushCenter.shared.pendingTap) { _, _ in takePushTap() }
        .onChange(of: DeskLinks.shared.pending) { _, _ in takeLink() }
    }

    /// A tapped notification: its conversation (a ticket opens the inbox).
    private func takePushTap() {
        guard let tap = env.takePushTap() else { return }
        open(DeskLogic.route(forPush: tap.values))
    }

    private func takeLink() {
        guard let route = DeskLinks.shared.pending else { return }
        DeskLinks.shared.pending = nil
        open(route)
    }

    private func open(_ route: DeskRoute) {
        switch route {
        case .inbox:
            nav.path = []
        case .settings:
            nav.path = [.settings]
        case let .conversation(id):
            let screen = DeskScreen.conversation(ConversationRoute(id: id))
            if nav.path.last != screen { nav.path = [screen] }
        }
    }
}
