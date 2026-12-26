package org.weldsuite.core

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import java.time.Instant
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.LocalTime
import java.time.OffsetDateTime
import java.time.ZoneId
import java.time.ZoneOffset

/**
 * The active workspace's time zone. A task's due date is a day, but the API
 * stores it as a moment: everyone in the workspace sees the same day because
 * they all take it in this zone, as the web does
 * (`apps/web/platform/lib/task-dates.ts`) and the server for "overdue" and
 * "today". The phone's own zone while it isn't known, or when the workspace
 * has none.
 *
 * Compose state: a screen that reads it shows the new days when it changes.
 * [AppEnvironment] sets it for an app that `usesWorkspaceClock`.
 */
object WorkspaceClock {
    private var workspaceZone by mutableStateOf<ZoneId?>(null)

    val zone: ZoneId get() = workspaceZone ?: ZoneId.systemDefault()

    /** Today in the workspace. */
    fun today(): LocalDate = LocalDate.now(zone)

    /** Takes an IANA name; null, or one the phone doesn't know, is the phone's own zone. */
    fun use(name: String?) {
        workspaceZone = name?.takeIf { it.isNotBlank() }?.let { runCatching { ZoneId.of(it) }.getOrNull() }
    }

    /**
     * The day a task's, project's or milestone's date falls on: a bare
     * `yyyy-MM-dd` as it is, a timestamp at UTC midnight (a day sent without
     * a time) as that day, any other timestamp in [zone]. Null for null,
     * empty or anything else.
     */
    fun day(text: String?, zone: ZoneId = this.zone): LocalDate? {
        val value = text?.trim()?.takeIf { it.isNotEmpty() } ?: return null
        val instant = instantOf(value) ?: return WeldDate.day(value)
        val utc = instant.atOffset(ZoneOffset.UTC)
        return if (utc.toLocalTime() == LocalTime.MIDNIGHT) utc.toLocalDate() else instant.atZone(zone).toLocalDate()
    }

    private fun instantOf(value: String): Instant? =
        runCatching { OffsetDateTime.parse(value).toInstant() }.getOrNull()
            ?: runCatching { LocalDateTime.parse(value.replace(' ', 'T')).toInstant(ZoneOffset.UTC) }.getOrNull()
}
