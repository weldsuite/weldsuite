package org.weldsuite.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.weldsuite.api.core.models.AccountDeletionStatus as ApiDeletionStatus
import org.weldsuite.core.api.ApiException
import org.weldsuite.core.push.PushPayload
import org.weldsuite.core.push.PushTag
import org.weldsuite.core.realtime.realtimeBase
import org.weldsuite.core.realtime.realtimeTopicMatches
import java.math.BigDecimal
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneOffset

/** The realtime, push, account deletion and formatting helpers the apps share. */
class SharedLogicTest {
    @Test
    fun realtimeBaseDropsTheWsSuffixAndFallsBackToTheServer() {
        assertEquals("wss://app.test.weldsuite.eu", realtimeBase("wss://app.test.weldsuite.eu/ws", "https://app.weldsuite.eu"))
        assertEquals("wss://rt.example.com", realtimeBase("wss://rt.example.com/", "https://app.weldsuite.eu"))
        assertEquals("wss://app.weldsuite.eu", realtimeBase(null, "https://app.weldsuite.eu"))
        assertEquals("wss://app.weldsuite.eu", realtimeBase("  ", "https://app.weldsuite.eu"))
    }

    @Test
    fun theDeletionStatusReadsTheServersAnswer() {
        val json = """
            {"canDelete":false,"blockers":[{"workspaceId":"ws_shared","name":"Acme","reason":"sole_admin_with_members",
            "otherMemberCount":2}],"workspacesToDelete":[{"workspaceId":"ws_solo","name":"Side project"}],"somethingNew":1}
        """.trimIndent()
        val status = AccountDeletionStatus.from(WeldJson.decodeFromString(ApiDeletionStatus.serializer(), json))
        assertFalse(status.canDelete)
        assertEquals(listOf(AccountDeletionStatus.Blocker("ws_shared", "Acme", 2)), status.blockers)
        assertEquals(listOf(AccountDeletionStatus.Workspace("ws_solo", "Side project")), status.workspacesToDelete)
    }

    @Test
    fun deletingTheAccountNeedsNoBlockersAndDeleteTyped() {
        val free = AccountDeletionStatus(canDelete = true, blockers = emptyList(), workspacesToDelete = emptyList())
        val blocked = AccountDeletionStatus(
            canDelete = false,
            blockers = listOf(AccountDeletionStatus.Blocker("ws_shared", "Acme", 1)),
            workspacesToDelete = emptyList(),
        )
        assertTrue(canConfirmAccountDeletion(free, "DELETE"))
        assertTrue(canConfirmAccountDeletion(free, " DELETE "))
        assertFalse(canConfirmAccountDeletion(free, "delete"))
        assertFalse(canConfirmAccountDeletion(free, "DELET"))
        assertFalse(canConfirmAccountDeletion(blocked, "DELETE"))
        assertFalse(canConfirmAccountDeletion(null, "DELETE"))
    }

    @Test
    fun aServerWithoutAccountDeletionAnswers404() {
        assertEquals(AccountDeletionCheck.Unavailable, accountDeletionCheck(ApiException(404, "NOT_FOUND", null)))
        val failed = ApiException(500, null, null)
        assertEquals(AccountDeletionCheck.Failed(failed), accountDeletionCheck(failed))
        val offline = ApiException(null, null, "offline")
        assertEquals(AccountDeletionCheck.Failed(offline), accountDeletionCheck(offline))
    }

    @Test
    fun aTopicMatchesItselfAndItsChildren() {
        assertTrue(realtimeTopicMatches("ticket", "ticket"))
        assertTrue(realtimeTopicMatches("ticket.tkt_1", "ticket"))
        assertFalse(realtimeTopicMatches("tickets", "ticket"))
        assertFalse(realtimeTopicMatches("ticket", "ticket.tkt_1"))
    }

