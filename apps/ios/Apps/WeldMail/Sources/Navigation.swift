import SwiftUI
import WeldCore
import WeldUI

/// A screen pushed on the app's stack, above the inbox.
enum MailRoute: Hashable {
    case message(String)
    case contact(String)
    case subscriptions
    case signatures
    case addAccount
    case search
    case settings
}

/// The composer's sheet: what it opens with.
struct ComposeRequest: Identifiable {
    let id = UUID()
    let prefill: ComposePrefill
}

/// A message opened from a notification: what it said, to paint before the message loads.
struct MessagePreview: Equatable {
    let fromName: String?
    let fromEmail: String?
    let subject: String?
    let preview: String?
}

/// Where the app is: the screens above the inbox, and the composer.
@MainActor
@Observable
final class MailNavigator {
    var path: [MailRoute] = []
    var composing: ComposeRequest?
    /// What a notification said about a message, by its id.
    var previews: [String: MessagePreview] = [:]
    /// Goes up each time the inbox has to scroll back to its newest email.
    private(set) var newestRequests = 0

    /// Pushes a screen on the stack.
    func open(_ route: MailRoute) {
        path.append(route)
    }

    /// Replaces the screen on top (the next message after "archive and next").
    func replaceTop(with route: MailRoute) {
        if !path.isEmpty { path.removeLast() }
        path.append(route)
    }

    /// Puts the inbox back at its newest email.
    func showNewest() {
        newestRequests += 1
    }

    func compose(_ prefill: ComposePrefill) {
        composing = ComposeRequest(prefill: prefill)
    }

    /// A message from a notification or a link: above the inbox, on its own.
    func showMessage(_ id: String) {
        if path.last != .message(id) { path = [.message(id)] }
    }
}

/// The email on screen, so a push about it shows no banner.
@MainActor
enum OpenEmail {
    static var id: String?
}

extension View {
    /// The screens the stack can push.
    func mailDestinations(env: AppEnvironment, store: MailStore, person: Person, workspace: WorkspaceRef, workspaces: [WorkspaceRef], appearance: Binding<AppAppearance>) -> some View {
        navigationDestination(for: MailRoute.self) { route in
            Group {
                switch route {
                case let .message(id):
                    MessageView(env: env, store: store, messageID: id)
                case let .contact(key):
                    ContactView(store: store, key: key)
                case .subscriptions:
                    SubscriptionsView(store: store)
                case .signatures:
                    SignaturesView(env: env, store: store)
                case .addAccount:
                    AddAccountView(env: env, store: store)
                case .search:
                    SearchView(store: store)
                case .settings:
                    SettingsView(env: env, store: store, person: person, workspace: workspace, workspaces: workspaces, appearance: appearance)
                }
            }
            .panelScreen(route: route)
        }
    }
}
