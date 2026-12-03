package com.weldsuite.weldagent

import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.Instant

class AgentLogicTest {
    private fun agent(status: String = "active", prompt: String = "Do things", description: String? = null, name: String = "Lead helper") = AgentItem(
        id = "agt_1",
        name = name,
        description = description,
        status = status,
        systemPrompt = prompt,
        permissions = emptyList(),
        eventSubscriptions = emptyList(),
        totalRuns = 0,
        lastRunAt = null,
        canEdit = true,
    )

    @Test
    fun linksOpenTheExpoAppsRoutes() {
        assertEquals(AgentRoute.Chat("conv_1"), AgentLogic.routeForLink("weldagent://chat/conv_1"))
        assertEquals(AgentRoute.NewChat, AgentLogic.routeForLink("weldagent://chat/new"))
        assertEquals(AgentRoute.Agent("agt_9"), AgentLogic.routeForLink("weldagent://agent/agt_9?from=push"))
        assertEquals(AgentRoute.NewAgent, AgentLogic.routeForLink("weldagent://agent/new"))
        assertEquals(AgentRoute.Credits, AgentLogic.routeForLink("weldagent://credits"))
        assertEquals(AgentRoute.Settings, AgentLogic.routeForLink("weldagent://settings"))
        assertEquals(AgentRoute.Agents, AgentLogic.routeForLink("weldagent://agents"))
        assertEquals(AgentRoute.Activity, AgentLogic.routeForLink("weldagent://activity"))
        assertEquals(AgentRoute.More, AgentLogic.routeForLink("weldagent://more"))
        assertEquals(AgentRoute.Home, AgentLogic.routeForLink("weldagent://"))
        assertNull(AgentLogic.routeForLink("weldagent://chat/../../etc"))
        assertNull(AgentLogic.routeForLink("weldagent://sso-callback"))
        assertNull(AgentLogic.routeForLink("https://weldsuite.eu/weldagent/chat/conv_1"))
        assertNull(AgentLogic.routeForLink(null))
    }

    @Test
    fun aTappedPushOpensItsChatThenItsAgent() {
        assertEquals(AgentRoute.Chat("conv_1"), AgentLogic.routeForPush(mapOf("conversationId" to "conv_1", "agentId" to "agt_1")))
        assertEquals(AgentRoute.Agent("agt_1"), AgentLogic.routeForPush(mapOf("agentId" to "agt_1")))
        assertEquals(AgentRoute.Chat("conv_2"), AgentLogic.routeForPush(mapOf("actionUrl" to "/weldagent/chat/conv_2?x=1")))
        assertEquals(AgentRoute.Agent("agt_3"), AgentLogic.routeForPush(mapOf("actionUrl" to "https://app.weldsuite.eu/weldagent/agent/agt_3/run/run_1")))
        // A malformed explicit id falls back to the link, and a malformed link is nothing.
        assertEquals(AgentRoute.Chat("conv_4"), AgentLogic.routeForPush(mapOf("conversationId" to "bad id", "actionUrl" to "/weldagent/chat/conv_4")))
        assertNull(AgentLogic.routeForPush(mapOf("actionUrl" to "/weldagent/chat/bad%20id")))
        assertNull(AgentLogic.routeForPush(mapOf("notificationType" to "other")))
        assertEquals("conv_1", AgentLogic.chatIdFromPush(mapOf("conversationId" to "conv_1")))
    }

    @Test
    fun agoCountsMinutesHoursAndDays() {
        val now = Instant.parse("2026-12-03T12:00:00Z")
        assertEquals(Ago.Never, AgentLogic.ago(null, now))
        assertEquals(Ago.Never, AgentLogic.ago("not a date", now))
        assertEquals(Ago.JustNow, AgentLogic.ago("2026-12-03T11:59:30Z", now))
        assertEquals(Ago.Minutes(5), AgentLogic.ago("2026-12-03T11:55:00.000Z", now))
        assertEquals(Ago.Hours(3), AgentLogic.ago("2026-12-03T08:30:00Z", now))
        assertEquals(Ago.Days(2), AgentLogic.ago("2026-12-01T11:00:00Z", now))
    }

    @Test
    fun theBadgeSaysSettingUpUntilTheAgentHasInstructions() {
        assertEquals(AgentBadge.Setup, AgentLogic.badge(agent(prompt = "  ")))
        assertEquals(AgentBadge.Active, AgentLogic.badge(agent()))
        assertEquals(AgentBadge.Paused, AgentLogic.badge(agent(status = "paused")))
        assertEquals(AgentBadge.Draft, AgentLogic.badge(agent(status = "draft")))
    }

    @Test
    fun triggersReadAsTheirKind() {
        assertEquals(RunTrigger.Manual, AgentLogic.trigger(null))
        assertEquals(RunTrigger.Manual, AgentLogic.trigger("manual"))
        assertEquals(RunTrigger.Event, AgentLogic.trigger("event"))
        assertEquals(RunTrigger.Chat, AgentLogic.trigger("chat"))
        assertEquals(RunTrigger.Routine, AgentLogic.trigger("routine"))
        assertEquals(RunTrigger.Routine, AgentLogic.trigger("routineTest"))
    }

