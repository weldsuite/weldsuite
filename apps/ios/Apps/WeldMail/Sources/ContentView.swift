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
    /// When the app was last put away, and when it was opened again.
    @State private var leftAt: Date?
    @State private var returnedAt: Date?
    @Environment(\.scenePhase) private var scenePhase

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
        .onChange(of: scenePhase) { _, phase in
            if phase == .background { leftAt = .now }
            if phase == .active { cameBack() }
        }
        .onChange(of: store.inbox.messages.first?.id) { _, _ in
            // New mail that came in while the app was away.
            guard let at = returnedAt, -at.timeIntervalSinceNow < 10 else { return }
            returnedAt = nil
            nav.showNewest()
        }
    }

    /// The app is opened again: the inbox starts at its newest email, not
    /// where it was left. Away for less than a minute it keeps its place,
    /// until new mail turns out to have come in.
    private func cameBack() {
        guard let left = leftAt else { return }
        leftAt = nil
        guard nav.path.isEmpty else { return }
        if -left.timeIntervalSinceNow < 60 { returnedAt = .now } else { nav.showNewest() }
    }

    /// A tapped notification: the workspace and the mailbox it arrived in, then the email.
    private func takePushTap() {
        guard let tap = env.takePushTap(), let target = MailLogic.notificationTarget(tap.values) else { return }
        Task {
            if let account = target.accountID,
               let other = await store.otherWorkspace(ofAccount: account, active: workspace.id),
               workspaces.contains(where: { $0.id == other }) {
                // The app starts over in that workspace, and takes the tap again there.
                store.preselect(workspace: other, accountID: account)
                env.chooseWorkspace(other)
                PushCenter.shared.pendingTap = tap
                return
            }
            open(target)
        }
    }

    private func open(_ target: NotificationTarget) {
        nav.showNewest()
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
