import SwiftUI
import WeldCore
import WeldUI

@main
struct WeldMeetApp: App {
    @UIApplicationDelegateAdaptor(WeldAppDelegate.self) private var delegate
    @State private var env: AppEnvironment
    @State private var store: MeetStore
    /// The meeting the person is in, if any: it outlives the screens and the workspace's tabs.
    @State private var room: MeetingRoom
    @State private var toaster = Toaster()
    @AppStorage(AppAppearance.storageKey(app: "weldmeet")) private var appearance = AppAppearance.system
    @Environment(\.scenePhase) private var scenePhase

    init() {
        let info = Bundle.main.infoDictionary ?? [:]
        let server = (info["WeldEUServerURL"] as? String).flatMap(URL.init(string:)) ?? URL(string: "https://app.weldsuite.eu")!
        let env = AppEnvironment(
            app: AppIdentity(
                code: "weldmeet",
                name: MeetStrings.appName,
                scheme: "weldmeet",
                requiredModules: ["meet"],
                euServerURL: server,
                version: info["CFBundleShortVersionString"] as? String ?? "0",
                // The App Store page, set in Project.swift (`WeldAppStoreURL`).
                storeURL: (info["WeldAppStoreURL"] as? String).flatMap(URL.init(string:)) ?? URL(string: "https://apps.apple.com")!
            ),
            lockRequired: false,
            optionalLock: true,
            usesPush: true
        )
        let store = MeetStore(env: env)
        _env = State(initialValue: env)
        _store = State(initialValue: store)
        _room = State(initialValue: MeetingRoom(env: env, store: store))
    }

    var body: some Scene {
        WindowGroup {
            SessionGate(
                env: env,
                branding: AppBranding(name: MeetStrings.appName, subtitle: MeetStrings.authSubtitle, logo: "Logo")
            ) { person, workspace, workspaces in
                ContentView(
                    env: env,
                    store: store,
                    room: room,
                    person: person,
                    workspace: workspace,
                    workspaces: workspaces,
                    appearance: $appearance
                )
                // Another workspace (or person) starts over, on its own tabs.
                .id("\(person.id):\(workspace.id)")
            }
            .tint(Tokens.Palette.primary)
            .preferredColorScheme(appearance.colorScheme)
            .toastOverlay(toaster)
            // weldmeet://meeting/<id>, weldmeet://join/<code>, weldmeet://new, …
            .onOpenURL { url in
                if let route = MeetLogic.route(forLink: url.absoluteString) { MeetLinks.shared.pending = route }
            }
            // A meeting belongs to its workspace and its person: out of it once they change.
            .onChange(of: env.state) { _, state in leaveIfElsewhere(state) }
        }
        .onChange(of: scenePhase) { _, phase in
            switch phase {
            case .background: env.lock.didEnterBackground()
            case .active: env.lock.willEnterForeground()
            default: break
            }
        }
    }

    private func leaveIfElsewhere(_ state: SessionState) {
        guard room.phase != .idle else { return }
        switch state {
        // Still starting up or the server is briefly away: the meeting may go on.
        case .booting, .serverUnavailable:
            return
        case let .ready(_, workspace, _):
            if let meetingWorkspace = room.workspaceID, meetingWorkspace != workspace.id { room.leave() }
        case .signedOut, .choosingWorkspace, .updateRequired:
            room.leave()
        }
    }
}
