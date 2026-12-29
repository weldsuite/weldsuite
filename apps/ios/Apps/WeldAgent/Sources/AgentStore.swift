import Foundation
import WeldAgentAPI
import WeldCore

/// WeldAgent's calls. The generated API types are mapped to the app's own
/// models here and nowhere else, so a rename in the generated code stays in
/// this file (the same calls as `AgentRepository.kt`).
@MainActor
final class AgentStore {
    /// The latest messages a chat shows, as the Expo app loaded them.
    static let messageLimit = 200

    private let env: AppEnvironment

    init(env: AppEnvironment) {
        self.env = env
    }

    private func client() throws -> Client {
        guard let api = env.api else { throw APIError(status: nil, code: nil) }
        return Client(serverURL: api.serverURL, transport: api.transport, middlewares: api.middlewares)
    }

    /// One generated call; whatever it throws becomes an `APIError`.
    private func call<T>(_ body: (Client) async throws -> T) async throws -> T {
        do {
            return try await body(client())
        } catch {
            throw APIError.from(error)
        }
    }

    /// Nothing is kept between calls; the workspace switch has nothing to drop.
    func clear() {}

    // MARK: - Agents

    func agents(status: String? = nil) async throws -> [AgentItem] {
        try await call { client in
            switch try await client.listAgents(query: .init(status: status)) {
            case let .ok(ok): return try ok.body.json.data.map { Self.agent($0) }
            case let .default(status, response): throw APIError(status: status, code: try? response.body.json.error.code)
            }
        }
    }

    func agent(_ id: String) async throws -> AgentItem {
        try await call { client in
            switch try await client.getAgent(path: .init(id: id)) {
            case let .ok(ok): return Self.agent(try ok.body.json.data)
            case let .default(status, response): throw APIError(status: status, code: try? response.body.json.error.code)
            }
        }
    }

    func createAgent(name: String) async throws -> AgentItem {
        try await call { client in
            switch try await client.createAgent(body: .json(.init(name: name))) {
            case let .created(created): return Self.agent(try created.body.json.data)
            case let .default(status, response): throw APIError(status: status, code: try? response.body.json.error.code)
            }
        }
    }

    /// Saves what the screen edits; a cleared description is sent as "", which the server keeps as none.
    func updateAgent(_ id: String, name: String, description: String, systemPrompt: String, permissions: [String]) async throws -> AgentItem {
        let input = Components.Schemas.AgentUpdateInput(name: name, description: description, systemPrompt: systemPrompt, permissions: permissions)
        return try await call { client in
            switch try await client.updateAgent(path: .init(id: id), body: .json(input)) {
            case let .ok(ok): return Self.agent(try ok.body.json.data)
            case let .default(status, response): throw APIError(status: status, code: try? response.body.json.error.code)
            }
        }
    }

    /// Activates the agent; the server answers without it when it couldn't, and then it is read again.
    func activate(_ id: String) async throws -> AgentItem {
        let activated: AgentItem? = try await call { client in
            switch try await client.activateAgent(path: .init(id: id)) {
            case let .ok(ok): return try ok.body.json.data.map { Self.agent($0.value1) }
            case let .default(status, response): throw APIError(status: status, code: try? response.body.json.error.code)
            }
        }
        if let activated { return activated }
        return try await agent(id)
    }

    func pause(_ id: String) async throws -> AgentItem {
        try await call { client in
            switch try await client.pauseAgent(path: .init(id: id)) {
            case let .ok(ok): return Self.agent(try ok.body.json.data)
            case let .default(status, response): throw APIError(status: status, code: try? response.body.json.error.code)
            }
        }
    }

    func delete(_ id: String) async throws {
        try await call { client in
            switch try await client.deleteAgent(path: .init(id: id)) {
            case .noContent: return
            case let .default(status, response): throw APIError(status: status, code: try? response.body.json.error.code)
            }
        }
    }

