import SwiftUI
import WeldCore
import WeldUI

/// A new agent: a name is all it needs; its instructions and permissions follow on its own screen.
struct AgentNewView: View {
    let store: AgentStore
    @State private var name = ""
    @State private var saving = false
    @FocusState private var focused: Bool
    @Environment(AgentNavigator.self) private var navigator
    @Environment(Toaster.self) private var toaster

    var body: some View {
        Form {
            Section(AgentStrings.agentDetailName) {
                TextField(AgentStrings.agentDetailNamePlaceholder, text: $name)
                    .focused($focused)
                    .submitLabel(.done)
                    .onSubmit(create)
                    .accessibilityIdentifier("agent-new-name")
            }
            Section {
                Button(AgentStrings.agentNewCreate, action: create)
                    .frame(maxWidth: .infinity)
                    .disabled(name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || saving)
                    .accessibilityIdentifier("agent-new-create")
            }
        }
        .navigationTitle(AgentStrings.agentNewTitle)
        .navigationBarTitleDisplayMode(.inline)
        .onAppear { focused = true }
        .accessibilityIdentifier("agent-new")
    }

    private func create() {
        let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty, !saving else { return }
        saving = true
        Task {
            do {
                let agent = try await store.createAgent(name: String(trimmed.prefix(255)))
                navigator.replaceTop(with: .agent(agent.id))
            } catch {
                toaster.show(APIError.from(error))
            }
            saving = false
        }
    }
}

/// The agents a chat can start with, and the wallet that pays for it.
struct NewChatData {
    let agents: [AgentItem]
    let credits: Credits?
}

/// Who should reply: the workspace's agents that aren't drafts. A chat
/// without an agent isn't offered: the server can't answer one yet. Without
/// credits nothing can be started, and the way to buy them is shown instead.
struct ChatNewView: View {
    let env: AppEnvironment
    let store: AgentStore
    @State private var loader: Loader<NewChatData>
    @State private var starting = false
    @Environment(AgentNavigator.self) private var navigator
    @Environment(Toaster.self) private var toaster
    @Environment(\.openURL) private var openURL

    init(env: AppEnvironment, store: AgentStore) {
        self.env = env
        self.store = store
        _loader = State(initialValue: Loader {
            async let credits = try? store.credits()
            let agents: [AgentItem]
            if let active = try? await store.agents(status: "active") {
                agents = active
            } else {
                agents = try await store.agents()
            }
            return NewChatData(agents: agents.filter { $0.status != "draft" }, credits: await credits)
        })
    }

    var body: some View {
        List {
            Loaded(loader: loader) { data in
                let blocked = AgentLogic.outOfCredits(data.credits)
                if blocked {
                    HStack(alignment: .top, spacing: Tokens.Spacing.m) {
                        IconTile("banknote")
                        VStack(alignment: .leading, spacing: Tokens.Spacing.s) {
                            Text(AgentStrings.chatNeedsCredits).font(.inter(.subheadline))
                            if env.isAvailable(AgentLogic.topUpFeature), let url = URL(string: AgentLogic.topUpURL(serverOrigin: env.serverURL.absoluteString)) {
                                Button(AgentStrings.creditsTopUpWeb) { openURL(url) }
                                    .buttonStyle(.bordered)
                                    .accessibilityIdentifier("chat-new-top-up")
                            }
                        }
                    }
                    .padding(.vertical, Tokens.Spacing.s)
                    .accessibilityIdentifier("chat-new-credits")
                }
                SectionLabel(AgentStrings.chatYourAgents)
                if data.agents.isEmpty {
                    EmptyRow(title: AgentStrings.agentsEmptyTitle, description: AgentStrings.agentsEmptySub, identifier: "empty")
                    Button(AgentStrings.homeNewAgent) { navigator.open(.newAgent) }
                        .buttonStyle(.bordered)
                        .frame(maxWidth: .infinity)
                        .listRowSeparator(.hidden)
                        .accessibilityIdentifier("chat-new-create-agent")
                } else {
                    ForEach(data.agents) { agent in
                        // Dimmed and inert without credits to spend.
                        Button { start(agent.id) } label: {
                            RowContent(
                                title: agent.name.trimmingCharacters(in: .whitespaces).isEmpty ? AgentStrings.agentsUntitled : agent.name,
                                subtitle: agent.description ?? AgentStrings.chatPickAgent,
                                icon: "cpu"
                            )
                        }
                        .buttonStyle(.plain)
                        .disabled(blocked || starting)
                        .opacity(blocked ? 0.5 : 1)
                        .accessibilityIdentifier("chat-new-agent-\(agent.id)")
                    }
                }
            }
        }
        .listStyle(.plain)
        .navigationTitle(AgentStrings.chatNewTitle)
        .navigationBarTitleDisplayMode(.inline)
        .loads(loader)
        .accessibilityIdentifier("chat-new")
    }

    private func start(_ agentID: String) {
        guard !starting else { return }
        starting = true
        Task {
            do {
                let chat = try await store.createChat(agentID: agentID)
                navigator.replaceTop(with: .chat(chat.id))
            } catch {
                toaster.show(APIError.from(error))
            }
            starting = false
        }
    }
}
