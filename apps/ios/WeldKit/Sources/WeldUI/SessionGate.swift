import SwiftUI
import WeldCore

/// How the app presents itself on the screens around it.
public struct AppBranding {
    public let name: String
    public let subtitle: String
    /// An image in the app's asset catalog.
    public let logo: String

    public init(name: String, subtitle: String, logo: String) {
        self.name = name
        self.subtitle = subtitle
        self.logo = logo
    }
}

/// Everything between launch and the app's own screens: the server check,
/// the update gate, WeldID sign-in, the workspace choice and the app lock.
/// Shows `content` only for a signed-in person in a workspace, unlocked.
public struct SessionGate<Content: View>: View {
    let env: AppEnvironment
    let branding: AppBranding
    let content: (_ person: Person, _ workspace: WorkspaceRef, _ workspaces: [WorkspaceRef]) -> Content

    public init(
        env: AppEnvironment,
        branding: AppBranding,
        @ViewBuilder content: @escaping (_ person: Person, _ workspace: WorkspaceRef, _ workspaces: [WorkspaceRef]) -> Content
    ) {
        self.env = env
        self.branding = branding
        self.content = content
    }

    public var body: some View {
        Group {
            switch env.state {
            case .booting:
                ProgressView()
            case let .serverUnavailable(problem, server):
                MessageView(
                    title: branding.name,
                    message: problemText(problem, server: server),
                    primary: (CoreStrings.commonTryAgain, { Task { await env.start() } })
                )
            case let .updateRequired(storeURL):
                MessageView(
                    title: CoreStrings.updateTitle(app: branding.name),
                    message: CoreStrings.updateDescription(app: branding.name),
                    primary: (CoreStrings.updateButton, { UIApplication.shared.open(storeURL) })
                )
            case .signedOut:
                SignInView(env: env, branding: branding)
                    .panelScreen("sign-in")
            case let .choosingWorkspace(person, loading, workspaces):
                WorkspaceChoiceView(env: env, person: person, loading: loading, workspaces: workspaces)
                    .panelScreen("workspaces")
            case let .ready(person, workspace, workspaces):
                if env.lock.isRequired, !env.lock.hasScreenLock {
                    MessageView(
                        title: CoreStrings.lockNoScreenLockTitle,
                        message: CoreStrings.lockNoScreenLockDescription(app: branding.name),
                        primary: (CoreStrings.lockOpenSettings, {
                            if let url = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(url) }
                        })
                    )
                } else if env.lock.isLocked {
                    LockView(lock: env.lock, branding: branding)
                } else {
                    content(person, workspace, workspaces)
                        .modifier(EnterWorkspace(env: env, workspace: workspace.id))
                }
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .pageSurface()
        .modifier(StartEnvironment(env: env))
        .modifier(PanelSession(env: env))
        .weldStyle()
    }

    private func problemText(_ problem: ServerProblem, server: String) -> String {
        switch problem {
        case .unreachable: CoreStrings.serverUnreachable(server: server)
        case .notWeldSuite: CoreStrings.serverNotWeldsuite(server: server)
        case .noMobileSignIn: CoreStrings.serverNoMobileSignIn(server: server)
        case .appUnavailable: CoreStrings.serverAppUnavailable(app: branding.name, server: server)
        }
    }
}

// SessionGate is generic over the app's content, so a release build
// specializes its body inside the app. SwiftUI's `task` modifiers there
// (Xcode 26's back-deployed `task(id:name:priority:…)`) then need the
// back-deployment copy the compiler only emits into a module that calls
// `task` itself: an app that never does (WeldDesk) fails to link. Private
// modifiers keep the `task` calls compiled here.

/// Tells the environment which workspace the person is in.
private struct EnterWorkspace: ViewModifier {
    let env: AppEnvironment
    let workspace: String

    func body(content: Content) -> some View {
        content.task(id: workspace) { await env.didEnterWorkspace(workspace) }
    }
}

/// Loads the server and the session the first time the gate shows.
private struct StartEnvironment: ViewModifier {
    let env: AppEnvironment

    func body(content: Content) -> some View {
        content.task { if case .booting = env.state, env.session == nil { await env.start() } }
    }
}

/// A full screen with a title, an explanation and up to two actions.
public struct MessageView: View {
    let title: String
    let message: String?
    var primary: (String, () -> Void)?
    var secondary: (String, () -> Void)?

    public init(title: String, message: String?, primary: (String, () -> Void)? = nil, secondary: (String, () -> Void)? = nil) {
        self.title = title
        self.message = message
        self.primary = primary
        self.secondary = secondary
    }

