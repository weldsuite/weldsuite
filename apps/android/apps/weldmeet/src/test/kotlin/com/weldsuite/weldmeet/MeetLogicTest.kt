package com.weldsuite.weldmeet

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneOffset
import java.util.Locale

class MeetLogicTest {
    private val zone = ZoneOffset.UTC
    private val now = Instant.parse("2026-12-03T10:10:00Z")

    private fun meeting(
        id: String,
        status: MeetingStatus = MeetingStatus.SCHEDULED,
        start: Instant? = null,
        createdAt: Instant? = Instant.parse("2026-12-01T09:00:00Z"),
    ) = Meeting(
        id = id,
        title = "Weekly",
        description = null,
        organizerId = "usr_1",
        organizerName = "Ann",
        organizerAvatar = null,
        attendees = emptyList(),
        audioOnly = false,
        status = status,
        waitingRoom = false,
        joinCode = "wm-abc-def",
        activeSessionId = null,
        start = start,
        end = null,
        createdAt = createdAt,
        lastSession = null,
    )

    private fun message(id: String, at: String?) = ChatMessage(id, "usr_1", "Ann", null, "hi", at?.let(Instant::parse))

    @Test
    fun parsesCodesAndLinks() {
        assertEquals(JoinTarget("wm-abc-def-ghi", null), MeetLogic.parseJoinInput("  wm-abc-def-ghi "))
        assertEquals(
            JoinTarget("wm-abc", "ws_1"),
            MeetLogic.parseJoinInput("https://weldsuite.eu/w/ws_1/weldmeet/join/wm-abc"),
        )
        assertEquals(JoinTarget("wm-abc", null), MeetLogic.parseJoinInput("weldsuite.eu/weldmeet/join/wm-abc"))
        assertEquals(JoinTarget("wm-abc", "acme"), MeetLogic.parseJoinInput("https://meet.example.com/acme/wm-abc"))
        assertEquals(JoinTarget("wm-abc", null), MeetLogic.parseJoinInput("weldmeet://join/wm-abc"))
    }

    @Test
    fun rejectsWhatIsNoCode() {
        assertNull(MeetLogic.parseJoinInput(null))
        assertNull(MeetLogic.parseJoinInput("   "))
        assertNull(MeetLogic.parseJoinInput("a b"))
        assertNull(MeetLogic.parseJoinInput("x"))
        assertNull(MeetLogic.parseJoinInput("weldmeet://meeting/mtg_1"))
    }

    @Test
    fun buildsTheShareLink() {
        assertEquals("https://weldsuite.eu/w/ws_1/weldmeet/join/wm-abc", MeetLogic.shareLink("https://weldsuite.eu/", "ws_1", "wm-abc"))
    }

    @Test
    fun followsLinks() {
        assertEquals(MeetRoute.Upcoming, MeetLogic.routeForLink("weldmeet://"))
        assertEquals(MeetRoute.Upcoming, MeetLogic.routeForLink("weldmeet://(tabs)"))
        assertEquals(MeetRoute.History, MeetLogic.routeForLink("weldmeet://recordings"))
        assertEquals(MeetRoute.Settings, MeetLogic.routeForLink("weldmeet://settings"))
        assertEquals(MeetRoute.Join(null), MeetLogic.routeForLink("weldmeet://join"))
        assertEquals(MeetRoute.Join("wm-abc"), MeetLogic.routeForLink("weldmeet://join/wm-abc"))
        assertEquals(MeetRoute.New, MeetLogic.routeForLink("weldmeet://meeting/new"))
        assertEquals(MeetRoute.Meeting("mtg_1"), MeetLogic.routeForLink("weldmeet://meeting/mtg_1?x=1"))
        assertEquals(MeetRoute.Room("mtg_1"), MeetLogic.routeForLink("weldmeet://meeting/mtg_1/room"))
        assertNull(MeetLogic.routeForLink("weldmeet://sso-callback?code=1"))
        assertNull(MeetLogic.routeForLink("https://weldsuite.eu"))
        assertNull(MeetLogic.routeForLink(null))
    }

