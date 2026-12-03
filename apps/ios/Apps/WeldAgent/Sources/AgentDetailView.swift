import SwiftUI
import WeldCore
import WeldUI

/// An agent and what its screen needs alongside: the permissions it may get, the tool catalog, its runs.
struct AgentDetail {
    var agent: AgentItem
    let grantable: [String]
    let tools: [ToolItem]
    var runs: [RunItem]
}

/// What the screen edits, apart from the agent as last saved.
private struct AgentForm: Equatable {
    var name: String
    var description: String
    var systemPrompt: String
    var permissions: [String]

    init(_ agent: AgentItem) {
        name = agent.name
        description = agent.description ?? ""
        systemPrompt = agent.systemPrompt
        permissions = agent.permissions
    }
}

/// One agent, as the Expo app's: its name, description and instructions,
/// the permissions it holds and the tools they unlock, what events run it,
/// running it now, its runs, and save, activate or pause, and delete. An
/// agent the person may not change is shown, not edited.
struct AgentDetailView: View {
    let env: AppEnvironment
    let store: AgentStore
    let id: String
    @State private var loader: Loader<AgentDetail>
    @State private var form: AgentForm?
    @State private var busy = false
    @State private var running = false
    @State private var runMessage = ""
    @State private var confirmDelete = false
    @Environment(AgentNavigator.self) private var navigator
    @Environment(Toaster.self) private var toaster

    init(env: AppEnvironment, store: AgentStore, id: String) {
        self.env = env
        self.store = store
        self.id = id
        _loader = State(initialValue: Loader {
            async let agent = store.agent(id)
            async let grantable = store.grantablePermissions()
            async let tools = store.tools()
            let loaded = try await agent
            let runs = try await store.runs(agentID: id, agentName: loaded.name, limit: 20)
            return AgentDetail(agent: loaded, grantable: try await grantable, tools: try await tools, runs: runs)
        })
    }

    private var title: String {
        guard let agent = loader.state.data?.agent else { return AgentStrings.agentDetailTitle }
        return agent.name.trimmingCharacters(in: .whitespaces).isEmpty ? AgentStrings.agentsUntitled : agent.name
    }

    var body: some View {
        Form {
            Loaded(loader: loader) { detail in
                content(detail, edit: form ?? AgentForm(detail.agent))
            }
        }
        .navigationTitle(title)
        .navigationBarTitleDisplayMode(.inline)
        .loads(loader)
        .onChange(of: loader.state.data?.agent.id) { _, _ in
            if form == nil, let agent = loader.state.data?.agent { form = AgentForm(agent) }
        }
        .confirmationDialog(AgentStrings.agentDetailDelete, isPresented: $confirmDelete, titleVisibility: .visible) {
            Button(CoreStrings.commonDelete, role: .destructive, action: delete)
                .accessibilityIdentifier("confirm-delete")
            Button(CoreStrings.commonCancel, role: .cancel) {}
        } message: {
            Text(AgentStrings.agentDetailDeleteConfirm)
        }
        .accessibilityIdentifier("agent-detail")
    }

