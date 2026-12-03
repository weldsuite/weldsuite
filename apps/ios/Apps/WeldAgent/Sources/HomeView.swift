import SwiftUI
import WeldCore
import WeldUI

/// What Home shows. A wallet or agent list that doesn't load leaves its tile empty; the chats must load.
struct HomeData {
    let credits: Credits?
    let chats: [ChatItem]
    let agents: [AgentItem]
    let runs: [RunItem]
}

/// Home, as the Expo app's: the credits, agents and chats tiles, the ways to
/// start a chat or an agent, the latest chats and the latest runs.
struct HomeView: View {
    let store: AgentStore
    @State private var loader: Loader<HomeData>
    @Environment(AgentNavigator.self) private var navigator

    init(store: AgentStore) {
        self.store = store
        _loader = State(initialValue: Loader {
            async let credits = try? store.credits()
            async let agents = (try? store.agents()) ?? []
            let chats = try await store.chats(limit: 20)
            let agentList = await agents
            let runs = await store.recentRuns(agentList, agentLimit: 8, perAgent: 5, limit: 8)
            return HomeData(credits: await credits, chats: chats, agents: agentList, runs: runs)
        })
    }

    var body: some View {
        List {
            Loaded(loader: loader) { data in
                tiles(data)
                    .listRowSeparator(.hidden)
                    .listRowInsets(EdgeInsets(top: Tokens.Spacing.s, leading: Tokens.Spacing.l, bottom: Tokens.Spacing.s, trailing: Tokens.Spacing.l))
                SectionLabel(AgentStrings.homeNewChat)
                Button { navigator.open(.newChat) } label: {
                    RowContent(title: AgentStrings.homeNewChat, subtitle: AgentStrings.homeNewChatSub, icon: "sparkles")
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("row-new-chat")
                Button { navigator.open(.newAgent) } label: {
                    RowContent(title: AgentStrings.homeNewAgent, subtitle: AgentStrings.agentsEmptySub, icon: "cpu")
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("row-new-agent")

                SectionLabel(AgentStrings.homeRecentChats)
                if data.chats.isEmpty {
                    EmptyRow(title: AgentStrings.homeEmptyChats, description: AgentStrings.homeEmptyChatsSub, identifier: "empty-chats")
                } else {
                    ForEach(data.chats.prefix(8)) { chat in
                        NavigationLink(value: AgentRoute.chat(chat.id)) {
                            RowContent(
                                title: AgentLogic.chatName(chat.name) ?? AgentStrings.chatNewTitle,
                                subtitle: agoText(chat.lastMessageAt),
                                icon: "bubble.left.and.bubble.right"
                            )
                        }
                        .accessibilityIdentifier("chat-\(chat.id)")
                    }
                }

                SectionLabel(AgentStrings.homeRecentRuns)
                if data.runs.isEmpty {
                    EmptyRow(title: AgentStrings.homeEmptyRuns, description: AgentStrings.homeEmptyRunsSub, identifier: "empty-runs")
                } else {
                    ForEach(data.runs) { run in
                        NavigationLink(value: AgentRoute.agent(run.agentID)) {
                            RunRow(run: run, showTrigger: false)
                        }
                        .accessibilityIdentifier("run-\(run.id)")
                    }
                }
            }
        }
        .listStyle(.plain)
        .navigationTitle(AgentStrings.homeTitle)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Button { navigator.open(.newChat) } label: {
                    Image(systemName: "plus")
                }
                .accessibilityLabel(AgentStrings.homeNewChat)
                .accessibilityIdentifier("home-new-chat")
            }
        }
        .loads(loader)
        .accessibilityIdentifier("home")
    }

    /// The credits tile's line: empty, running low, or how many are left.
    private static func creditsLine(_ credits: Credits?) -> String? {
        guard let credits else { return nil }
        if credits.isExhausted { return AgentStrings.homeCreditsEmpty }
        if credits.isLow { return AgentStrings.homeCreditsLow }
        return AgentStrings.homeCreditsSub(credits.currentBalance)
    }

    private func tiles(_ data: HomeData) -> some View {
        let credits = data.credits
        let creditsSub = Self.creditsLine(credits)
        return KpiGrid(count: 3) { index in
            switch index {
            case 0:
                KpiCard(
                    label: AgentStrings.homeCredits,
                    value: credits.map { String($0.currentBalance) } ?? AgentStrings.commonDash,
                    sub: creditsSub,
                    warn: credits.map { $0.isExhausted || $0.isLow } ?? false,
                    identifier: "kpi-credits"
                ) { navigator.open(.credits) }
            case 1:
                KpiCard(label: AgentStrings.tabsAgents, value: String(data.agents.count), identifier: "kpi-agents") { navigator.open(.agents) }
            default:
                KpiCard(label: AgentStrings.homeRecentChats, value: String(data.chats.count), identifier: "kpi-chats") { navigator.open(.newChat) }
            }
        }
    }
}
