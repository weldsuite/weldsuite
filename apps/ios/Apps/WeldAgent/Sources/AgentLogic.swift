import Foundation
import WeldCore

/// The app's rules, apart from the screens, so they can be tested (the same as `AgentLogic.kt`).
enum AgentLogic {
    /// What the server names a chat until its first message renames it.
    static let unnamedChat = "New Conversation"

    /// The tool an agent calls to ask a multiple-choice question.
    static let askUserTool = "ask_user"

    /// The app's link scheme, as the Expo app had it.
    static let scheme = "weldagent"

    /// The server feature that runs agents and chats (`unavailableFeatures` in `/config.json`).
    static let aiFeature = "agent-ai"

    /// The server feature that sells credits.
    static let topUpFeature = "credit-top-up"

    /// How often a chat looks for the reply being generated, and for how long.
    static let pollInterval: Duration = .milliseconds(1200)
    static let pollTimeout: TimeInterval = 90

    static func isID(_ text: String) -> Bool {
        !text.isEmpty && text.unicodeScalars.allSatisfy { scalar in
            scalar.isASCII && (CharacterSet.alphanumerics.contains(scalar) || scalar == "_" || scalar == "-")
        }
    }

    /// A `weldagent://` link, as the Expo app's routes took them: `chat/<id>`,
    /// `chat/new`, `agent/<id>`, `agent/new`, `credits`, `settings`, and the
    /// tabs (`agents`, `activity`, `more`, nothing for Home).
    static func route(forLink link: String?) -> AgentRoute? {
        guard let text = link?.trimmingCharacters(in: .whitespaces), text.lowercased().hasPrefix("\(scheme):") else { return nil }
        var rest = String(text.dropFirst(scheme.count + 1))
        if let hash = rest.firstIndex(of: "#") { rest = String(rest[..<hash]) }
        if let query = rest.firstIndex(of: "?") { rest = String(rest[..<query]) }
        let path = rest.split(separator: "/").map(String.init)
        switch path.first?.lowercased() {
        case nil:
            return .home
        case "chat":
            guard path.count > 1 else { return .newChat }
            if path[1] == "new" { return .newChat }
            return isID(path[1]) ? .chat(path[1]) : nil
        case "agent":
            guard path.count > 1 else { return .agents }
            if path[1] == "new" { return .newAgent }
            return isID(path[1]) ? .agent(path[1]) : nil
        case "credits": return .credits
        case "settings": return .settings
        case "agents": return .agents
        case "activity": return .activity
        case "more": return .more
        default: return nil
        }
    }

    /// Where a tapped notification goes, as the Expo app read it: an explicit
    /// `conversationId` or `agentId`, else the id in `actionUrl`
    /// (`/weldagent/chat/<id>`, `/weldagent/agent/<id>`). Nil when it names
    /// neither, and the app just opens.
    static func route(forPush values: [String: String]) -> AgentRoute? {
        if let chat = chatID(fromPush: values) { return .chat(chat) }
        if let agent = pushID(values, key: "agentId", segment: "/weldagent/agent/") { return .agent(agent) }
        return nil
    }

    /// The chat a notification is about, if any.
    static func chatID(fromPush values: [String: String]) -> String? {
        pushID(values, key: "conversationId", segment: "/weldagent/chat/")
    }

    private static func pushID(_ values: [String: String], key: String, segment: String) -> String? {
        if let explicit = values[key], isID(explicit) { return explicit }
        guard let link = values["actionUrl"], let range = link.range(of: segment) else { return nil }
        let id = String(link[range.upperBound...].prefix { $0 != "/" && $0 != "?" && $0 != "#" })
        return isID(id) ? id : nil
    }

    /// How long ago `timestamp` was, from `now`; never for none or one that doesn't parse.
    static func ago(_ timestamp: String?, now: Date = Date()) -> Ago {
        guard let date = WeldDate.parse(timestamp) else { return .never }
        let minutes = Int(now.timeIntervalSince(date) / 60)
        if minutes < 1 { return .justNow }
        if minutes < 60 { return .minutes(minutes) }
        if minutes < 60 * 24 { return .hours(minutes / 60) }
        return .days(minutes / (60 * 24))
    }

    /// The badge the platform's agent list gives: "Setting up…" while the
    /// agent has no instructions yet, else its status.
    static func badge(_ agent: AgentItem) -> AgentBadge {
        if agent.systemPrompt.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { return .setup }
        switch agent.status {
        case "active": return .active
        case "paused": return .paused
        default: return .draft
        }
    }

    /// What started a run; routines and their test runs read as routine, anything unknown as manual.
    static func trigger(_ type: String?) -> RunTrigger {
        switch type {
        case "event": return .event
        case "chat": return .chat
        case let type? where type.hasPrefix("routine"): return .routine
        default: return .manual
        }
    }

    /// The tools whose permissions are all granted (`object:*` and `*` grant every key they cover).
    static func unlockedTools(_ catalog: [ToolItem], permissions: [String]) -> [ToolItem] {
        let granted = Set(permissions)
        return catalog.filter { tool in
            tool.requiredPermissions.allSatisfy { key in
                let object = key.split(separator: ":", maxSplits: 1).first.map(String.init) ?? key
                return granted.contains(key) || granted.contains("\(object):*") || granted.contains("*")
            }
        }
    }

    /// Agents whose name or description has `query` in it.
    static func search(_ agents: [AgentItem], query: String) -> [AgentItem] {
        let needle = query.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard !needle.isEmpty else { return agents }
        return agents.filter { $0.name.lowercased().contains(needle) || ($0.description ?? "").lowercased().contains(needle) }
    }

