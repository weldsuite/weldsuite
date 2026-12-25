import SwiftUI
import WeldCore
import WeldUI

@main
struct WeldAgentApp: App {
    @UIApplicationDelegateAdaptor(WeldAppDelegate.self) private var delegate
    @State private var env: AppEnvironment
    @State private var store: AgentStore
    @State private var toaster = Toaster()
    @AppStorage(AppAppearance.storageKey(app: "weldagent")) private var appearance = AppAppearance.system
    @Environment(\.scenePhase) private var scenePhase

    init() {
        let info = Bundle.main.infoDictionary ?? [:]
        let server = (info["WeldEUServerURL"] as? String).flatMap(URL.init(string:)) ?? URL(string: "https://app.weldsuite.eu")!
        let env = AppEnvironment(
            app: AppIdentity(
                code: "weldagent",
                name: AgentStrings.appName,
                scheme: AgentLogic.scheme,
                requiredModules: ["agent"],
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
        _store = State(initialValue: AgentStore(env: env))
    }

    var body: some Scene {
        WindowGroup {
            SessionGate(
                env: env,
                branding: AppBranding(name: AgentStrings.appName, subtitle: AgentStrings.authSubtitle, logo: "Logo")
            ) { person, workspace, workspaces in
                AIConsentGate(env: env, person: person) {
                    ContentView(env: env, store: store, person: person, workspace: workspace, workspaces: workspaces, appearance: $appearance)
                }
                // Another workspace (or person) starts over: its own agents, chats and credits.
                .id("\(person.id):\(workspace.id)")
            }
            .preferredColorScheme(appearance.colorScheme)
            .toastOverlay(toaster)
            // The Expo app's links: weldagent://chat/<id>, weldagent://agent/<id>, weldagent://credits, …
            .onOpenURL { url in
                if let route = AgentLogic.route(forLink: url.absoluteString) { AgentLinks.shared.pending = route }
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
