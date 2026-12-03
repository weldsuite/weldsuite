package com.weldsuite.weldagent

/** A workspace agent, as the screens show it. */
data class AgentItem(
    val id: String,
    val name: String,
    val description: String?,
    val status: String,
    val systemPrompt: String,
    val permissions: List<String>,
    val eventSubscriptions: List<String>,
    val totalRuns: Int,
    val lastRunAt: String?,
    val canEdit: Boolean,
)

/** A tool of the agent catalog, unlocked once every one of its permissions is granted. */
data class ToolItem(val id: String, val name: String, val description: String?, val requiredPermissions: List<String>)

/** One run of an agent; [agentName] is filled in where runs of several agents are listed together. */
data class RunItem(
    val id: String,
    val agentId: String,
    val agentName: String,
    val status: String,
    val triggerType: String?,
    val summary: String?,
    val error: String?,
    val createdAt: String,
)

/** A chat with an agent. */
data class ChatItem(
    val id: String,
    val name: String,
    val agentId: String?,
    val lastMessageAt: String?,
    val createdAt: String,
)

/** A multiple-choice question the agent asked with `ask_user`. */
data class AgentQuestion(val question: String, val options: List<QuestionOption>, val multiSelect: Boolean)

data class QuestionOption(val label: String, val description: String?)

/** A message of a chat, with the questions its tool steps asked. */
data class ChatMessage(
    val id: String,
    val role: String,
    val content: String,
    val createdAt: String,
    val questions: List<AgentQuestion>,
) {
    val isUser: Boolean get() = role == "user"
}

/** What sending a message answered: the saved message, and the reply when the server already has it. */
data class TurnOutcome(val userMessage: ChatMessage, val assistantMessage: ChatMessage?, val pending: Boolean)

/** The workspace's AI credit wallet. */
data class Credits(
    val currentBalance: Int,
    val monthlyAllocation: Int,
    val usagePercentage: Double,
    val isLow: Boolean,
    val isExhausted: Boolean,
    val daysRemaining: Int?,
)

/** Where the app can go: the tabs and the pushed screens. */
sealed interface AgentRoute {
    data object Home : AgentRoute
    data object Agents : AgentRoute
    data object Activity : AgentRoute
    data object More : AgentRoute
    data object NewChat : AgentRoute
    data object NewAgent : AgentRoute
    data object Credits : AgentRoute
    data object Settings : AgentRoute
    data class Agent(val id: String) : AgentRoute
    data class Chat(val id: String) : AgentRoute
}

/** How an agent's badge reads, as the platform's agent list shows it. */
enum class AgentBadge { Setup, Active, Paused, Draft }

/** What started a run. */
enum class RunTrigger { Manual, Event, Chat, Routine }

/** How long ago something happened, for "5m ago" and "Last run 2h ago". */
sealed interface Ago {
    data object Never : Ago
    data object JustNow : Ago
    data class Minutes(val count: Int) : Ago
    data class Hours(val count: Int) : Ago
    data class Days(val count: Int) : Ago
}
