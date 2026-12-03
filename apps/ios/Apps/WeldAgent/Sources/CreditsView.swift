import SwiftUI
import WeldCore
import WeldUI

/// The workspace's AI credits: the balance, the monthly allocation and how
/// much of it is used, when it resets, and the way to the web to buy more.
/// Loaded again when the app comes back from the browser.
struct CreditsView: View {
    let env: AppEnvironment
    let store: AgentStore
    @State private var loader: Loader<Credits>
    @Environment(\.openURL) private var openURL

    init(env: AppEnvironment, store: AgentStore) {
        self.env = env
        self.store = store
        _loader = State(initialValue: Loader { try await store.credits() })
    }

    var body: some View {
        List {
            Loaded(loader: loader) { credits in
                tiles(credits)
                    .listRowSeparator(.hidden)
                    .listRowInsets(EdgeInsets(top: Tokens.Spacing.s, leading: Tokens.Spacing.l, bottom: Tokens.Spacing.s, trailing: Tokens.Spacing.l))
                Section(AgentStrings.creditsTitle) {
                    HStack(alignment: .top, spacing: Tokens.Spacing.m) {
                        IconTile("banknote")
                        Hint(credits.isExhausted ? AgentStrings.creditsExhausted : credits.isLow ? AgentStrings.creditsLow : AgentStrings.creditsTopUpHint)
                    }
                    DetailRow(label: AgentStrings.creditsBalance, value: String(credits.currentBalance), strong: true)
                        .accessibilityIdentifier("credits-balance")
                    DetailRow(label: AgentStrings.creditsAllocation, value: String(credits.monthlyAllocation))
                        .accessibilityIdentifier("credits-allocation")
                    DetailRow(
                        label: AgentStrings.creditsResets,
                        value: credits.daysRemaining.map { AgentStrings.creditsDaysRemaining($0) } ?? AgentStrings.commonDash
                    )
                    if env.isAvailable(AgentLogic.topUpFeature), let url = URL(string: AgentLogic.topUpURL(serverOrigin: env.serverURL.absoluteString)) {
                        Button(AgentStrings.creditsTopUpWeb) { openURL(url) }
                            .frame(maxWidth: .infinity)
                            .accessibilityIdentifier("credits-top-up")
                    }
                }
            }
        }
        .navigationTitle(AgentStrings.creditsTitle)
        .navigationBarTitleDisplayMode(.inline)
        .loads(loader)
        .accessibilityIdentifier("credits")
    }

    private func tiles(_ credits: Credits) -> some View {
        KpiGrid(count: 2) { index in
            if index == 0 {
                KpiCard(
                    label: AgentStrings.creditsBalance,
                    value: String(credits.currentBalance),
                    sub: AgentStrings.creditsRemaining(credits.currentBalance),
                    warn: credits.isExhausted || credits.isLow
                )
            } else {
                KpiCard(
                    label: AgentStrings.creditsAllocation,
                    value: String(credits.monthlyAllocation),
                    // "0% used" says nothing when there is no balance and no allocation.
                    sub: credits.monthlyAllocation > 0 || credits.currentBalance > 0
                        ? AgentStrings.creditsUsed(percent: String(Int(credits.usagePercentage.rounded())))
                        : nil
                )
            }
        }
    }
}
