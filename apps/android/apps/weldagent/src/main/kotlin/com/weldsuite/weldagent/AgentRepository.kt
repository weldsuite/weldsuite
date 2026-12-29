package com.weldsuite.weldagent

import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import org.weldsuite.api.weldagent.apis.DefaultApi
import org.weldsuite.api.weldagent.models.Agent
import org.weldsuite.api.weldagent.models.AgentCreateInput
import org.weldsuite.api.weldagent.models.AgentMessage
import org.weldsuite.api.weldagent.models.AgentMessageList
import org.weldsuite.api.weldagent.models.AgentRun
import org.weldsuite.api.weldagent.models.AgentRunInput
import org.weldsuite.api.weldagent.models.AgentTool
import org.weldsuite.api.weldagent.models.AgentUpdateInput
import org.weldsuite.api.weldagent.models.AutoTitleInput
import org.weldsuite.api.weldagent.models.Conversation
import org.weldsuite.api.weldagent.models.ConversationCreateInput
import org.weldsuite.api.weldagent.models.CreditsBalance
import org.weldsuite.api.weldagent.models.ReportInput
import org.weldsuite.api.weldagent.models.TurnInput
import org.weldsuite.api.weldagent.models.TurnResponse
import org.weldsuite.core.AppEnvironment
import org.weldsuite.core.WeldJson
import org.weldsuite.core.api.apiCall
import org.weldsuite.core.api.apiCallNoContent
import retrofit2.Response
import retrofit2.http.Body
import retrofit2.http.GET
import retrofit2.http.POST
import retrofit2.http.Path
import retrofit2.http.Query
import java.time.ZoneId

/**
 * `listConversationMessages` and `completeConversationTurn`, answered as
 * JSON: the generated types read the messages, and [AgentRepository.message]
 * the question each `ask_user` step carries in its `args`, which the
 * generated client can't type (see `AgentToolInvocation` in
 * `weldagent.yaml`). Same client, same headers.
 */
internal interface ChatApi {
    @GET("api/weldagent/conversations/{conversationId}/messages")
    suspend fun messages(@Path("conversationId") conversationId: String, @Query("limit") limit: Int): Response<JsonElement>

    @POST("api/weldagent/conversations/{conversationId}/complete-turn")
    suspend fun completeTurn(@Path("conversationId") conversationId: String, @Body input: TurnInput): Response<JsonElement>
}

/**
 * WeldAgent's calls. The generated API types are mapped to the app's own
 * models here and nowhere else, so a rename in the generated code stays in
 * this file.
 */
class AgentRepository(private val env: AppEnvironment) {
    private val api: DefaultApi get() = env.api.create()
    private val chats: ChatApi get() = env.api.create()

    /** Nothing is kept between calls; the workspace switch has nothing to drop. */
    fun clear() = Unit

    // ---------------------------------------------------------------- agents

    suspend fun agents(status: String? = null): List<AgentItem> = apiCall { api.listAgents(status) }.data.map(::agent)

    suspend fun agent(id: String): AgentItem = agent(apiCall { api.getAgent(id) }.data)

    suspend fun createAgent(name: String): AgentItem = agent(apiCall { api.createAgent(AgentCreateInput(name)) }.data)

    /** Saves what the screen edits; a cleared description is sent as "", which the server keeps as none. */
    suspend fun updateAgent(id: String, name: String, description: String, systemPrompt: String, permissions: List<String>): AgentItem =
        agent(
            apiCall {
                api.updateAgent(id, AgentUpdateInput(name = name, description = description, systemPrompt = systemPrompt, permissions = permissions))
            }.data,
        )

    /** Activates the agent; the server answers without it when it couldn't, and then it is read again. */
    suspend fun activate(id: String): AgentItem = apiCall { api.activateAgent(id) }.data?.let(::agent) ?: agent(id)

    suspend fun pause(id: String): AgentItem = agent(apiCall { api.pauseAgent(id) }.data)

    suspend fun delete(id: String) = apiCallNoContent { api.deleteAgent(id) }

    suspend fun grantablePermissions(): List<String> = apiCall { api.listGrantablePermissions() }.data

    suspend fun tools(): List<ToolItem> = apiCall { api.listAgentTools() }.data.map(::tool)

    suspend fun runs(agentId: String, agentName: String, limit: Int): List<RunItem> =
        apiCall { api.listAgentRuns(agentId, limit) }.data.map { run(it, agentName) }

    /** Runs the agent now; true when it finished well. */
    suspend fun run(id: String, message: String?): Boolean =
        apiCall { api.runAgent(id, AgentRunInput(message = message?.trim()?.takeIf { it.isNotEmpty() })) }.data.success

    /**
     * The newest runs of the first [agentLimit] agents, [perAgent] each,
     * newest first. An agent whose runs don't load is left out, as on the
     * web.
     */
    suspend fun recentRuns(agents: List<AgentItem>, agentLimit: Int, perAgent: Int, limit: Int): List<RunItem> = coroutineScope {
        val batches = agents.take(agentLimit).map { agent ->
            async { runCatching { runs(agent.id, agent.name, perAgent) }.getOrDefault(emptyList()) }
        }.map { it.await() }
        AgentLogic.newestRuns(batches, limit)
    }

    // ---------------------------------------------------------------- chats

