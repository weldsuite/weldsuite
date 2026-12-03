package com.weldsuite.weldagent

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.weldsuite.api.weldagent.models.Agent
import org.weldsuite.api.weldagent.models.AgentCapabilities
import org.weldsuite.api.weldagent.models.AgentRun
import org.weldsuite.api.weldagent.models.AgentRunResult
import org.weldsuite.core.WeldJson

/** The server's answers, as the server sends them, read into the app's models. */
class AgentRepositoryTest {
    @Test
    fun messagesKeepTheQuestionsTheirStepsAsked() {
        val json = WeldJson.parseToJsonElement(
            """
            {"data":[
              {"id":"m1","conversationId":"c1","role":"user","content":"Set up a digest","createdAt":"2026-12-03T09:00:00Z","toolInvocations":null},
              {"id":"m2","conversationId":"c1","role":"assistant","content":"Sure.","createdAt":"2026-12-03T09:00:05Z","unknownField":1,
               "toolInvocations":[{"toolName":"ask_user","state":"result","toolCallId":"x","args":{"question":"How often?","options":[{"label":"Daily"},{"label":"Weekly"}]},"result":"ok"}]}
            ]}
            """,
        )
        val messages = AgentRepository.messageList(json)
        assertEquals(listOf("m1", "m2"), messages.map { it.id })
        assertTrue(messages[0].isUser)
        assertEquals(emptyList<AgentQuestion>(), messages[0].questions)
        assertEquals("How often?", messages[1].questions.single().question)
    }

    @Test
    fun aTurnInTheBackgroundHasNoReplyYet() {
        val json = WeldJson.parseToJsonElement(
            """
            {"data":{"status":"accepted","pending":true,"assistantMessage":null,
              "userMessage":{"id":"m3","conversationId":"c1","role":"user","content":"Hi","createdAt":"2026-12-03T09:01:00Z"}}}
            """,
        )
        val turn = AgentRepository.turn(json)
        assertTrue(turn.pending)
        assertEquals("m3", turn.userMessage.id)
        assertNull(turn.assistantMessage)
    }

    @Test
    fun anAgentReadsWithItsDefaults() {
        val agent = AgentRepository.agent(
            Agent(
                id = "agt_1",
                name = "Lead helper",
                status = "draft",
                systemPrompt = "",
                permissions = listOf("leads:read"),
                eventSubscriptions = emptyList(),
                createdAt = "2026-12-03T09:00:00Z",
                updatedAt = "2026-12-03T09:00:00Z",
                description = " ",
                capabilities = AgentCapabilities(canEdit = false),
            ),
        )
        assertNull(agent.description)
        assertEquals(0, agent.totalRuns)
        assertFalse(agent.canEdit)
    }

    @Test
    fun aRunKeepsItsSummaryOrError() {
        val run = AgentRepository.run(
            AgentRun(id = "run_1", agentId = "agt_1", status = "failed", createdAt = "2026-12-03T09:00:00Z", error = "Out of credits", result = AgentRunResult(summary = "")),
            agentName = "Lead helper",
        )
        assertNull(run.summary)
        assertEquals("Out of credits", run.error)
        assertEquals("Lead helper", run.agentName)
    }
}
