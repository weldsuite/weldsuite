package com.weldsuite.weldagent

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import org.weldsuite.core.WeldDate
import java.time.Duration
import java.time.Instant

/** The app's rules, apart from the screens, so they can be tested. */
object AgentLogic {
    /** What the server names a chat until its first message renames it. */
    const val UNNAMED_CHAT = "New Conversation"

    /** The tool an agent calls to ask a multiple-choice question. */
    const val ASK_USER_TOOL = "ask_user"

    /** The app's link scheme, as the Expo app had it. */
    const val SCHEME = "weldagent"

    private val ID = Regex("^[A-Za-z0-9_-]+$")

    /**
     * A `weldagent://` link, as the Expo app's routes took them:
     * `chat/<id>`, `chat/new`, `agent/<id>`, `agent/new`, `credits`,
     * `settings`, and the tabs (`agents`, `activity`, `more`, nothing for Home).
     */
    fun routeForLink(link: String?): AgentRoute? {
        val text = link?.trim() ?: return null
        if (!text.startsWith("$SCHEME:", ignoreCase = true)) return null
        val path = text.substring(SCHEME.length + 1)
            .substringBefore('#')
            .substringBefore('?')
            .split('/')
            .filter { it.isNotEmpty() }
        return when (path.firstOrNull()?.lowercase()) {
            null -> AgentRoute.Home
            "chat" -> when (val id = path.getOrNull(1)) {
                null, "new" -> AgentRoute.NewChat
                else -> if (ID.matches(id)) AgentRoute.Chat(id) else null
            }
            "agent" -> when (val id = path.getOrNull(1)) {
                null -> AgentRoute.Agents
                "new" -> AgentRoute.NewAgent
                else -> if (ID.matches(id)) AgentRoute.Agent(id) else null
            }
            "credits" -> AgentRoute.Credits
            "settings" -> AgentRoute.Settings
            "agents" -> AgentRoute.Agents
            "activity" -> AgentRoute.Activity
            "more" -> AgentRoute.More
            else -> null
        }
    }

    /**
     * Where a tapped notification goes, as the Expo app read it: an explicit
     * `conversationId` or `agentId`, else the id in `actionUrl`
     * (`/weldagent/chat/<id>`, `/weldagent/agent/<id>`). Null when it names
     * neither, and the app just opens.
     */
    fun routeForPush(values: Map<String, String>): AgentRoute? {
        val chat = pushId(values, "conversationId", Regex("/weldagent/chat/([^/?#]+)"))
        if (chat != null) return AgentRoute.Chat(chat)
        val agent = pushId(values, "agentId", Regex("/weldagent/agent/([^/?#]+)"))
        if (agent != null) return AgentRoute.Agent(agent)
        return null
    }

    /** The chat a notification is about, if any. */
    fun chatIdFromPush(values: Map<String, String>): String? =
        pushId(values, "conversationId", Regex("/weldagent/chat/([^/?#]+)"))

    private fun pushId(values: Map<String, String>, key: String, pattern: Regex): String? {
        val explicit = values[key]?.takeIf { ID.matches(it) }
        if (explicit != null) return explicit
        val scraped = values["actionUrl"]?.let { pattern.find(it)?.groupValues?.get(1) }
        return scraped?.takeIf { ID.matches(it) }
    }

    /** How long ago [timestamp] was, from [now]; Never for none or one that doesn't parse. */
    fun ago(timestamp: String?, now: Instant = Instant.now()): Ago {
        val instant = WeldDate.parse(timestamp) ?: return Ago.Never
        val minutes = Duration.between(instant, now).toMinutes()
        return when {
            minutes < 1 -> Ago.JustNow
            minutes < 60 -> Ago.Minutes(minutes.toInt())
            minutes < 60 * 24 -> Ago.Hours((minutes / 60).toInt())
            else -> Ago.Days((minutes / (60 * 24)).toInt())
        }
    }

    /**
     * The badge the platform's agent list gives: "Setting up…" while the
     * agent has no instructions yet, else its status.
     */
    fun badge(agent: AgentItem): AgentBadge = when {
        agent.systemPrompt.isBlank() -> AgentBadge.Setup
        agent.status == "active" -> AgentBadge.Active
        agent.status == "paused" -> AgentBadge.Paused
        else -> AgentBadge.Draft
    }

    /** What started a run; routines and their test runs read as Routine, anything unknown as Manual. */
    fun trigger(type: String?): RunTrigger = when {
        type == "event" -> RunTrigger.Event
        type == "chat" -> RunTrigger.Chat
        type?.startsWith("routine") == true -> RunTrigger.Routine
        else -> RunTrigger.Manual
    }

