import SwiftUI
import WeldCore
import WeldUI

// The More tab: `ui/MoreScreen.kt` in the Android app.

/// The More tab (the Expo app's `(tabs)/more`): the CRM's other screens
/// (deals, notes, lists, sequences), then the settings every app has (the
/// workspace and switching it, the app lock, notifications, appearance,
/// language, the account and sign-out). Tags `settings`, `more-deals`,
/// `more-notes`, `more-lists`, `more-sequences`, plus those of
/// `CommonSettingsSections`. `store` is part of the tab's fixed signature;
/// nothing here reads it.
struct MoreView: View {
    let env: AppEnvironment
    let store: CRMStore
    let person: Person
    let workspace: WorkspaceRef
    let workspaces: [WorkspaceRef]
    @Binding var appearance: AppAppearance
    let nav: CRMNav

    var body: some View {
        Form {
            Section(CRMStrings.moreCrm) {
                MoreLink(systemImage: "scope", label: CRMStrings.moreDeals, hint: CRMStrings.moreDealsHint, tag: "more-deals") {
                    nav.open(.deals())
                }
                MoreLink(systemImage: "doc.text", label: CRMStrings.moreNotes, hint: CRMStrings.moreNotesHint, tag: "more-notes") {
                    nav.open(.notes)
                }
                MoreLink(systemImage: "checklist", label: CRMStrings.moreLists, hint: CRMStrings.moreListsHint, tag: "more-lists") {
                    nav.open(.lists)
                }
                MoreLink(systemImage: "paperplane", label: CRMStrings.moreSequences, hint: CRMStrings.moreSequencesHint, tag: "more-sequences") {
                    nav.open(.sequences)
                }
            }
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
        .navigationTitle(CRMStrings.moreTitle)
        .navigationBarTitleDisplayMode(.large)
    }
}

/// A row that opens one of the CRM's screens: the platform's neutral icon
/// square, the name, a hint and a chevron.
private struct MoreLink: View {
    let systemImage: String
    let label: String
    let hint: String
    let tag: String
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: Tokens.Spacing.m) {
                Image(systemName: systemImage)
                    .font(.system(size: 15))
                    .foregroundStyle(Tokens.Palette.mutedForeground)
                    .frame(width: 36, height: 36)
                    .background(Tokens.Palette.muted, in: RoundedRectangle(cornerRadius: Tokens.Radius.medium))
                    .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 2) {
                    Text(label)
                        .font(.inter(.body))
                        .foregroundStyle(Tokens.Palette.foreground)
                    Text(hint)
                        .font(.inter(.subheadline))
                        .foregroundStyle(Tokens.Palette.mutedForeground)
                        .lineLimit(1)
                }
                Spacer(minLength: 0)
                Image(systemName: "chevron.right")
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(Tokens.Palette.mutedForeground)
                    .accessibilityHidden(true)
            }
            .contentShape(Rectangle())
        }
        .accessibilityElement(children: .combine)
        .tagged(tag)
    }
}