    @Test
    fun opensThePushedMeeting() {
        assertEquals(MeetRoute.Meeting("mtg_1"), MeetLogic.routeForPush(mapOf("meetingId" to "mtg_1")))
        assertEquals(MeetRoute.Meeting("mtg_2"), MeetLogic.routeForPush(mapOf("entityId" to "mtg_2")))
        assertEquals(MeetRoute.Upcoming, MeetLogic.routeForPush(mapOf("entityId" to "tsk_1")))
        assertEquals(MeetRoute.Upcoming, MeetLogic.routeForPush(emptyMap()))
    }

    @Test
    fun groupsUpcomingMeetings() {
        val live = meeting("live", MeetingStatus.LIVE, Instant.parse("2026-12-03T09:00:00Z"))
        val today = meeting("today", start = Instant.parse("2026-12-03T15:00:00Z"))
        val earlier = meeting("earlier", start = Instant.parse("2026-12-03T11:00:00Z"))
        val tomorrow = meeting("tomorrow", start = Instant.parse("2026-12-04T08:00:00Z"))
        val later = meeting("later", start = Instant.parse("2026-12-10T08:00:00Z"))
        val undated = meeting("undated")
        val groups = MeetLogic.groupUpcoming(listOf(later, undated, today, tomorrow, live, earlier), now, zone)
        assertEquals(
            listOf(UpcomingGroup.LIVE, UpcomingGroup.TODAY, UpcomingGroup.TOMORROW, UpcomingGroup.LATER, UpcomingGroup.NO_DATE),
            groups.map { it.first },
        )
        assertEquals(listOf("earlier", "today"), groups[1].second.map { it.id })
        assertTrue(MeetLogic.groupUpcoming(emptyList(), now, zone).isEmpty())
    }

    @Test
    fun saysHowLong() {
        assertNull(MeetLogic.durationParts(null))
        assertNull(MeetLogic.durationParts(0))
        assertEquals(0 to 1, MeetLogic.durationParts(10))
        assertEquals(0 to 45, MeetLogic.durationParts(45 * 60))
        assertEquals(1 to 5, MeetLogic.durationParts(65 * 60 + 10))
    }

    @Test
    fun runsTheClock() {
        assertEquals("0:00", MeetLogic.clock(-3))
        assertEquals("4:05", MeetLogic.clock(245))
        assertEquals("1:02:03", MeetLogic.clock(3723))
    }

    @Test
    fun laysOutTheGrid() {
        assertEquals(1, MeetLogic.gridColumns(1))
        assertEquals(1, MeetLogic.gridColumns(2))
        assertEquals(2, MeetLogic.gridColumns(3))
        assertEquals(2, MeetLogic.gridColumns(6))
    }

    @Test
    fun givesRecentSpeakersAPlace() {
        val keys = listOf("a", "b", "c", "d")
        assertEquals(keys, MeetLogic.stageOrder(keys, listOf("d"), limit = 4))
        assertEquals(listOf("d", "a", "b"), MeetLogic.stageOrder(keys, listOf("d", "gone"), limit = 3))
        assertEquals(listOf("c", "a"), MeetLogic.rememberSpeakers(listOf("a", "c"), listOf("c")))
        assertEquals(listOf("x", "a"), MeetLogic.rememberSpeakers(listOf("a", "b"), listOf("x"), keep = 2))
    }

    @Test
    fun mergesChatMessages() {
        val first = message("m1", "2026-12-03T10:00:00Z")
        val second = message("m2", "2026-12-03T10:01:00Z")
        val edited = first.copy(content = "hello")
        val merged = MeetLogic.mergeMessages(listOf(second, first), listOf(edited))
        assertEquals(listOf("m1", "m2"), merged.map { it.id })
        assertEquals("hello", merged.first().content)
    }

    @Test
    fun checksEmailAddresses() {
        assertTrue(MeetLogic.isEmail(" ann@example.com "))
        assertFalse(MeetLogic.isEmail("ann@example"))
        assertFalse(MeetLogic.isEmail("ann example.com"))
    }

    @Test
    fun startsANewMeetingOnTheNextHalfHour() {
        assertEquals("2026-12-03T10:30Z", MeetLogic.defaultStart(now, zone).toString())
        assertEquals("2026-12-03T11:00Z", MeetLogic.defaultStart(Instant.parse("2026-12-03T10:30:00Z"), zone).toString())
        assertEquals("2026-12-03T11:00Z", MeetLogic.defaultStart(Instant.parse("2026-12-03T10:45:30Z"), zone).toString())
    }

