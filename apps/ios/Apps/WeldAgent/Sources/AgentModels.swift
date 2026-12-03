import Foundation

/// A workspace agent, as the screens show it.
struct AgentItem: Identifiable, Equatable, Hashable {
    let id: String
    let name: String
    let description: String?
    let status: String
    let systemPrompt: String
    let permissions: [String]
    let eventSubscriptions: [String]
    let totalRuns: Int
    let lastRunAt: String?
    let canEdit: Bool
}

/// A tool of the agent catalog, unlocked once every one of its permissions is granted.
struct ToolItem: Identifiable, Equatable {
    let id: String
    let name: String
    let description: String?
    let requiredPermissions: [String]
}

/// One run of an agent; `agentName` is filled in where runs of several agents are listed together.
struct RunItem: Identifiable, Equatable {
    let id: String
    let agentID: String
    let agentName: String
    let status: String
    let triggerType: String?
    let summary: String?
    let error: String?
    let createdAt: String
}

/// A chat with an agent.
struct ChatItem: Identifiable, Equatable {
    let id: String
    let name: String
    let agentID: String?
    let lastMessageAt: String?
    let createdAt: String
}

/// A multiple-choice question the agent asked with `ask_user`.
struct AgentQuestion: Equatable {
    let question: String
    let options: [QuestionOption]
    let multiSelect: Bool
}

struct QuestionOption: Equatable {
    let label: String
    let description: String?
}

/// A message of a chat, with the questions its tool steps asked.
struct ChatMessage: Identifiable, Equatable {
    let id: String
    let role: String
    let content: String
    let createdAt: String
    let questions: [AgentQuestion]

    var isUser: Bool { role == "user" }
}

/// What sending a message answered: the saved message, and the reply when the server already has it.
struct TurnOutcome: Equatable {
    let userMessage: ChatMessage
    let assistantMessage: ChatMessage?
    let pending: Bool
}

/// The workspace's AI credit wallet.
struct Credits: Equatable {
    let currentBalance: Int
    let monthlyAllocation: Int
    let usagePercentage: Double
    let isLow: Bool
    let isExhausted: Bool
    let daysRemaining: Int?
}

/// Where the app can go: the tabs and the pushed screens.
enum AgentRoute: Equatable, Hashable {
    case home
    case agents
    case activity
    case more
    case newChat
    case newAgent
    case credits
    case settings
    case agent(String)
    case chat(String)
}

/// How an agent's badge reads, as the platform's agent list shows it.
enum AgentBadge: Equatable {
    case setup, active, paused, draft
}

/// What started a run.
enum RunTrigger: Equatable {
    case manual, event, chat, routine
}

/// How long ago something happened, for "5m ago" and "Last run 2h ago".
enum Ago: Equatable {
    case never
    case justNow
    case minutes(Int)
    case hours(Int)
    case days(Int)
}
