import SwiftUI
import WeldCore
import WeldUI

/// WeldMail's own settings (new mailboxes, subscriptions, signatures, the offline outbox), then the shared ones.
struct SettingsView: View {
    let env: AppEnvironment
    let store: MailStore
    let person: Person
    let workspace: WorkspaceRef
    let workspaces: [WorkspaceRef]
    @Binding var appearance: AppAppearance

    @Environment(MailNavigator.self) private var nav

    var body: some View {
        Form {
            Section {
                if env.isAvailable("mail-free-addresses") || env.isAvailable("mail-domains") {
                    Button {
                        nav.open(.addAccount)
                    } label: {
                        Label(MailStrings.settingsAddAccount, systemImage: "plus.circle")
                    }
                    .accessibilityIdentifier("settings-add-account")
                }
                Button {
                    nav.open(.subscriptions)
                } label: {
                    Label(MailStrings.settingsSubscriptions, systemImage: "envelope.badge.shield.half.filled")
                }
                .accessibilityIdentifier("settings-subscriptions")
                Button {
                    nav.open(.signatures)
                } label: {
                    Label(MailStrings.settingsSignatures, systemImage: "signature")
                }
                .accessibilityIdentifier("settings-signatures")
                HStack(alignment: .firstTextBaseline) {
                    // The status and the explanation in the label's title, so
                    // they line up under "Offline outbox", as the rows above
                    // do, rather than under the icon.
                    Label {
                        VStack(alignment: .leading, spacing: Tokens.Spacing.xs) {
                            Text(MailStrings.settingsOutbox)
                            Text(store.pending == 0 ? MailStrings.settingsOutboxEmpty : MailStrings.settingsOutboxWaiting(store.pending))
                                .font(.inter(.footnote))
                            Text(MailStrings.settingsOutboxDescription)
                                .font(.inter(.footnote))
                                .foregroundStyle(.quiet)
                        }
                    } icon: {
                        Image(systemName: "arrow.triangle.2.circlepath")
                    }
                    Spacer()
                    if store.pending > 0 {
                        Button(MailStrings.settingsSendNow) {
                            Task { await store.flush() }
                        }
                        .buttonStyle(.borderless)
                        .accessibilityIdentifier("settings-sync-now")
                    }
                }
                .accessibilityIdentifier("settings-outbox")
            } header: {
                Text(MailStrings.settingsMail)
            }
            CommonSettingsSections(
                env: env,
                appName: MailStrings.appName,
                person: person,
                workspace: workspace,
                workspaces: workspaces,
                appearance: $appearance
            )
        }
        .pageSurface()
        .accessibilityIdentifier("settings-list")
        .navigationTitle(CoreStrings.settingsTitle)
    }
}
