package com.weldsuite.weldchat.ui

import com.weldsuite.weldchat.ActivityNotification
import org.junit.Assert.assertEquals
import org.junit.Test

class ActivityFilterTest {
    private fun row(id: String, type: String, read: Boolean, at: String) =
        ActivityNotification(id = id, title = id, category = "weldchat", notificationType = type, isRead = read, createdAt = at)

    private val rows = listOf(
        row("old-mention", "chat_mention", read = true, at = "2026-11-25T10:00:00Z"),
        row("new-reply", "chat_thread_reply", read = false, at = "2026-11-27T10:00:00Z"),
        row("mid-mention", "chat_mention", read = false, at = "2026-11-26T10:00:00Z"),
    )

    @Test
    fun theFilterPicksTheRowsNewestFirst() {
        assertEquals(listOf("new-reply", "mid-mention", "old-mention"), ActivityFilter.shown(rows, ActivityFilter.ALL).map { it.id })
        assertEquals(listOf("new-reply", "mid-mention"), ActivityFilter.shown(rows, ActivityFilter.UNREAD).map { it.id })
        assertEquals(listOf("mid-mention", "old-mention"), ActivityFilter.shown(rows, ActivityFilter.MENTIONS).map { it.id })
        assertEquals(listOf("new-reply"), ActivityFilter.shown(rows, ActivityFilter.REPLIES).map { it.id })
    }
}