    @Test
    fun toolsUnlockWithEveryPermissionOrAWildcard() {
        val leads = ToolItem("t1", "List leads", null, listOf("leads:read"))
        val both = ToolItem("t2", "Update lead", null, listOf("leads:read", "leads:update"))
        val catalog = listOf(leads, both)
        assertEquals(listOf(leads), AgentLogic.unlockedTools(catalog, listOf("leads:read")))
        assertEquals(catalog, AgentLogic.unlockedTools(catalog, listOf("leads:*")))
        assertEquals(catalog, AgentLogic.unlockedTools(catalog, listOf("*")))
        assertEquals(emptyList<ToolItem>(), AgentLogic.unlockedTools(catalog, emptyList()))
    }

    @Test
    fun searchLooksAtNameAndDescription() {
        val a = agent(name = "Lead helper")
        val b = agent(name = "Support", description = "Answers LEADS questions")
        assertEquals(listOf(a, b), AgentLogic.search(listOf(a, b), "lead"))
        assertEquals(listOf(a, b), AgentLogic.search(listOf(a, b), "  "))
        assertEquals(listOf(b), AgentLogic.search(listOf(a, b), "answers"))
    }

    @Test
    fun runsOfSeveralAgentsAreMergedNewestFirst() {
        fun run(id: String, at: String) = RunItem(id, "a", "A", "completed", null, null, null, at)
        val merged = AgentLogic.newestRuns(
            listOf(listOf(run("1", "2026-12-01T10:00:00Z"), run("2", "2026-12-03T10:00:00Z")), listOf(run("3", "2026-12-02T10:00:00Z"))),
            limit = 2,
        )
        assertEquals(listOf("2", "3"), merged.map { it.id })
    }

    @Test
    fun outOfCreditsOnlyWhenTheWalletSaysSo() {
        fun credits(balance: Int, exhausted: Boolean = false) = Credits(balance, 1000, 0.0, false, exhausted, null)
        assertFalse(AgentLogic.outOfCredits(null))
        assertFalse(AgentLogic.outOfCredits(credits(10)))
        assertTrue(AgentLogic.outOfCredits(credits(0)))
        assertTrue(AgentLogic.outOfCredits(credits(10, exhausted = true)))
    }

    @Test
    fun anUnnamedChatHasNoNameOfItsOwn() {
        assertNull(AgentLogic.chatName("New Conversation"))
        assertNull(AgentLogic.chatName(" "))
        assertNull(AgentLogic.chatName(null))
        assertEquals("Which leads came in today?", AgentLogic.chatName("Which leads came in today?"))
    }

    @Test
    fun aReplyFollowsTheUsersMessage() {
        fun msg(id: String, role: String) = ChatMessage(id, role, "", "", emptyList())
        val list = listOf(msg("u1", "user"), msg("a1", "assistant"), msg("u2", "user"))
        assertTrue(AgentLogic.hasReplyAfter(list, "u1"))
        assertFalse(AgentLogic.hasReplyAfter(list, "u2"))
        assertFalse(AgentLogic.hasReplyAfter(list, "missing"))
        assertEquals(3, AgentLogic.appendIfMissing(list, msg("u2", "user")).size)
        assertEquals(4, AgentLogic.appendIfMissing(list, msg("a2", "assistant")).size)
    }

    @Test
    fun askUserStepsBecomeQuestions() {
        val steps = Json.parseToJsonElement(
            """
            [
              {"toolName":"ask_user","state":"result","args":{"question":"How often?","options":[{"label":"Daily"},{"label":"Weekly","description":"Mondays"}]}},
              {"toolName":"ask_user","state":"call","args":{"question":"Not yet run","options":[{"label":"a"},{"label":"b"}]}},
              {"toolName":"list_leads","state":"result","args":{}},
              {"toolName":"ask_user","state":"result","args":{"question":"Only one?","options":[{"label":"a"}]}}
            ]
            """,
        )
        val questions = AgentLogic.questions("assistant", steps)
        assertEquals(1, questions.size)
        assertEquals("How often?", questions[0].question)
        assertEquals(listOf("Daily", "Weekly"), questions[0].options.map { it.label })
        assertEquals("Mondays", questions[0].options[1].description)
        assertEquals(emptyList<AgentQuestion>(), AgentLogic.questions("user", steps))
        assertEquals(emptyList<AgentQuestion>(), AgentLogic.questions("assistant", null))
    }

    @Test
    fun questionsAreCheckedAsTheToolTakesThem() {
        fun parse(json: String) = AgentLogic.parseQuestion(Json.parseToJsonElement(json))
        assertNull(parse("""{"question":"Hi","options":[{"label":"a"},{"label":"b"}]}"""))
        assertNull(parse("""{"question":"Which?","options":[{"label":""},{"label":"b"}]}"""))
        assertNull(parse("""{"question":"Which?","options":[{"label":"a"},{"label":"b"},{"label":"c"},{"label":"d"},{"label":"e"}]}"""))
        assertNull(parse("""{"question":"Which?","options":[{"label":"a"},{"label":"b"}],"multiSelect":"yes"}"""))
        assertTrue(parse("""{"question":"Which?","options":[{"label":"a"},{"label":"b"}],"multiSelect":true}""")?.multiSelect == true)
    }

    @Test
    fun recordsLinkToTheirPageOnTheWeb() {
        assertEquals("/weldbooks/invoices/inv_1", AgentLogic.recordPagePath("invoice", "inv_1"))
        assertEquals("/weldflow/task/a%20b", AgentLogic.recordPagePath("task", "a b"))
        assertNull(AgentLogic.recordPagePath("lead", "lead_1"))
        assertEquals("https://app.weldsuite.eu/settings/billing", AgentLogic.topUpUrl("https://app.weldsuite.eu/"))
    }
}