    /** The tools whose permissions are all granted (`object:*` and `*` grant every key they cover). */
    fun unlockedTools(catalog: List<ToolItem>, permissions: Collection<String>): List<ToolItem> {
        val granted = permissions.toSet()
        return catalog.filter { tool ->
            tool.requiredPermissions.all { key ->
                key in granted || "${key.substringBefore(':')}:*" in granted || "*" in granted
            }
        }
    }

    /** Agents whose name or description has [query] in it. */
    fun search(agents: List<AgentItem>, query: String): List<AgentItem> {
        val needle = query.trim().lowercase()
        if (needle.isEmpty()) return agents
        return agents.filter { it.name.lowercase().contains(needle) || it.description.orEmpty().lowercase().contains(needle) }
    }

    /** Runs of several agents, newest first, at most [limit]. */
    fun newestRuns(batches: List<List<RunItem>>, limit: Int): List<RunItem> =
        batches.flatten().sortedByDescending { it.createdAt }.take(limit)

    /** True when the workspace has no credits left to spend. Unknown never blocks: the server still answers 402. */
    fun outOfCredits(credits: Credits?): Boolean = credits != null && (credits.isExhausted || credits.currentBalance <= 0)

    /** The chat's own name, or null while the server still calls it "New Conversation". */
    fun chatName(name: String?): String? = name?.trim()?.takeIf { it.isNotEmpty() && it != UNNAMED_CHAT }

    /** A message list with [message] added at the end, unless it is already there. */
    fun appendIfMissing(messages: List<ChatMessage>, message: ChatMessage): List<ChatMessage> =
        if (messages.any { it.id == message.id }) messages else messages + message

    /** Whether an assistant reply follows the message [userMessageId]. */
    fun hasReplyAfter(messages: List<ChatMessage>, userMessageId: String): Boolean {
        val index = messages.indexOfFirst { it.id == userMessageId }
        return index >= 0 && messages.drop(index + 1).any { it.role == "assistant" }
    }

    /**
     * The questions an assistant message's tool steps asked: `ask_user`
     * steps that have run, each one's `args` validated as the platform does
     * (`weldagent-questions.ts`).
     */
    fun questions(role: String, toolInvocations: JsonElement?): List<AgentQuestion> {
        if (role != "assistant") return emptyList()
        val steps = toolInvocations as? JsonArray ?: return emptyList()
        return steps.mapNotNull { step ->
            val item = step as? JsonObject ?: return@mapNotNull null
            if (item.string("toolName") != ASK_USER_TOOL || item.string("state") != "result") return@mapNotNull null
            parseQuestion(item["args"])
        }
    }

    /** A question as the `ask_user` tool takes it, or null when it doesn't fit. */
    fun parseQuestion(value: JsonElement?): AgentQuestion? {
        val item = value as? JsonObject ?: return null
        val question = item.string("question")?.takeIf { it.length in 3..300 } ?: return null
        val options = (item["options"] as? JsonArray ?: return null).map { raw ->
            val option = raw as? JsonObject ?: return null
            val label = option.string("label")?.takeIf { it.length in 1..80 } ?: return null
            val description = when (val text = option["description"]) {
                null -> null
                is JsonPrimitive -> if (text.isString && text.content.length <= 160) text.content else return null
                else -> return null
            }
            QuestionOption(label, description)
        }
        if (options.size !in 2..4) return null
        val multi = when (val flag = item["multiSelect"]) {
            null -> false
            is JsonPrimitive -> flag.booleanOrNull ?: return null
            else -> return null
        }
        return AgentQuestion(question, options, multi)
    }

    /** Where a record lives on the web platform (`record-links.ts`), or null when it has no page. */
    fun recordPagePath(type: String, id: String): String? {
        val encoded = java.net.URLEncoder.encode(id, "UTF-8").replace("+", "%20")
        return when (type) {
            "article" -> "/welddesk/help-center/articles/$encoded"
            "invoice" -> "/weldbooks/invoices/$encoded"
            "bill" -> "/weldbooks/bills/$encoded"
            "project" -> "/weldflow/project/$encoded"
            "task" -> "/weldflow/task/$encoded"
            "domain" -> "/weldhost/domains/$encoded"
            "sheet" -> "/weldsheets/$encoded"
            "board" -> "/weldboard/$encoded"
            else -> null
        }
    }

    /** Where credits are bought: the platform's billing page (in-app purchase is not available). */
    fun topUpUrl(serverOrigin: String): String = "${serverOrigin.trimEnd('/')}/settings/billing"

    private fun JsonObject.string(key: String): String? = (this[key] as? JsonPrimitive)?.takeIf { it.isString }?.contentOrNull
}