    func grantablePermissions() async throws -> [String] {
        try await call { client in
            switch try await client.listGrantablePermissions() {
            case let .ok(ok): return try ok.body.json.data
            case let .default(status, response): throw APIError(status: status, code: try? response.body.json.error.code)
            }
        }
    }

    func tools() async throws -> [ToolItem] {
        try await call { client in
            switch try await client.listAgentTools() {
            case let .ok(ok): return try ok.body.json.data.map { Self.tool($0) }
            case let .default(status, response): throw APIError(status: status, code: try? response.body.json.error.code)
            }
        }
    }

    func runs(agentID: String, agentName: String, limit: Int) async throws -> [RunItem] {
        try await call { client in
            switch try await client.listAgentRuns(path: .init(id: agentID), query: .init(limit: limit)) {
            case let .ok(ok): return try ok.body.json.data.map { Self.run($0, agentName: agentName) }
            case let .default(status, response): throw APIError(status: status, code: try? response.body.json.error.code)
            }
        }
    }

    /// Runs the agent now; true when it finished well.
    func run(_ id: String, message: String?) async throws -> Bool {
        let trimmed = message?.trimmingCharacters(in: .whitespacesAndNewlines)
        let input = Components.Schemas.AgentRunInput(message: trimmed?.isEmpty == false ? trimmed : nil)
        return try await call { client in
            switch try await client.runAgent(path: .init(id: id), body: .json(input)) {
            case let .ok(ok): return try ok.body.json.data.success
            case let .default(status, response): throw APIError(status: status, code: try? response.body.json.error.code)
            }
        }
    }

    /// The newest runs of the first `agentLimit` agents, `perAgent` each,
    /// newest first. An agent whose runs don't load is left out, as on the web.
    func recentRuns(_ agents: [AgentItem], agentLimit: Int, perAgent: Int, limit: Int) async -> [RunItem] {
        var batches: [[RunItem]] = []
        await withTaskGroup(of: [RunItem].self) { group in
            for agent in agents.prefix(agentLimit) {
                group.addTask { @MainActor in
                    (try? await self.runs(agentID: agent.id, agentName: agent.name, limit: perAgent)) ?? []
                }
            }
            for await batch in group { batches.append(batch) }
        }
        return AgentLogic.newestRuns(batches, limit: limit)
    }

    // MARK: - Chats

    func chats(limit: Int) async throws -> [ChatItem] {
        try await call { client in
            switch try await client.listConversations(query: .init(limit: limit)) {
            case let .ok(ok): return try ok.body.json.data.map { Self.chat($0) }
            case let .default(status, response): throw APIError(status: status, code: try? response.body.json.error.code)
            }
        }
    }

    /// A new chat with `agentID`, named by the server until its first message renames it.
    func createChat(agentID: String) async throws -> ChatItem {
        try await call { client in
            switch try await client.createConversation(body: .json(.init(agentId: agentID))) {
            case let .created(created): return Self.chat(try created.body.json.data)
            case let .default(status, response): throw APIError(status: status, code: try? response.body.json.error.code)
            }
        }
    }

    /// `listConversationMessages`, read as JSON: the generated types read
    /// the messages, and `message(_:json:)` the question each `ask_user`
    /// step carries in its `args`, which the generated client can't type
    /// (see `AgentToolInvocation` in `weldagent.yaml`). Sent with the headers
    /// the API client adds to every call.
    func messages(_ chatID: String) async throws -> [ChatMessage] {
        var components = URLComponents(url: chatURL(chatID, "messages"), resolvingAgainstBaseURL: false)
        components?.queryItems = [URLQueryItem(name: "limit", value: String(Self.messageLimit))]
        guard let url = components?.url else { throw APIError(status: nil, code: nil) }
        let data = try await send(url: url, method: "GET", body: nil)
        guard let messages = try? Self.messageList(json: data) else { throw APIError(status: 200, code: nil) }
        return messages
    }

