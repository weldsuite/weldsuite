import SwiftUI
import WeldCore
import WeldUI

/// A `weldmail://` link the app was opened with, waiting until the app is on screen.
@MainActor
@Observable
final class MailLinks {
    static let shared = MailLinks()
    var pending: MailLinkRoute?
}

/// WeldMail once signed in, in a workspace and unlocked: the inbox and the
/// screens it opens on one stack (search from its search box, settings from
/// its header), and the composer as a sheet. No tab bar.
struct ContentView: View {
    let env: AppEnvironment
    let store: MailStore
    let person: Person
    let workspace: WorkspaceRef
    let workspaces: [WorkspaceRef]
    @Binding var appearance: AppAppearance

    @State private var nav = MailNavigator()
    @State private var notifier = MailNotifier()

    var body: some View {
        NavigationStack(path: $nav.path) {
            InboxView(env: env, store: store, person: person, workspace: workspace)
                .panelScreen("mail")
                .mailDestinations(env: env, store: store, person: person, workspace: workspace, workspaces: workspaces, appearance: $appearance)
        }
        .sheet(item: $nav.composing) { request in
            ComposeView(env: env, store: store, prefill: request.prefill)
                .panelScreen("compose")
                .environment(nav)
                .mailNotices(notifier)
        }
        .environment(nav)
        .mailNotices(notifier)
        .task(id: workspace.id) { store.use(workspace: workspace.id) }
        // New mail for this person (`mail:new`) and changes to messages in shared mailboxes.
        .realtimeRefresh(env, topics: ["mail.\(person.id)", "email"]) { await store.refresh() }
        .task {
            // A push about the email on screen doesn't pop up over it.
            PushCenter.shared.shouldPresent = { payload in
                guard let open = OpenEmail.id else { return true }
                return MailLogic.notificationTarget(payload.values)?.emailID != open
            }
            takePushTap()
            takeLink()
        }
        .onChange(of: PushCenter.shared.pendingTap) { _, _ in takePushTap() }
        .onChange(of: MailLinks.shared.pending) { _, _ in takeLink() }
    }

    /// A tapped notification: the mailbox it arrived in, then the email.
    private func takePushTap() {
        guard let tap = env.takePushTap(), let target = MailLogic.notificationTarget(tap.values) else { return }
        store.follow(accountID: target.accountID)
        store.expect(target.emailID)
        guard let id = target.emailID else { return }
        nav.previews[id] = MessagePreview(fromName: target.fromName, fromEmail: target.fromEmail, subject: target.subject, preview: target.preview)
        nav.showMessage(id)
    }

    /// Another app's Reply, Reply all or Forward: the message, and the
    /// composer over it, threaded and quoting it. A message that can't be
    /// read (another mailbox, gone) still gets a mail to the same person.
    private func answer(_ id: String, mode: ComposeMode, otherwise: ComposePrefill) {
        Task {
            guard let original = try? await store.repository.message(id) else {
                nav.compose(otherwise)
                return
            }
            await store.remember(original)
            nav.showMessage(id)
            nav.compose(MailLogic.prefill(original, mode: mode, selfAddresses: store.ownAddresses, unknownSender: MailStrings.commonUnknown))
        }
    }

    private func takeLink() {
        guard let route = MailLinks.shared.pending else { return }
        MailLinks.shared.pending = nil
        switch route {
        case let .message(id):
            nav.showMessage(id)
        case let .compose(to, subject):
            nav.compose(ComposePrefill(to: to, subject: subject))
        case let .answer(id, mode, to, subject):
            answer(id, mode: mode, otherwise: ComposePrefill(to: to, subject: subject))
        case .search:
            nav.path = [.search]
        case .settings:
            nav.path = [.settings]
        case .subscriptions:
            nav.path = [.subscriptions]
        }
    }
}
