import SwiftUI
import WeldCore
import WeldUI

/// The settings every app has; WeldMeet's own are on the web (Settings, Apps).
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
                appName: MeetStrings.appName,
                person: person,
                workspace: workspace,
                workspaces: workspaces,
                appearance: $appearance
            )
        }
        .accessibilityIdentifier("settings")
    }
}