    suspend fun chats(limit: Int): List<ChatItem> = apiCall { api.listConversations(limit, null) }.data.map(::chat)

    /** A new chat with [agentId], named by the server until its first message renames it. */
    suspend fun createChat(agentId: String): ChatItem = chat(apiCall { api.createConversation(ConversationCreateInput(agentId = agentId)) }.data)

    suspend fun messages(chatId: String): List<ChatMessage> = messageList(apiCall { chats.messages(chatId, MESSAGE_LIMIT) })

    /** Sends [content]; the reply is generated in the background unless the server already has it. */
    suspend fun send(chatId: String, content: String): TurnOutcome {
        val zone = runCatching { ZoneId.systemDefault().id }.getOrNull()?.takeIf { it.length in 1..64 }
        return turn(apiCall { chats.completeTurn(chatId, TurnInput(content = content, timezone = zone)) })
    }

    /** Reports an agent's reply to WeldSuite, with what the person wrote about it. */
    suspend fun report(chatId: String, messageId: String, comment: String) {
        apiCall { api.reportAgentMessage(chatId, messageId, ReportInput(comment = comment.trim().ifEmpty { null })) }
    }

    /** Names the chat after its first message; the new name, or null when it kept its own. */
    suspend fun autoTitle(chatId: String, firstMessage: String): String? =
        apiCall { api.autoTitleConversation(chatId, AutoTitleInput(firstMessage)) }.data.name.takeIf { it.isNotBlank() }

    /** The person saw the work this chat shows, so it leaves "Ready for you" on Home. */
    suspend fun markWorkSeen(chatId: String) = apiCallNoContent { api.markWorkSeen(chatId) }

    /** Cells of a spreadsheet, [row] (counted from 0) among them. */
    suspend fun sheetCells(sheetId: String, tab: String?, row: Int?, language: String): SheetCells {
        val locale = DefaultApi.LocaleGetSheetCells.entries.firstOrNull { it.value == language } ?: DefaultApi.LocaleGetSheetCells.EN
        val cells = apiCall { api.getSheetCells(sheetId, tab, row, locale) }.data
        return SheetCells(cells.name, cells.tab, cells.tabs, cells.firstRow, cells.rows.map { row -> row.map { SheetCell(it.text, it.number) } }, cells.more)
    }

    // ---------------------------------------------------------------- credits

    suspend fun credits(): Credits = credits(apiCall { api.getCreditsBalance() }.data)

    companion object {
        /** The latest messages a chat shows, as the Expo app loaded them. */
        const val MESSAGE_LIMIT = 200

        fun agent(item: Agent): AgentItem = AgentItem(
            id = item.id,
            name = item.name,
            description = item.description?.takeIf { it.isNotBlank() },
            status = item.status,
            systemPrompt = item.systemPrompt,
            permissions = item.permissions,
            eventSubscriptions = item.eventSubscriptions,
            totalRuns = item.totalRuns ?: 0,
            lastRunAt = item.lastRunAt,
            // Without the capability (an older server) the server still refuses what isn't allowed.
            canEdit = item.capabilities?.canEdit ?: true,
        )

        fun tool(item: AgentTool): ToolItem = ToolItem(item.id, item.name, item.description, item.requiredPermissions)

        fun run(item: AgentRun, agentName: String): RunItem = RunItem(
            id = item.id,
            agentId = item.agentId,
            agentName = agentName,
            status = item.status,
            triggerType = item.triggerType,
            summary = item.result?.summary?.takeIf { it.isNotBlank() },
            error = item.error?.takeIf { it.isNotBlank() },
            createdAt = item.createdAt,
        )

        fun chat(item: Conversation): ChatItem = ChatItem(item.id, item.name, item.agentId, item.lastMessageAt, item.createdAt)

        fun credits(item: CreditsBalance): Credits = Credits(
            currentBalance = item.currentBalance,
            monthlyAllocation = item.monthlyAllocation,
            usagePercentage = item.usagePercentage,
            isLow = item.isLow,
            isExhausted = item.isExhausted,
            daysRemaining = item.daysRemaining,
        )

        /** A message, with the questions its `ask_user` steps asked (their `args`, read from [json]). */
        fun message(item: AgentMessage, json: JsonElement?): ChatMessage = ChatMessage(
            id = item.id,
            role = item.role,
            content = item.content,
            createdAt = item.createdAt,
            questions = AgentLogic.questions(item.role, (json as? JsonObject)?.get("toolInvocations")),
        )

        /** `listConversationMessages` as JSON. */
        fun messageList(json: JsonElement): List<ChatMessage> {
            val list = WeldJson.decodeFromJsonElement(AgentMessageList.serializer(), json).data
            val raw = ((json as? JsonObject)?.get("data") as? JsonArray).orEmpty()
            return list.mapIndexed { i, item -> message(item, raw.getOrNull(i)) }
        }

        /** `completeConversationTurn` as JSON. */
        fun turn(json: JsonElement): TurnOutcome {
            val turn = WeldJson.decodeFromJsonElement(TurnResponse.serializer(), json).data
            val raw = (json as? JsonObject)?.get("data") as? JsonObject
            return TurnOutcome(
                userMessage = message(turn.userMessage, raw?.get("userMessage")),
                assistantMessage = turn.assistantMessage?.let { message(it, raw?.get("assistantMessage")) },
                pending = turn.pending,
            )
        }
    }
}
