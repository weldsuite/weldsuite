import SwiftUI
import UIKit
import WeldCore
import WeldUI

/// WeldSuite's privacy pages, as the Expo app linked them.
enum FlowPages {
    static let privacy = URL(string: "https://www.weldsuite.eu/privacy")
    static let terms = URL(string: "https://www.weldsuite.eu/terms")
    static let support = URL(string: "mailto:privacy@weldsuite.com?subject=Privacy%20Inquiry")
}

/// Tapping the theme row steps through the same three choices as Settings.
func nextAppearance(_ current: AppAppearance) -> AppAppearance {
    switch current {
    case .system: .light
    case .light: .dark
    case .dark: .system
    }
}

/// The More tab: the account, My time, settings shortcuts and sign-out.
struct MoreView: View {
    let env: AppEnvironment
    let person: Person
    let workspace: WorkspaceRef
    @Binding var appearance: AppAppearance
    let open: (FlowRoute) -> Void
    @State private var confirmSignOut = false
    @State private var notificationsOn: Bool?
    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.scenePhase) private var scenePhase

    var body: some View {
        List {
            Section(FlowStrings.moreAccount) {
                MoreRow(
                    systemImage: "building.2",
                    title: nonBlank(person.name) ?? nonBlank(person.email) ?? FlowStrings.commonDash,
                    subtitle: [nonBlank(person.email), nonBlank(workspace.name)].compactMap { $0 }.joined(separator: " · ").nilIfEmpty
                )
                .accessibilityIdentifier("more-account")
            }
            Section(FlowStrings.moreWorkspace) {
                Button { open(.time) } label: {
                    MoreRow(systemImage: "clock", title: FlowStrings.timeMyTime, subtitle: FlowStrings.timeMyTimeSub, tint: FlowColors.blue, chevron: true)
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("more-my-time")
            }
            Section(FlowStrings.morePreferences) {
                Button { open(.settings) } label: {
                    MoreRow(systemImage: "gearshape", title: FlowStrings.moreSettings, subtitle: FlowStrings.moreSettingsSub, chevron: true)
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("more-settings")
                Button { appearance = nextAppearance(appearance) } label: {
                    MoreRow(systemImage: colorScheme == .dark ? "moon" : "sun.max", title: FlowStrings.moreTheme, subtitle: themeLabel, tint: FlowColors.orange)
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("more-theme")
                Button(action: openNotifications) {
                    MoreRow(
                        systemImage: "bell",
                        title: FlowStrings.moreNotifications,
                        subtitle: notificationsOn == false ? FlowStrings.moreNotificationsOff : FlowStrings.moreNotificationsOn,
                        tint: FlowColors.orange,
                        chevron: true
                    )
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("more-notifications")
                Button { open(.privacy) } label: {
                    MoreRow(systemImage: "shield", title: FlowStrings.morePrivacy, subtitle: FlowStrings.morePrivacySub, tint: FlowColors.emerald, chevron: true)
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("more-privacy")
            }
            Section {
                Button(role: .destructive) { confirmSignOut = true } label: {
                    Label(FlowStrings.moreSignOut, systemImage: "rectangle.portrait.and.arrow.right")
                        .font(.inter(.body, weight: .semibold))
                        .foregroundStyle(Tokens.Status.danger)
                }
                .accessibilityIdentifier("sign-out")
                .confirmationDialog(CoreStrings.settingsSignOutTitle(app: FlowStrings.appName), isPresented: $confirmSignOut, titleVisibility: .visible) {
                    Button(FlowStrings.moreSignOut, role: .destructive) { Task { await env.signOut() } }
                        .accessibilityIdentifier("confirm-sign-out")
                } message: {
                    Text(CoreStrings.settingsSignOutMessage(app: FlowStrings.appName))
                }
            }
        }
        .accessibilityIdentifier("more")
        .navigationTitle(FlowStrings.moreTitle)
        // Read the permission again whenever the app comes back (from the system settings).
        .task(id: scenePhase) {
            if scenePhase == .active { notificationsOn = await PushCenter.shared.isAuthorized() }
        }
    }

    private var themeLabel: String {
        switch appearance {
        case .system: FlowStrings.moreThemeSystem
        case .light: FlowStrings.moreThemeLight
        case .dark: FlowStrings.moreThemeDark
        }
    }

    /// iOS asks once (at sign-in); after that the answer is changed in the app's page in Settings.
    private func openNotifications() {
        if let url = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(url) }
    }

    private func nonBlank(_ text: String?) -> String? {
        guard let text, !text.trimmingCharacters(in: .whitespaces).isEmpty else { return nil }
        return text
    }
}

private extension String {
    var nilIfEmpty: String? { isEmpty ? nil : self }
}

private struct MoreRow: View {
    let systemImage: String
    let title: String
    var subtitle: String?
    var tint: Color = Tokens.Palette.mutedForeground
    var chevron = false

    var body: some View {
        HStack(spacing: Tokens.Spacing.m) {
            IconTile(systemImage: systemImage, tint: tint)
            VStack(alignment: .leading, spacing: 2) {
                Text(title)
                    .font(.inter(.body, weight: .medium))
                    .foregroundStyle(Tokens.Palette.foreground)
                    .lineLimit(1)
                if let subtitle {
                    Text(subtitle)
                        .font(.inter(.caption))
                        .foregroundStyle(Tokens.Palette.mutedForeground)
                        .lineLimit(1)
                }
            }
            Spacer(minLength: 0)
            if chevron {
                Image(systemName: "chevron.right")
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(Tokens.Palette.mutedForeground)
            }
        }
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }
}

/// Settings: the way to Privacy & account first, then the settings every app
/// shares (workspace, lock, notifications, appearance, language, and the
/// account with sign-out and account deletion).
struct FlowSettingsView: View {
    let env: AppEnvironment
    let person: Person
    let workspace: WorkspaceRef
    let workspaces: [WorkspaceRef]
    @Binding var appearance: AppAppearance
    let open: (FlowRoute) -> Void

    var body: some View {
        Form {
            Section(FlowStrings.settingsPrivacy) {
                Button { open(.privacy) } label: {
                    HStack {
                        Text(FlowStrings.settingsPrivacyAccount).foregroundStyle(Tokens.Palette.foreground)
                        Spacer()
                        Image(systemName: "chevron.right")
                            .font(.system(size: 13, weight: .semibold))
                            .foregroundStyle(Tokens.Palette.mutedForeground)
                    }
                    .contentShape(Rectangle())
                }
                .accessibilityIdentifier("settings-privacy")
            }
            CommonSettingsSections(
                env: env,
                appName: FlowStrings.appName,
                person: person,
                workspace: workspace,
                workspaces: workspaces,
                appearance: $appearance
            )
        }
        .accessibilityIdentifier("settings")
        .navigationTitle(FlowStrings.settingsTitle)
        .navigationBarTitleDisplayMode(.inline)
    }
}

/// Privacy & account: the privacy policy, terms and support, and account deletion at the sign-in provider.
struct PrivacyView: View {
    let env: AppEnvironment
    @State private var deleting = false
    @Environment(\.openURL) private var openURL

    var body: some View {
        Form {
            Section(FlowStrings.settingsPrivacy) {
                link(FlowStrings.settingsPrivacyPolicy, FlowPages.privacy, "privacy-policy")
                link(FlowStrings.settingsTerms, FlowPages.terms, "terms")
                link(FlowStrings.settingsContactSupport, FlowPages.support, "contact-support")
            }
            Section(CoreStrings.settingsAccount) {
                Button(CoreStrings.settingsDeleteAccount, role: .destructive) { deleting = true }
                    .accessibilityIdentifier("delete-account")
            }
        }
        .accessibilityIdentifier("privacy")
        .navigationTitle(FlowStrings.settingsPrivacyAccount)
        .navigationBarTitleDisplayMode(.inline)
        .alert(CoreStrings.settingsDeleteAccountTitle, isPresented: $deleting) {
            if let page = env.accountURL {
                Button(CoreStrings.settingsDeleteAccountContinue, role: .destructive) { openURL(page) }
                    .accessibilityIdentifier("delete-account-continue")
            }
            Button(FlowStrings.commonCancel, role: .cancel) {}
        } message: {
            Text(env.accountURL != nil ? CoreStrings.settingsDeleteAccountMessage : CoreStrings.settingsDeleteAccountUnavailable)
        }
    }

    private func link(_ title: String, _ url: URL?, _ identifier: String) -> some View {
        Button {
            if let url { openURL(url) }
        } label: {
            HStack {
                Text(title).foregroundStyle(Tokens.Palette.foreground)
                Spacer()
                Image(systemName: "arrow.up.right")
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(Tokens.Palette.mutedForeground)
            }
            .contentShape(Rectangle())
        }
        .accessibilityIdentifier(identifier)
    }
}
