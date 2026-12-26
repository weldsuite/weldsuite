import SwiftUI
import WeldCore
import WeldUI

@main
struct WeldDriveApp: App {
    @UIApplicationDelegateAdaptor(WeldAppDelegate.self) private var delegate
    @State private var env: AppEnvironment
    @State private var store: DriveStore
    @State private var files: FileCache
    @State private var uploader: Uploader
    @State private var toaster = Toaster()
    @AppStorage(AppAppearance.storageKey(app: "welddrive")) private var appearance = AppAppearance.system
    @Environment(\.scenePhase) private var scenePhase

    init() {
        let info = Bundle.main.infoDictionary ?? [:]
        let server = (info["WeldEUServerURL"] as? String).flatMap(URL.init(string:)) ?? URL(string: "https://app.weldsuite.eu")!
        let env = AppEnvironment(
            app: AppIdentity(
                code: "welddrive",
                name: DriveStrings.appName,
                scheme: "welddrive",
                // Files are part of the core platform, which every server runs.
                requiredModules: ["core"],
                euServerURL: server,
                version: info["CFBundleShortVersionString"] as? String ?? "0",
                // The App Store page, set in Project.swift (`WeldAppStoreURL`).
                storeURL: (info["WeldAppStoreURL"] as? String).flatMap(URL.init(string:)) ?? URL(string: "https://apps.apple.com")!
            ),
            lockRequired: false,
            optionalLock: true,
            usesPush: true
        )
        let store = DriveStore(env: env)
        _env = State(initialValue: env)
        _store = State(initialValue: store)
        _files = State(initialValue: FileCache(store: store))
        _uploader = State(initialValue: Uploader(store: store))
    }

    var body: some Scene {
        WindowGroup {
            SessionGate(
                env: env,
                branding: AppBranding(name: DriveStrings.appName, subtitle: DriveStrings.authSubtitle, logo: "Logo")
            ) { person, workspace, workspaces in
                ContentView(
                    drive: Drive(env: env, store: store, files: files, uploader: uploader, toaster: toaster, person: person, workspace: workspace),
                    workspaces: workspaces,
                    appearance: $appearance
                )
                // Another workspace (or person) starts over: its own folders, and none of the last one's files.
                .id("\(person.id):\(workspace.id)")
            }
            .preferredColorScheme(appearance.colorScheme)
            .toastOverlay(toaster)
            // welddrive://file/<id>, welddrive://folder/<id>.
            .onOpenURL { url in
                if let route = DriveLogic.route(forLink: url.absoluteString) { DriveLinks.shared.pending = route }
            }
            // Signed out: nothing the person opened stays on the phone.
            .onChange(of: env.state) { _, state in
                guard state == .signedOut else { return }
                files.clear()
                PlatformPage.forget()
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
