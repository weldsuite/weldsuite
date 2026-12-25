import SwiftUI
import WeldCore
import WeldUI

/// The settings every app has; WeldDrive's own (public links) are the admin's, on the web.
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
                appName: DriveStrings.appName,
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