    @ViewBuilder
    private func content(_ detail: AgentDetail, edit: AgentForm) -> some View {
        let agent = detail.agent
        let editable = agent.canEdit
        Section {
            AgentBadgeView(agent: agent)
            if !editable { Hint(AgentStrings.agentDetailReadOnly) }
        }
        Section(AgentStrings.agentDetailName) {
            TextField(AgentStrings.agentDetailNamePlaceholder, text: binding(edit, \.name))
                .disabled(!editable)
                .accessibilityIdentifier("agent-name")
            VStack(alignment: .leading, spacing: Tokens.Spacing.xs) {
                Text(AgentStrings.agentDetailDescription)
                    .font(.inter(.caption))
                    .foregroundStyle(Tokens.Palette.mutedForeground)
                TextField(AgentStrings.agentDetailDescriptionPlaceholder, text: binding(edit, \.description, limit: 2000), axis: .vertical)
                    .disabled(!editable)
                    .accessibilityIdentifier("agent-description")
            }
        }
        Section(AgentStrings.agentDetailInstructions) {
            TextField(AgentStrings.agentDetailInstructionsPlaceholder, text: binding(edit, \.systemPrompt, limit: 20_000), axis: .vertical)
                .lineLimit(5...)
                .disabled(!editable)
                .accessibilityIdentifier("agent-instructions")
        }
        Section {
            ForEach(detail.grantable, id: \.self) { key in
                let on = edit.permissions.contains(key)
                Button {
                    var next = edit
                    next.permissions = on ? next.permissions.filter { $0 != key } : next.permissions + [key]
                    form = next
                } label: {
                    HStack(spacing: Tokens.Spacing.s) {
                        Image(systemName: on ? "checkmark.square.fill" : "square")
                            .foregroundStyle(on ? Tokens.Palette.primary : Tokens.Palette.mutedForeground)
                        Text(key)
                            .font(.inter(.subheadline))
                            .foregroundStyle(Tokens.Palette.foreground)
                    }
                }
                .disabled(!editable)
                .accessibilityAddTraits(on ? .isSelected : [])
                .accessibilityIdentifier("permission-\(key)")
            }
        } header: {
            Text(AgentStrings.agentDetailPermissions)
        } footer: {
            Text(AgentStrings.agentDetailPermissionsHint)
        }
        Section(AgentStrings.agentDetailTools) {
            let unlocked = AgentLogic.unlockedTools(detail.tools, permissions: edit.permissions)
            if unlocked.isEmpty {
                Hint(AgentStrings.agentDetailNoTools)
            } else {
                ForEach(unlocked) { tool in
                    VStack(alignment: .leading, spacing: 2) {
                        Text(tool.name).font(.inter(.subheadline))
                        if let description = tool.description { Hint(description) }
                    }
                }
            }
        }
        .accessibilityIdentifier("agent-tools")
        Section(AgentStrings.agentDetailEventSubscriptions) {
            if agent.eventSubscriptions.isEmpty {
                Text(CoreStrings.commonNone).font(.inter(.subheadline))
            } else {
                Chips(items: agent.eventSubscriptions)
            }
        }
        if env.isAvailable(AgentLogic.aiFeature), editable {
            Section(AgentStrings.agentDetailRunNow) {
                TextField(AgentStrings.agentDetailRunPromptPlaceholder, text: Binding(get: { runMessage }, set: { runMessage = String($0.prefix(20_000)) }), axis: .vertical)
                    .disabled(running)
                    .accessibilityIdentifier("agent-run-message")
                Button(running ? AgentStrings.commonRunning : AgentStrings.commonRunNow) { run(agent) }
                    .frame(maxWidth: .infinity)
                    .disabled(running)
                    .accessibilityIdentifier("agent-run")
            }
        }
        Section(AgentStrings.agentDetailRuns) {
            if detail.runs.isEmpty {
                Hint(AgentStrings.agentDetailNoRuns)
            } else {
                ForEach(detail.runs) { run in
                    RunRow(run: run, showTrigger: false, title: triggerText(run.triggerType))
                        .accessibilityIdentifier("run-\(run.id)")
                }
            }
        }
        Section {
            if agent.status == "active" {
                Button(AgentStrings.agentDetailChat) { openChat(agent) }
                    .frame(maxWidth: .infinity)
                    .accessibilityIdentifier("agent-chat")
            }
            if editable {
                Button(AgentStrings.agentDetailSave) { save(agent, edit: edit) }
                    .frame(maxWidth: .infinity)
                    .disabled(busy)
                    .accessibilityIdentifier("agent-save")
                if agent.status == "active" {
                    Button(AgentStrings.commonPause) { act { try await store.pause(agent.id) } }
                        .frame(maxWidth: .infinity)
                        .disabled(busy)
                        .accessibilityIdentifier("agent-pause")
                } else {
                    Button(AgentStrings.commonActivate) { act { try await store.activate(agent.id) } }
                        .frame(maxWidth: .infinity)
                        .disabled(busy)
                        .accessibilityIdentifier("agent-activate")
                }
                Button(AgentStrings.agentDetailDelete, role: .destructive) { confirmDelete = true }
                    .frame(maxWidth: .infinity)
                    .disabled(busy)
                    .accessibilityIdentifier("agent-delete")
            }
        }
    }

    /// A field of the form, written back into it as it is typed.
    private func binding(_ edit: AgentForm, _ field: WritableKeyPath<AgentForm, String>, limit: Int? = nil) -> Binding<String> {
        Binding(
            get: { (form ?? edit)[keyPath: field] },
            set: { value in
                var next = form ?? edit
                next[keyPath: field] = limit.map { String(value.prefix($0)) } ?? value
                form = next
            }
        )
    }

    private func act(_ block: @escaping @MainActor () async throws -> AgentItem) {
        guard !busy else { return }
        busy = true
        Task {
            do {
                let saved = try await block()
                loader.update { detail in
                    var next = detail
                    next.agent = saved
                    return next
                }
            } catch {
                toaster.show(APIError.from(error))
            }
            busy = false
        }
    }

    private func save(_ agent: AgentItem, edit: AgentForm) {
        let name = edit.name.trimmingCharacters(in: .whitespacesAndNewlines)
        act {
            let saved = try await store.updateAgent(
                agent.id,
                name: String((name.isEmpty ? agent.name : name).prefix(255)),
                description: edit.description.trimmingCharacters(in: .whitespacesAndNewlines),
                systemPrompt: edit.systemPrompt,
                permissions: edit.permissions
            )
            form = AgentForm(saved)
            toaster.show(AgentStrings.agentDetailSaved)
            return saved
        }
    }

    private func run(_ agent: AgentItem) {
        running = true
        Task {
            do {
                let ok = try await store.run(id, message: runMessage)
                toaster.show(ok ? AgentStrings.agentDetailRunSucceeded : AgentStrings.agentDetailRunFailed)
                if ok { runMessage = "" }
            } catch {
                toaster.show(APIError.from(error))
            }
            if let runs = try? await store.runs(agentID: id, agentName: agent.name, limit: 20) {
                loader.update { detail in
                    var next = detail
                    next.runs = runs
                    return next
                }
            }
            running = false
        }
    }

    private func openChat(_ agent: AgentItem) {
        Task {
            do {
                let chat = try await store.createChat(agentID: agent.id)
                navigator.open(.chat(chat.id))
            } catch {
                toaster.show(APIError.from(error))
            }
        }
    }

    private func delete() {
        busy = true
        Task {
            do {
                try await store.delete(id)
                navigator.pop()
            } catch {
                toaster.show(APIError.from(error))
            }
            busy = false
        }
    }
}