    /// Sends `content` (`completeConversationTurn`, read as JSON like the
    /// messages); the reply is generated in the background unless the server
    /// already has it.
    func send(_ chatID: String, content: String) async throws -> TurnOutcome {
        let zone = TimeZone.current.identifier
        let input = Components.Schemas.TurnInput(content: content, timezone: (1...64).contains(zone.count) ? zone : nil)
        let body = try JSONEncoder().encode(input)
        let data = try await send(url: chatURL(chatID, "complete-turn"), method: "POST", body: body)
        guard let turn = try? Self.turn(json: data) else { throw APIError(status: 200, code: nil) }
        return turn
    }

    /// The person saw the work this chat shows, so it leaves "Ready for you" on Home.
    func markWorkSeen(_ chatID: String) async throws {
        try await call { client in
            switch try await client.markWorkSeen(path: .init(conversationId: chatID)) {
            case .noContent: return
            case let .default(status, response): throw APIError(status: status, code: try? response.body.json.error.code)
            }
        }
    }

    /// Cells of a spreadsheet, `row` (counted from 0) among them.
    func sheetCells(_ sheetID: String, tab: String?, row: Int?, language: String) async throws -> SheetCells {
        let locale = Operations.getSheetCells.Input.Query.localePayload(rawValue: language) ?? .en
        return try await call { client in
            switch try await client.getSheetCells(path: .init(sheetId: sheetID), query: .init(tab: tab, row: row, locale: locale)) {
            case let .ok(ok):
                let cells = try ok.body.json.data
                return SheetCells(
                    name: cells.name,
                    tab: cells.tab,
                    tabs: cells.tabs,
                    firstRow: cells.firstRow,
                    rows: cells.rows.map { row in row.map { SheetCell(text: $0.text, number: $0.number) } },
                    more: cells.more
                )
            case let .default(status, response): throw APIError(status: status, code: try? response.body.json.error.code)
            }
        }
    }

    /// Names the chat after its first message; the new name, or nil when it kept its own.
    func autoTitle(_ chatID: String, firstMessage: String) async throws -> String? {
        try await call { client in
            switch try await client.autoTitleConversation(path: .init(conversationId: chatID), body: .json(.init(firstUserMessage: firstMessage))) {
            case let .ok(ok):
                let name = try ok.body.json.data.name
                return name.trimmingCharacters(in: .whitespaces).isEmpty ? nil : name
            case let .default(status, response): throw APIError(status: status, code: try? response.body.json.error.code)
            }
        }
    }

    private func chatURL(_ chatID: String, _ action: String) -> URL {
        env.serverURL
            .appendingPathComponent("api/weldagent/conversations")
            .appendingPathComponent(chatID)
            .appendingPathComponent(action)
    }

    /// A call answered as JSON, with the API client's headers; a 401 refreshes the token once.
    private func send(url: URL, method: String, body: Data?) async throws -> Data {
        let token = await env.session?.token()
        var (data, status) = try await fetch(url: url, method: method, body: body, token: token)
        if status == 401, token != nil, let fresh = await env.session?.refreshedToken() {
            (data, status) = try await fetch(url: url, method: method, body: body, token: fresh)
        }
        guard (200..<300).contains(status) else {
            let code = (try? JSONDecoder().decode(Components.Schemas.ErrorResponse.self, from: data))?.error.code
            throw APIError(status: status, code: code)
        }
        return data
    }

