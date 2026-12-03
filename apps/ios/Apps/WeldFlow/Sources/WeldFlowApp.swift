import SwiftUI
import WeldCore
import WeldUI

@main
struct WeldFlowApp: App {
    @UIApplicationDelegateAdaptor(WeldAppDelegate.self) private var delegate
    @State private var env: AppEnvironment
    @State private var store: FlowStore
    @State private var toaster = Toaster()
    @AppStorage(AppAppearance.storageKey(app: "weldflow")) private var appearance = AppAppearance.system
    @Environment(\.scenePhase) private var scenePhase

    init() {
        let info = Bundle.main.infoDictionary ?? [:]
        let server = (info["WeldEUServerURL"] as? String).flatMap(URL.init(string:)) ?? URL(string: "https://app.weldsuite.eu")!
        let env = AppEnvironment(
            app: AppIdentity(
                code: "weldflow",
                name: FlowStrings.appName,
                scheme: "weldflow",
                requiredModules: ["flow"],
                euServerURL: server,
                version: info["CFBundleShortVersionString"] as? String ?? "0",
                // The App Store page, set in Project.swift (`WeldAppStoreURL`).
                storeURL: (info["WeldAppStoreURL"] as? String).flatMap(URL.init(string:)) ?? URL(string: "https://apps.apple.com")!
            ),
            lockRequired: false,
            optionalLock: true,
            usesPush: true
        )
        _env = State(initialValue: env)
        _store = State(initialValue: FlowStore(env: env))
    }

    var body: some Scene {
        WindowGroup {
            SessionGate(
                env: env,
                branding: AppBranding(name: FlowStrings.appName, subtitle: FlowStrings.authSubtitle, logo: "Logo")
            ) { person, workspace, workspaces in
                ContentView(env: env, store: store, person: person, workspace: workspace, workspaces: workspaces, appearance: $appearance)
                    // Another workspace (or person) starts over: its own projects, tasks, labels and timer.
                    .id("\(person.id):\(workspace.id)")
            }
            .tint(Tokens.Palette.primary)
            .preferredColorScheme(appearance.colorScheme)
            .toastOverlay(toaster)
            // The Expo app's links: weldflow://project/<id>, weldflow://task/<project>/<task>, weldflow://time, …
            // (weldflow://sso-callback is the sign-in's; route(forLink:) has no page for it).
            .onOpenURL { url in
                if let route = FlowLogic.route(forLink: url.absoluteString) { FlowLinks.shared.pending = route }
            }
        }
        .onChange(of: scenePhase) { _, phase in
            switch phase {
            case .background: env.lock.didEnterBackground()
            case .active: env.lock.willEnterForeground()
            default: break
            }
        }
    }
}
