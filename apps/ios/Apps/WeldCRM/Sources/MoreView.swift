import SwiftUI
import UIKit
import WeldCore
import WeldUI

// Settings, opened from the avatar in each tab's header (the More tab is gone).

/// The settings every app has: the workspace and switching it, the app lock,
/// notifications, appearance, language, the account and sign-out. Tags
/// `settings` plus those of `CommonSettingsSections`.
struct SettingsView: View {
    let env: AppEnvironment
    let person: Person
    let workspace: WorkspaceRef
    let workspaces: [WorkspaceRef]
    @Binding var appearance: AppAppearance

    var body: some View {
        Form {
            CommonSettingsSections(
                env: env,
                appName: CRMStrings.appName,
                person: person,
                workspace: workspace,
                workspaces: workspaces,
                appearance: $appearance
            )
        }
        .accessibilityIdentifier("settings")
        .navigationTitle(CoreStrings.settingsTitle)
        .navigationBarTitleDisplayMode(.inline)
    }
}

/// Who is signed in, for the avatar at the right of each tab's header.
struct CRMAccount {
    let env: AppEnvironment
    let person: Person
    let workspace: WorkspaceRef
    let workspaces: [WorkspaceRef]
}

private struct CRMAccountKey: EnvironmentKey {
    static let defaultValue: CRMAccount? = nil
}

extension EnvironmentValues {
    /// Set on each tab's first screen: its header shows the avatar.
    var crmAccount: CRMAccount? {
        get { self[CRMAccountKey.self] }
        set { self[CRMAccountKey.self] = newValue }
    }
}

/// The signed-in person's avatar in a tab's header: the menu for settings,
/// notes and the workspaces, as WeldDesk's.
struct CRMAvatarMenu: View {
    let account: CRMAccount
    let nav: CRMNav

    @Environment(\.displayScale) private var displayScale
    @Environment(\.colorScheme) private var colorScheme

    private var env: AppEnvironment { account.env }
    private var person: Person { account.person }
    private var workspace: WorkspaceRef { account.workspace }
    private var workspaces: [WorkspaceRef] { account.workspaces }

    var body: some View { menu }

    /// The avatar drawn as an image, so the toolbar sets it in a round glass button.
    private var avatarImage: Image {
        let renderer = ImageRenderer(content:
            AvatarView(name: person.name ?? person.email, size: 32)
                .clipShape(RoundedRectangle(cornerRadius: 13, style: .continuous))
                .environment(\.colorScheme, colorScheme)
        )
        renderer.scale = displayScale
        guard let image = renderer.uiImage else { return Image("lucide-user") }
        return Image(uiImage: image).renderingMode(.original)
    }

    private var menu: some View {
        Menu {
            Section(person.email ?? person.name ?? "") {
                Button {
                    nav.open(.settings)
                } label: {
                    Label(CoreStrings.settingsTitle, image: "lucide-settings")
                }
                .accessibilityIdentifier("open-settings")
                Button {
                    nav.open(.notes)
                } label: {
                    Label(CRMStrings.moreNotes, image: "lucide-sticky-note")
                }
                .accessibilityIdentifier("open-notes")
            }
            Section(CoreStrings.settingsSwitchWorkspace) {
                ForEach(workspaces.isEmpty ? [workspace] : workspaces) { option in
                    Button {
                        if option.id != workspace.id { env.chooseWorkspace(option.id) }
                    } label: {
                        let name = option.name.isEmpty ? CoreStrings.settingsWorkspace : option.name
                        if option.id == workspace.id {
                            Label(name, image: "lucide-check")
                        } else {
                            Text(name)
                        }
                    }
                    .accessibilityIdentifier("workspace-\(option.id)")
                }
            }
        } label: {
            avatarImage
        }
        .accessibilityLabel(CoreStrings.settingsAccount)
        .accessibilityIdentifier("open-account")
    }
}
