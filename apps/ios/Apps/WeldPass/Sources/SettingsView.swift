import SwiftUI
import WeldCore
import WeldUI

/// The workspace, the server, the lock and the account.
struct SettingsView: View {
    let env: AppEnvironment
    let store: PassStore
    let person: Person
    let workspace: WorkspaceRef
    let workspaces: [WorkspaceRef]

    @State private var confirmSignOut = false
    @State private var switching = false
    @AppStorage(Appearance.storageKey) private var appearance = Appearance.system
    @AppStorage(Haptics.storageKey) private var haptics = true

    var body: some View {
        List {
            Section(PassStrings.settingsWorkspace) {
                if workspaces.count > 1 {
                    Button {
                        switching = true
                    } label: {
                        LabeledContent(workspace.name, value: PassStrings.settingsSwitchWorkspace)
                    }
                    .accessibilityIdentifier("switch-workspace")
                } else {
                    Text(workspace.name)
                }
            }

            Section(PassStrings.settingsServer) {
                Text(env.serverName)
            }

            Section {
                Text(PassStrings.settingsLock(method: env.lock.biometryName ?? PassStrings.lockBiometrics))
                NavigationLink(PassStrings.settingsHealth, value: PassScreen.health)
                    .accessibilityIdentifier("password-health")
            } header: {
                Text(PassStrings.settingsSecurity)
            } footer: {
                Text(PassStrings.settingsLockAlwaysOn)
            }

            OfflineSection(offline: store.offline, person: person, workspace: workspace)
            AutofillSection(offline: store.offline)

            Section(PassStrings.settingsAppearance) {
                Picker(PassStrings.settingsAppearance, selection: $appearance) {
                    ForEach(Appearance.allCases) { option in Text(option.label).tag(option) }
                }
                .pickerStyle(.segmented)
                .accessibilityIdentifier("appearance")
                Toggle(CoreStrings.settingsHaptics, isOn: $haptics)
                    .accessibilityIdentifier("haptics")
                // The app's language is iOS's per-app setting, in the app's page in Settings.
                Button {
                    if let url = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(url) }
                } label: {
                    LabeledContent(
                        PassStrings.settingsLanguage,
                        value: Locale.current.localizedString(forLanguageCode: Locale.current.language.languageCode?.identifier ?? "en")?
                            .capitalized ?? ""
                    )
                }
                .accessibilityIdentifier("language")
            }

            Section(PassStrings.settingsAccount) {
                VStack(alignment: .leading) {
                    Text(person.name ?? person.email ?? "")
                    if person.name != nil, let email = person.email {
                        Text(email).font(.inter(.subheadline)).foregroundStyle(.quiet)
                    }
                }
                Button(PassStrings.settingsSignOut, role: .destructive) { confirmSignOut = true }
                    .accessibilityIdentifier("sign-out")
                    // On the button rather than the list, so the popover iOS
                    // shows it in points at Sign out.
                    .confirmationDialog(PassStrings.settingsSignOutTitle, isPresented: $confirmSignOut, titleVisibility: .visible) {
                        Button(PassStrings.settingsSignOut, role: .destructive) {
                            store.clear()
                            Task {
                                // Revoke this phone and wipe its copies and key first: signing
                                // out takes the token the revoke needs.
                                await store.offline.signOut()
                                await env.signOut()
                            }
                        }
                        .accessibilityIdentifier("confirm-sign-out")
                        Button(PassStrings.commonCancel, role: .cancel) {}
                    } message: {
                        Text(PassStrings.settingsSignOutMessage)
                    }
            }

            Section {
                let version = Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? ""
                Text(PassStrings.settingsVersion(version: version))
                    .font(.inter(.footnote))
                    .foregroundStyle(.quiet)
                    .frame(maxWidth: .infinity)
            }
            .listRowBackground(Color.clear)
        }
        .sheet(isPresented: $switching) {
            NavigationStack {
                WorkspacePicker(workspaces: workspaces, current: workspace.id) { id in
                    switching = false
                    env.chooseWorkspace(id)
                }
            }
        }
    }
}