    public var body: some View {
        VStack(spacing: Tokens.Spacing.m) {
            Text(title).font(.inter(.title2, weight: .bold)).multilineTextAlignment(.center)
            if let message {
                Text(message).foregroundStyle(.quiet).multilineTextAlignment(.center)
            }
            if let primary {
                Button(primary.0) {
                    primary.1()
                }
                    .buttonStyle(.prominent)
                    .controlSize(.large)
                    .padding(.top, Tokens.Spacing.s)
            }
            if let secondary {
                Button(secondary.0) {
                    secondary.1()
                }
            }
        }
        .padding(Tokens.Spacing.xl)
        .frame(maxWidth: 420)
    }
}

/// Sign-in: the app's logo and name side by side with its line under them in
/// the middle, and at the bottom,
/// in thumb reach, a black pill to sign in. No button to create an account:
/// App Store guideline 3.1.1 (see `AppEnvironment.signIn`).
private struct SignInView: View {
    let env: AppEnvironment
    let branding: AppBranding
    @State private var busy = false
    @State private var error: String?

    var body: some View {
        VStack(spacing: 0) {
            Spacer(minLength: Tokens.Spacing.xl)
            VStack(spacing: Tokens.Spacing.m) {
                // The logo and the name side by side, as a wordmark.
                HStack(spacing: 12) {
                    Image(branding.logo)
                        .resizable()
                        .scaledToFit()
                        .frame(width: 44, height: 44)
                    Text(branding.name)
                        .font(.inter(size: 32, weight: .bold))
                        .tracking(-0.5)
                }
                .accessibilityElement(children: .combine)
                Text(branding.subtitle)
                    .font(.inter(.body))
                    .foregroundStyle(Tokens.Palette.mutedForeground)
                    .multilineTextAlignment(.center)
                if let error {
                    Text(error)
                        .font(.inter(.subheadline))
                        .foregroundStyle(Tokens.Status.danger)
                        .multilineTextAlignment(.center)
                        .padding(.top, Tokens.Spacing.s)
                }
            }
            Spacer(minLength: Tokens.Spacing.xl)
            VStack(spacing: 10) {
                SwiftUI.Button {
                    start()
                } label: {
                    ZStack {
                        Text(CoreStrings.signInButton).opacity(busy ? 0 : 1)
                        if busy { ProgressView().tint(Tokens.Palette.background) }
                    }
                    .modifier(FilledPill())
                }
                .buttonStyle(PillPress())
                .disabled(busy)
                .accessibilityIdentifier("sign-in")
            }
        }
        .padding(.horizontal, Tokens.Spacing.xl)
        .padding(.bottom, Tokens.Spacing.m)
        .frame(maxWidth: 420)
    }

    private func start() {
        busy = true
        error = nil
        Task {
            switch await env.signIn() {
            case .signedIn, .cancelled: error = nil
            case .unreachable: error = CoreStrings.signInUnreachable
            case .failed: error = CoreStrings.signInFailed
            }
            busy = false
        }
    }
}

/// The app lock: the app's logo and "is locked" in the middle, and the unlock
/// button at the bottom, in thumb reach, like sign-in.
///
/// Face ID or Touch ID asks straight away, on top of this screen. With only a
/// passcode, iOS covers the whole screen with its own passcode page, which an
/// app can't style, so that one waits for the button.
private struct LockView: View {
    let lock: AppLock
    let branding: AppBranding

    var body: some View {
        let biometry = lock.biometryName
        VStack(spacing: 0) {
            Spacer(minLength: Tokens.Spacing.xl)
            VStack(spacing: Tokens.Spacing.l) {
                Image(branding.logo)
                    .resizable()
                    .scaledToFit()
                    .frame(width: 76, height: 76)
                    .accessibilityHidden(true)
                Text(CoreStrings.lockTitle(app: branding.name))
                    .font(.inter(.title2, weight: .bold))
                    .multilineTextAlignment(.center)
            }
            Spacer(minLength: Tokens.Spacing.xl)
            SwiftUI.Button(action: unlock) {
                HStack(spacing: 10) {
                    // Apple's own mark for the check that is about to run.
                    if let symbol = symbol(of: biometry) {
                        Image(systemName: symbol).font(.system(size: 22)).accessibilityHidden(true)
                    }
                    Text(CoreStrings.lockUnlock)
                }
                .modifier(FilledPill())
            }
            .buttonStyle(PillPress())
            .accessibilityIdentifier("unlock")
        }
        .padding(.horizontal, Tokens.Spacing.xl)
        .padding(.bottom, Tokens.Spacing.m)
        .frame(maxWidth: 420)
        .task { if biometry != nil { unlock() } }
    }

    private func symbol(of biometry: String?) -> String? {
        switch biometry {
        case "Face ID": "faceid"
        case "Touch ID": "touchid"
        case "Optic ID": "opticid"
        default: nil
        }
    }

    private func unlock() {
        Task { _ = await lock.unlock(reason: CoreStrings.lockTitle(app: branding.name)) }
    }
}