    @Test
    fun aPushPayloadReadsEmptyValuesAsAbsent() {
        val payload = PushPayload(mapOf("notificationType" to "chat_dm", "entityId" to "", "chatChannelId" to "ch_1"))
        assertEquals("chat_dm", payload.notificationType)
        assertNull(payload.entityId)
        assertEquals("ch_1", payload["chatChannelId"])
    }

    @Test
    fun aNotificationIsFoundAgainByItsTag() {
        val chat = PushPayload(mapOf("notificationId" to "notif_1", "entityId" to "chm_1", "chatChannelId" to "ch_1", "notificationType" to "chat_mention"))
        // As the server writes it (`android_tag`).
        assertEquals("notif_1|chm_1|ch_1|chat_mention", PushTag.of(chat).toString())
        assertEquals(PushTag.of(chat), PushTag.parse("notif_1|chm_1|ch_1|chat_mention"))
        assertEquals("notif_2|msg_1||", PushTag.of(PushPayload(mapOf("notificationId" to "notif_2", "emailId" to "msg_1"))).toString())
        assertNull(PushTag.of(PushPayload(mapOf("entityId" to "chm_1"))))
        // FCM's own tags, and another notification of the app.
        assertNull(PushTag.parse("FCM-Notification:1234"))
        assertNull(PushTag.parse(null))
    }

    @Test
    fun aReadPushNamesWhatGoes() {
        val push = PushPayload(mapOf("notificationType" to "notifications_read", "notificationIds" to "notif_1,notif_2"))
        assertEquals(setOf("notif_1", "notif_2"), push.readNotificationIds)
        assertNull(PushPayload(mapOf("notificationType" to "chat_dm", "notificationIds" to "notif_1")).readNotificationIds)
    }

    @Test
    fun timestampsAndDaysParse() {
        val expected = Instant.parse("2026-11-27T09:30:00Z")
        assertEquals(expected, WeldDate.parse("2026-11-27T09:30:00.000Z"))
        assertEquals(expected, WeldDate.parse("2026-11-27T09:30:00+00:00"))
        assertEquals(expected, WeldDate.parse("2026-11-27 09:30:00"))
        assertEquals(Instant.parse("2026-11-27T00:00:00Z"), WeldDate.parse("2026-11-27", ZoneOffset.UTC))
        assertNull(WeldDate.parse(""))
        assertNull(WeldDate.parse("not a date"))
        assertEquals(LocalDate.of(2026, 11, 27), WeldDate.day("2026-11-27T23:59:00Z"))
        assertEquals("2026-11-27", WeldDate.dayString(LocalDate.of(2026, 11, 27)))
    }

    @Test
    fun moneyParsesDecimalStringsAndWritesTwoDecimals() {
        assertEquals(BigDecimal("1250.50"), Money.parse("1250.50"))
        assertNull(Money.parse("abc"))
        assertNull(Money.parse(null))
        assertEquals("12.35", Money.apiString(BigDecimal("12.345")))
        assertEquals("10.00", Money.apiString(BigDecimal.TEN))
    }

    @Test
    fun errorMessagesFollowTheFailure() {
        assertEquals(R.string.core_errors_offline, apiErrorMessage(ApiException(null, null, null)))
        assertEquals(R.string.core_errors_forbidden, apiErrorMessage(ApiException(403, null, null)))
        assertEquals(R.string.core_errors_not_found, apiErrorMessage(ApiException(404, null, null)))
        assertEquals(R.string.core_errors_generic, apiErrorMessage(ApiException(500, null, null)))
        assertEquals(R.string.core_errors_generic, apiErrorMessage(IllegalStateException()))
    }

    @Test
    fun aLoadStateIsAFirstLoadUntilDataOrAnErrorArrives() {
        assertTrue(LoadState<List<Int>>().isFirstLoad)
        assertFalse(LoadState(data = listOf(1)).isFirstLoad)
        assertFalse(LoadState<List<Int>>(error = ApiException(null, null, null)).isFirstLoad)
    }
}