    /// Runs of several agents, newest first, at most `limit`.
    static func newestRuns(_ batches: [[RunItem]], limit: Int) -> [RunItem] {
        Array(batches.flatMap { $0 }.sorted { $0.createdAt > $1.createdAt }.prefix(limit))
    }

    /// True when the workspace has no credits left to spend. Unknown never blocks: the server still answers 402.
    static func outOfCredits(_ credits: Credits?) -> Bool {
        guard let credits else { return false }
        return credits.isExhausted || credits.currentBalance <= 0
    }

    /// The chat's own name, or nil while the server still calls it "New Conversation".
    static func chatName(_ name: String?) -> String? {
        guard let trimmed = name?.trimmingCharacters(in: .whitespacesAndNewlines), !trimmed.isEmpty, trimmed != unnamedChat else { return nil }
        return trimmed
    }

    /// A message list with `message` added at the end, unless it is already there.
    static func appendIfMissing(_ messages: [ChatMessage], _ message: ChatMessage) -> [ChatMessage] {
        messages.contains { $0.id == message.id } ? messages : messages + [message]
    }

    /// Whether an assistant reply follows the message `userMessageID`.
    static func hasReplyAfter(_ messages: [ChatMessage], userMessageID: String) -> Bool {
        guard let index = messages.firstIndex(where: { $0.id == userMessageID }) else { return false }
        return messages[(index + 1)...].contains { $0.role == "assistant" }
    }

    /// The questions an assistant message's tool steps asked: `ask_user`
    /// steps that have run, each one's `args` validated as the platform does
    /// (`weldagent-questions.ts`). `toolInvocations` is the JSON, as
    /// `JSONSerialization` reads it.
    static func questions(role: String, toolInvocations: Any?) -> [AgentQuestion] {
        guard role == "assistant", let steps = toolInvocations as? [Any] else { return [] }
        return steps.compactMap { step in
            guard let item = step as? [String: Any],
                  JSON.string(item["toolName"]) == askUserTool,
                  JSON.string(item["state"]) == "result"
            else { return nil }
            return parseQuestion(item["args"])
        }
    }

    /// A question as the `ask_user` tool takes it, or nil when it doesn't fit.
    static func parseQuestion(_ value: Any?) -> AgentQuestion? {
        guard let item = value as? [String: Any],
              let question = JSON.string(item["question"]), (3...300).contains(question.utf16.count),
              let rawOptions = item["options"] as? [Any]
        else { return nil }
        var options: [QuestionOption] = []
        for raw in rawOptions {
            guard let option = raw as? [String: Any],
                  let label = JSON.string(option["label"]), (1...80).contains(label.utf16.count)
            else { return nil }
            var description: String?
            if let text = option["description"], !(text is NSNull) {
                guard let string = JSON.string(text), string.utf16.count <= 160 else { return nil }
                description = string
            }
            options.append(QuestionOption(label: label, description: description))
        }
        guard (2...4).contains(options.count) else { return nil }
        var multi = false
        if let flag = item["multiSelect"] {
            guard let bool = JSON.bool(flag) else { return nil }
            multi = bool
        }
        return AgentQuestion(question: question, options: options, multiSelect: multi)
    }

    /// Where a record lives on the web platform (`record-links.ts`), or nil when it has no page.
    static func recordPagePath(type: String, id: String) -> String? {
        let encoded = id.addingPercentEncoding(withAllowedCharacters: uriComponent) ?? id
        switch type {
        case "article": return "/welddesk/help-center/articles/\(encoded)"
        case "invoice": return "/weldbooks/invoices/\(encoded)"
        case "bill": return "/weldbooks/bills/\(encoded)"
        case "project": return "/weldflow/project/\(encoded)"
        case "task": return "/weldflow/task/\(encoded)"
        case "domain": return "/weldhost/domains/\(encoded)"
        case "sheet": return "/weldsheets/\(encoded)"
        case "board": return "/weldboard/\(encoded)"
        default: return nil
        }
    }

    /// What JavaScript's `encodeURIComponent` leaves as it is.
    private static let uriComponent = CharacterSet(charactersIn: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_.!~*'()")

    /// Where credits are bought: the platform's billing page (in-app purchase is not available).
    static func topUpURL(serverOrigin: String) -> String {
        "\(trimmedOrigin(serverOrigin))/settings/billing"
    }

    /// The server origin without a trailing slash, to put a path after.
    static func trimmedOrigin(_ origin: String) -> String {
        var trimmed = origin
        while trimmed.hasSuffix("/") { trimmed.removeLast() }
        return trimmed
    }
}

/// Reading `JSONSerialization`'s values strictly: a JSON string is a
/// `String`, a JSON number an `NSNumber` that isn't a boolean, a JSON boolean
/// a boolean `NSNumber`.
enum JSON {
    static func parse(_ text: String) -> Any? {
        try? JSONSerialization.jsonObject(with: Data(text.utf8), options: [.fragmentsAllowed])
    }

    static func string(_ value: Any?) -> String? {
        value as? String
    }

    static func isBoolean(_ value: Any?) -> Bool {
        guard let number = value as? NSNumber else { return false }
        return CFGetTypeID(number) == CFBooleanGetTypeID()
    }

    static func bool(_ value: Any?) -> Bool? {
        guard isBoolean(value), let number = value as? NSNumber else { return nil }
        return number.boolValue
    }

    static func number(_ value: Any?) -> Double? {
        guard !(value is String), !isBoolean(value), let number = value as? NSNumber else { return nil }
        return number.doubleValue
    }
}