    private func fetch(url: URL, method: String, body: Data?, token: String?) async throws -> (Data, Int) {
        var request = URLRequest(url: url)
        request.httpMethod = method
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        request.setValue(env.app.code, forHTTPHeaderField: "X-Weld-App")
        if let workspace = env.session?.activeWorkspaceID { request.setValue(workspace, forHTTPHeaderField: "X-Weld-Workspace") }
        if let token { request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization") }
        if let body {
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = body
        }
        do {
            let (data, response) = try await URLSession.shared.data(for: request)
            return (data, (response as? HTTPURLResponse)?.statusCode ?? 0)
        } catch {
            throw APIError(status: nil, code: nil)
        }
    }

    // MARK: - Credits

    /// The wallet. Its errors keep the old `{ error, message }` shape, `error` a string.
    func credits() async throws -> Credits {
        try await call { client in
            switch try await client.getCreditsBalance() {
            case let .ok(ok): return Self.credits(try ok.body.json.data)
            case let .default(status, response): throw APIError(status: status, code: try? response.body.json.error)
            }
        }
    }

    // MARK: - Mapping

    nonisolated static func agent(_ item: Components.Schemas.Agent) -> AgentItem {
        let description = item.description?.trimmingCharacters(in: .whitespacesAndNewlines)
        return AgentItem(
            id: item.id,
            name: item.name,
            description: description?.isEmpty == false ? item.description : nil,
            status: item.status,
            systemPrompt: item.systemPrompt,
            permissions: item.permissions,
            eventSubscriptions: item.eventSubscriptions,
            totalRuns: item.totalRuns ?? 0,
            lastRunAt: item.lastRunAt,
            // Without the capability (an older server) the server still refuses what isn't allowed.
            canEdit: item.capabilities?.canEdit ?? true
        )
    }

    nonisolated static func tool(_ item: Components.Schemas.AgentTool) -> ToolItem {
        ToolItem(id: item.id, name: item.name, description: item.description, requiredPermissions: item.requiredPermissions)
    }

    nonisolated static func run(_ item: Components.Schemas.AgentRun, agentName: String) -> RunItem {
        RunItem(
            id: item.id,
            agentID: item.agentId,
            agentName: agentName,
            status: item.status,
            triggerType: item.triggerType,
            summary: nonBlank(item.result?.value1.summary),
            error: nonBlank(item.error),
            createdAt: item.createdAt
        )
    }

    nonisolated static func chat(_ item: Components.Schemas.Conversation) -> ChatItem {
        ChatItem(id: item.id, name: item.name, agentID: item.agentId, lastMessageAt: item.lastMessageAt, createdAt: item.createdAt)
    }

    nonisolated static func credits(_ item: Components.Schemas.CreditsBalance) -> Credits {
        Credits(
            currentBalance: item.currentBalance,
            monthlyAllocation: item.monthlyAllocation,
            usagePercentage: item.usagePercentage,
            isLow: item.isLow,
            isExhausted: item.isExhausted,
            daysRemaining: item.daysRemaining
        )
    }

    /// A message, with the questions its `ask_user` steps asked (their `args`, read from `json`).
    nonisolated static func message(_ item: Components.Schemas.AgentMessage, json: Any?) -> ChatMessage {
        ChatMessage(
            id: item.id,
            role: item.role,
            content: item.content,
            createdAt: item.createdAt,
            questions: AgentLogic.questions(role: item.role, toolInvocations: (json as? [String: Any])?["toolInvocations"])
        )
    }

    /// `listConversationMessages` as JSON.
    nonisolated static func messageList(json data: Data) throws -> [ChatMessage] {
        let list = try JSONDecoder().decode(Components.Schemas.AgentMessageList.self, from: data).data
        let raw = ((try? JSONSerialization.jsonObject(with: data)) as? [String: Any])?["data"] as? [Any] ?? []
        return list.enumerated().map { index, item in message(item, json: raw.indices.contains(index) ? raw[index] : nil) }
    }

    /// `completeConversationTurn` as JSON.
    nonisolated static func turn(json data: Data) throws -> TurnOutcome {
        let turn = try JSONDecoder().decode(Components.Schemas.TurnResponse.self, from: data).data
        let raw = ((try? JSONSerialization.jsonObject(with: data)) as? [String: Any])?["data"] as? [String: Any]
        return TurnOutcome(
            userMessage: message(turn.userMessage, json: raw?["userMessage"]),
            assistantMessage: turn.assistantMessage.map { message($0.value1, json: raw?["assistantMessage"]) },
            pending: turn.pending
        )
    }

    nonisolated private static func nonBlank(_ text: String?) -> String? {
        guard let text, !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return nil }
        return text
    }
}
