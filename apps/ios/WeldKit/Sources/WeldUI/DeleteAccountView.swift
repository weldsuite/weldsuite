import SwiftUI
import WeldCore

/// Deleting the account in the app (App Store guideline 5.1.1(v), Google
/// Play's account deletion policy), shown as a sheet: what is deleted and
/// what blocks it, then the person types DELETE, the account goes and the
/// app signs out. The same steps as the web app's Settings → Security.
///
/// Accessibility identifiers (Android's test tags too): `delete-account-sheet`,
/// `delete-account-blocked`, `delete-account-confirmation`,
/// `delete-account-confirm`, `delete-account-cancel`.
public struct DeleteAccountView: View {
    let env: AppEnvironment

    @State private var phase: Phase = .loading
    @State private var typed = ""
    @State private var deleting = false
    @State private var failure: String?
    @Environment(\.dismiss) private var dismiss

    private enum Phase: Equatable {
        case loading
        case loaded(AccountDeletionStatus)
        case unavailable
        case failed(APIError)
    }

    public init(env: AppEnvironment) {
        self.env = env
    }

    public var body: some View {
        NavigationStack {
            Form { content }
                .navigationTitle(CoreStrings.settingsDeleteAccountTitle)
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) {
                        Button(CoreStrings.commonCancel) { dismiss() }
                            .disabled(deleting)
                            .accessibilityIdentifier("delete-account-cancel")
                    }
                }
        }
        .interactiveDismissDisabled(deleting)
        .accessibilityIdentifier("delete-account-sheet")
        .task { await load() }
    }

    @ViewBuilder private var content: some View {
        switch phase {
        case .loading:
            Section {
                HStack(spacing: Tokens.Spacing.m) {
                    ProgressView()
                    Text(CoreStrings.settingsDeleteAccountChecking).foregroundStyle(.secondary)
                }
            }
        case .unavailable:
            Section { Text(CoreStrings.settingsDeleteAccountUnavailable) }
        case let .failed(error):
            Section {
                Text(apiErrorMessage(error))
                Button(CoreStrings.commonTryAgain) { Task { await load() } }
                    .accessibilityIdentifier("retry")
            }
        case let .loaded(status) where !status.canDelete:
            blocked(status)
        case let .loaded(status):
            confirmation(status)
        }
    }

    /// The workspaces that block the deletion, and what to do about them.
    @ViewBuilder private func blocked(_ status: AccountDeletionStatus) -> some View {
        Section {
            Text(CoreStrings.settingsDeleteAccountBlocked)
            ForEach(status.blockers) { blocker in
                LabeledContent(blocker.name, value: CoreStrings.settingsDeleteAccountOtherMembers(count: blocker.otherMemberCount))
            }
        } header: {
            Text(CoreStrings.settingsDeleteAccountBlockedTitle).textCase(nil)
        }
        .accessibilityIdentifier("delete-account-blocked")
        Section {
            Button(CoreStrings.commonTryAgain) { Task { await load() } }
                .accessibilityIdentifier("retry")
        }
    }

    /// What is deleted and what stays, the typed confirmation and the button.
    @ViewBuilder private func confirmation(_ status: AccountDeletionStatus) -> some View {
        Section {
            Text(CoreStrings.settingsDeleteAccountWarning)
            Text(CoreStrings.settingsDeleteAccountKept).foregroundStyle(.secondary)
        }
        if !status.workspacesToDelete.isEmpty {
            Section {
                Text(CoreStrings.settingsDeleteAccountWorkspaces)
                ForEach(status.workspacesToDelete) { workspace in
                    Text(workspace.name).font(.inter(.body, weight: .semibold))
                }
            }
        }
        Section {
            TextField(accountDeletionConfirmation, text: $typed)
                .textInputAutocapitalization(.characters)
                .autocorrectionDisabled()
                .disabled(deleting)
                .accessibilityIdentifier("delete-account-confirmation")
        } header: {
            Text(CoreStrings.settingsDeleteAccountConfirmLabel(word: accountDeletionConfirmation)).textCase(nil)
        } footer: {
            if let failure {
                Text(failure).foregroundStyle(Tokens.Status.danger)
            }
        }
        Section {
            Button(role: .destructive) {
                Task { await delete() }
            } label: {
                if deleting {
                    HStack(spacing: Tokens.Spacing.m) {
                        ProgressView()
                        Text(CoreStrings.settingsDeleteAccountDeleting)
                    }
                } else {
                    Text(CoreStrings.settingsDeleteAccount)
                }
            }
            .disabled(deleting || !canConfirmAccountDeletion(status, typed: typed))
            .accessibilityIdentifier("delete-account-confirm")
        }
    }

    private func load() async {
        phase = .loading
        failure = nil
        switch await env.accountDeletionStatus() {
        case let .loaded(status): phase = .loaded(status)
        case .unavailable: phase = .unavailable
        case let .failed(error): phase = .failed(error)
        }
    }

    private func delete() async {
        deleting = true
        failure = nil
        let outcome = await env.deleteAccount()
        deleting = false
        switch outcome {
        case .deleted:
            // Signed out: the session gate shows the sign-in screen.
            dismiss()
        case let .blocked(status):
            typed = ""
            phase = .loaded(status)
        case .unavailable:
            phase = .unavailable
        case let .failed(error):
            failure = error.isNetwork ? CoreStrings.errorsOffline : CoreStrings.settingsDeleteAccountFailed
        }
    }
}
