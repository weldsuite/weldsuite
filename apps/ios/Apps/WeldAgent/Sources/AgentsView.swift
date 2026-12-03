import SwiftUI
import WeldCore
import WeldUI

/// The workspace's agents, with a search over their names and descriptions.
struct AgentsView: View {
    let store: AgentStore
    @State private var loader: Loader<[AgentItem]>
    @State private var search = ""
    @Environment(AgentNavigator.self) private var navigator

    init(store: AgentStore) {
        self.store = store
        _loader = State(initialValue: Loader { try await store.agents() })
    }

    var body: some View {
        List {
            Loaded(loader: loader) { agents in
                let shown = AgentLogic.search(agents, query: search)
                if agents.isEmpty {
                    EmptyRow(title: AgentStrings.agentsEmptyTitle, description: AgentStrings.agentsEmptySub, identifier: "empty")
                } else if shown.isEmpty {
                    EmptyRow(title: AgentStrings.agentsNoResultsTitle, identifier: "no-results")
                } else {
                    ForEach(shown) { agent in
                        NavigationLink(value: AgentRoute.agent(agent.id)) {
                            AgentRow(agent: agent)
                        }
                        .accessibilityIdentifier("agent-\(agent.id)")
                    }
                }
            }
        }
        .listStyle(.plain)
        .searchable(text: $search, prompt: AgentStrings.agentsSearchPlaceholder)
        .navigationTitle(AgentStrings.agentsTitle)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Button { navigator.open(.newAgent) } label: {
                    Image(systemName: "plus")
                }
                .accessibilityLabel(AgentStrings.agentsCreateButton)
                .accessibilityIdentifier("agents-new")
            }
        }
        .loads(loader)
        .accessibilityIdentifier("agents")
    }
}

/// Every agent's latest runs, newest first: what ran, why, when and how it went.
struct ActivityView: View {
    let store: AgentStore
    @State private var loader: Loader<[RunItem]>

    init(store: AgentStore) {
        self.store = store
        _loader = State(initialValue: Loader {
            let agents = try await store.agents()
            return await store.recentRuns(agents, agentLimit: agents.count, perAgent: 20, limit: 50)
        })
    }

    var body: some View {
        List {
            Loaded(loader: loader) { runs in
                if runs.isEmpty {
                    EmptyRow(title: AgentStrings.activityEmptyTitle, description: AgentStrings.activityEmptySub, identifier: "empty")
                } else {
                    ForEach(runs) { run in
                        NavigationLink(value: AgentRoute.agent(run.agentID)) {
                            RunRow(run: run, showTrigger: true)
                        }
                        .accessibilityIdentifier("run-\(run.id)")
                    }
                }
            }
        }
        .listStyle(.plain)
        .navigationTitle(AgentStrings.activityTitle)
        .loads(loader)
        .accessibilityIdentifier("activity")
    }
}

/// The workspace, and the way to the credits and the settings.
struct MoreView: View {
    let workspace: WorkspaceRef

    var body: some View {
        List {
            Section(AgentStrings.moreWorkspace) {
                RowContent(title: workspace.name, icon: "building.2")
                    .accessibilityIdentifier("more-workspace")
            }
            Section {
                NavigationLink(value: AgentRoute.credits) {
                    RowContent(title: AgentStrings.moreCredits, subtitle: AgentStrings.moreCreditsSub, icon: "banknote")
                }
                .accessibilityIdentifier("more-credits")
                NavigationLink(value: AgentRoute.settings) {
                    RowContent(title: AgentStrings.moreSettings, subtitle: AgentStrings.moreSettingsSub, icon: "gearshape")
                }
                .accessibilityIdentifier("more-settings")
            }
        }
        .navigationTitle(AgentStrings.moreTitle)
        .accessibilityIdentifier("more")
    }
}

/// The settings every app has: the workspace, the app lock, notifications,
/// appearance, language and the account. WeldAgent's agents are set up on
/// their own screens, so it adds none of its own.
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
                appName: AgentStrings.appName,
                person: person,
                workspace: workspace,
                workspaces: workspaces,
                appearance: $appearance
            )
        }
        .navigationTitle(AgentStrings.settingsTitle)
        .accessibilityIdentifier("settings")
    }
}