    @Test
    fun readsStatuses() {
        assertEquals(MeetingStatus.LIVE, MeetingStatus.of("in_progress"))
        assertEquals(MeetingStatus.OTHER, MeetingStatus.of("archived"))
        assertEquals(RecordingStatus.PROCESSING, RecordingStatus.of("uploading"))
        assertTrue(meeting("a", MeetingStatus.LIVE).canJoin)
        assertFalse(meeting("b", MeetingStatus.COMPLETED).canJoin)
    }

    @Test
    fun `waiting for the host rides out a lost network and server errors only`() {
        assertTrue(MeetLogic.isPassing(null))
        assertTrue(MeetLogic.isPassing(502))
        assertFalse(MeetLogic.isPassing(400))
        assertFalse(MeetLogic.isPassing(403))
        assertFalse(MeetLogic.isPassing(404))
    }

    @Test
    fun `an address is one line, without its empty parts`() {
        val dutch = PostalAddress(street = "Keizersgracht", houseNumber = "1", postalCode = "1015 AA", city = "Amsterdam", country = "NL")
        assertEquals("Keizersgracht 1, 1015 AA Amsterdam, NL", MeetLogic.formatAddress(dutch))
        assertEquals("1 Main St, Springfield, IL", MeetLogic.formatAddress(PostalAddress(line1 = "1 Main St", line2 = " ", city = "Springfield", state = "IL")))
        assertNull(MeetLogic.formatAddress(PostalAddress(city = "")))
        assertNull(MeetLogic.formatAddress(null))
    }

    @Test
    fun `a language shows by name, an unknown one by its code`() {
        assertEquals("Dutch", MeetLogic.languageName("nl", Locale.ENGLISH))
        assertEquals("Nederlands", MeetLogic.languageName("nl", Locale.forLanguageTag("nl")))
        assertEquals("Klingon?", MeetLogic.languageName("Klingon?", Locale.ENGLISH))
        assertNull(MeetLogic.languageName(" "))
    }

    @Test
    fun `older task statuses map to today's`() {
        assertEquals("in_progress", MeetLogic.taskStatus("in-progress"))
        assertEquals("done", MeetLogic.taskStatus("completed"))
        assertEquals("testing", MeetLogic.taskStatus("testing"))
        assertEquals("todo", MeetLogic.taskStatus("something"))
    }

    @Test
    fun `a task is late only after its day, while it's open`() {
        val today = LocalDate.parse("2026-12-03")
        val task = PersonTask("t", "Call", "todo", null, LocalDate.parse("2026-12-02"), null)
        assertTrue(task.isOverdue(today))
        assertFalse(task.copy(due = today).isOverdue(today))
        assertFalse(task.copy(status = "done").isOverdue(today))
        assertFalse(task.copy(due = null).isOverdue(today))
    }

    @Test
    fun `a closed deal doesn't say its status twice`() {
        val deal = PersonDeal("d", "Rollout", "Acme", null, null, "Won", "won")
        assertEquals("Acme", MeetLogic.dealLine(deal, "Gewonnen"))
        assertEquals("Proposal · Acme", MeetLogic.dealLine(deal.copy(stage = "Proposal"), "Won"))
        assertNull(MeetLogic.dealLine(deal.copy(company = null), "Won"))
    }

    @Test
    fun `the session goes only with files on this server`() {
        val origin = "https://app.weldsuite.eu"
        assertTrue(MeetLogic.isOnServer("https://app.weldsuite.eu/api/storage/a.pdf", origin))
        assertFalse(MeetLogic.isOnServer("http://app.weldsuite.eu/api/storage/a.pdf", origin))
        assertFalse(MeetLogic.isOnServer("https://app.weldsuite.eu.example.com/a.pdf", origin))
        assertFalse(MeetLogic.isOnServer("https://app.weldsuite.eu@example.com/a.pdf", origin))
        assertFalse(MeetLogic.isOnServer("not a url", origin))
    }

    @Test
    fun `a downloaded file's name stays in its folder`() {
        assertEquals("_.._offer.pdf", MeetLogic.safeFileName("../../offer.pdf"))
        assertEquals("file", MeetLogic.safeFileName(".."))
        assertEquals("https://linkedin.com/in/ann", MeetLogic.webAddress(" linkedin.com/in/ann"))
    }
}
