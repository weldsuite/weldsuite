import SwiftUI
import WeldCore
import WeldUI

// The app: `MainActivity.kt` and `WeldCRMApplication.kt` in the Android app.
// Android's one notification channel (`default`, "WeldCRM Notifications") has
// no iOS counterpart: iOS has no channels, and the other apps set none.

@main
struct WeldCRMApp: App {
    @UIApplicationDelegateAdaptor(WeldAppDelegate.self) private var delegate
    @State private var env: AppEnvironment
    @State private var store: CRMStore
    @State private var toaster = Toaster()
    @AppStorage(AppAppearance.storageKey(app: "weldcrm")) private var appearance = AppAppearance.system
    @Environment(\.scenePhase) private var scenePhase

    init() {
        // Every icon in WeldCRM is Lucide's, the back arrow too.
        WeldBarOptions.lucideBackArrow = true
        let info = Bundle.main.infoDictionary ?? [:]
        let server = (info["WeldEUServerURL"] as? String).flatMap(URL.init(string:)) ?? URL(string: "https://app.weldsuite.eu")!
        let env = AppEnvironment(
            app: AppIdentity(
                code: "weldcrm",
                name: CRMStrings.appName,
                scheme: "weldcrm",
                requiredModules: ["crm"],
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
        _store = State(initialValue: CRMStore(env: env))
    }

    var body: some Scene {
        WindowGroup {
            SessionGate(
                env: env,
                branding: AppBranding(name: CRMStrings.appName, subtitle: CRMStrings.authSubtitle, logo: "Logo")
            ) { person, workspace, workspaces in
                ContentView(env: env, store: store, person: person, workspace: workspace, workspaces: workspaces, appearance: $appearance)
                    // Another workspace (or person) starts over: nothing cached carries over.
                    .id("\(person.id):\(workspace.id)")
            }
            .tint(Tokens.Palette.primary)
            .preferredColorScheme(appearance.colorScheme)
            .toastOverlay(toaster)
            // The Expo app's links: weldcrm://company/<id>, weldcrm://deal/<id>, weldcrm://tasks?new=1, …
            // (weldcrm://sso-callback is the sign-in's; routeForLink has no page for it).
            .onOpenURL { url in
                if let route = CRMLogic.routeForLink(url.absoluteString) { CRMLinks.shared.pending = route }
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
