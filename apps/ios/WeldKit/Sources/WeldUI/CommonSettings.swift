import SwiftUI
import UIKit
import WeldCore

/// Light, dark, or the phone's setting. Kept per app with
/// `@AppStorage(AppAppearance.storageKey(app:))`.
public enum AppAppearance: String, CaseIterable, Identifiable, Sendable {
    case system, light, dark

    public static func storageKey(app: String) -> String { "\(app).appearance" }

    public var id: String { rawValue }

    public var colorScheme: ColorScheme? {
        switch self {
        case .system: nil
        case .light: .light
        case .dark: .dark
        }
    }

    public var label: String {
        switch self {
        case .system: CoreStrings.settingsSystem
        case .light: CoreStrings.settingsLight
        case .dark: CoreStrings.settingsDark
        }
    }
}

/// The settings every app has, as `Section`s for the app's own settings
/// `Form`, below its own: the workspace (and switching it), the app lock,
/// notifications, appearance, language, and the account with sign-out,
/// account deletion and the version. Accessibility identifiers:
/// `switch-workspace`, `app-lock`, `appearance`, `haptics`, `language`, `notifications`,
/// `sign-out`, `delete-account`.
public struct CommonSettingsSections: View {
    let env: AppEnvironment
    let appName: String
    let person: Person
    let workspace: WorkspaceRef
    let workspaces: [WorkspaceRef]
    @Binding var appearance: AppAppearance

    @AppStorage(Haptics.storageKey) private var haptics = true
    @State private var confirmSignOut = false
    @State private var deletingAccount = false
    @State private var notificationsAllowed: Bool?

    public init(
        env: AppEnvironment,
        appName: String,
        person: Person,
        workspace: WorkspaceRef,
        workspaces: [WorkspaceRef],
        appearance: Binding<AppAppearance>
    ) {
        self.env = env
        self.appName = appName
        self.person = person
        self.workspace = workspace
        self.workspaces = workspaces
        _appearance = appearance
    }

    public var body: some View {
        Section(CoreStrings.settingsWorkspace) {
            LabeledContent(CoreStrings.settingsWorkspace, value: workspace.name)
            if workspaces.count > 1 {
                NavigationLink {
                    WorkspaceSwitchView(env: env, current: workspace.id, workspaces: workspaces)
                } label: {
                    Text(CoreStrings.settingsSwitchWorkspace)
                }
                .accessibilityIdentifier("switch-workspace")
            }
        }

        if env.lock.isOptional, env.lock.hasScreenLock {
            let method = env.lock.biometryName ?? CoreStrings.settingsPasscode
            Section {
                Toggle(CoreStrings.settingsLock(method: method), isOn: Binding(
                    get: { env.lock.optionalEnabled },
                    set: { on in Task { _ = await env.lock.setEnabled(on, reason: CoreStrings.settingsLock(method: method)) } }
                ))
                .accessibilityIdentifier("app-lock")
            } header: {
                Text(CoreStrings.settingsSecurity)
            } footer: {
                Text(CoreStrings.settingsLockDescription(app: appName, method: method))
            }
        }

        Section {
            if env.push != nil {
                Button(action: openSystemSettings) {
                    LabeledContent(
                        CoreStrings.settingsNotifications,
                        value: notificationsAllowed == false ? CoreStrings.commonNone : CoreStrings.settingsNotificationsOn
                    )
                }
                .accessibilityIdentifier("notifications")
                .task { notificationsAllowed = await PushCenter.shared.isAuthorized() }
            }
            Picker(CoreStrings.settingsAppearance, selection: $appearance) {
                ForEach(AppAppearance.allCases) { option in
                    Text(option.label).tag(option)
                }
            }
            .accessibilityIdentifier("appearance")
            Toggle(CoreStrings.settingsHaptics, isOn: $haptics)
                .accessibilityIdentifier("haptics")
            // The app's language is iOS's per-app setting, on the app's page in Settings.
            Button(action: openSystemSettings) {
                LabeledContent(
                    CoreStrings.settingsLanguage,
                    value: Locale.current.localizedString(forLanguageCode: Locale.current.language.languageCode?.identifier ?? "en")?
                        .capitalized ?? ""
                )
            }
            .accessibilityIdentifier("language")
        } footer: {
            if env.push != nil, notificationsAllowed == false {
                Text(CoreStrings.settingsNotificationsOff(app: appName))
            }
        }

        Section {
            VStack(alignment: .leading) {
                Text(person.name ?? person.email ?? "")
                if person.name != nil, let email = person.email {
                    Text(email).font(.inter(.footnote)).foregroundStyle(.quiet)
                }
            }
            LabeledContent(CoreStrings.settingsServer, value: env.serverName)
            Button(CoreStrings.settingsSignOut, role: .destructive) { confirmSignOut = true }
                .darkText(Tokens.Status.danger)
                .accessibilityIdentifier("sign-out")
                // On the button rather than the section, so the popover iOS
                // shows it in points at Sign out.
                .confirmationDialog(CoreStrings.settingsSignOutTitle(app: appName), isPresented: $confirmSignOut, titleVisibility: .visible) {
                    Button(CoreStrings.settingsSignOut, role: .destructive) { Task { await env.signOut() } }
                        .accessibilityIdentifier("confirm-sign-out")
                } message: {
                    Text(CoreStrings.settingsSignOutMessage(app: appName))
                }
            // Account deletion in the app (App Store guideline 5.1.1(v)).
            Button(CoreStrings.settingsDeleteAccount, role: .destructive) { deletingAccount = true }
                .darkText(Tokens.Status.danger)
                .accessibilityIdentifier("delete-account")
                .sheet(isPresented: $deletingAccount) { DeleteAccountView(env: env) }
        } header: {
            Text(CoreStrings.settingsAccount)
        } footer: {
            Text(CoreStrings.settingsVersion(version: env.app.version))
        }
    }

    private func openSystemSettings() {
        if let url = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(url) }
    }
}

/// The workspace list from settings; closes once one is chosen.
private struct WorkspaceSwitchView: View {
    let env: AppEnvironment
    let current: String
    let workspaces: [WorkspaceRef]
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        WorkspacePicker(workspaces: workspaces, current: current) { id in
            env.chooseWorkspace(id)
            dismiss()
        }
    }
}
