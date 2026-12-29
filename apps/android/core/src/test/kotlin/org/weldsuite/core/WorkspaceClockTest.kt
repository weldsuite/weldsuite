package org.weldsuite.core

import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import java.time.LocalDate
import java.time.ZoneId

class WorkspaceClockTest {
    @After
    fun reset() = WorkspaceClock.use(null)

    @Test
    fun `a date is the workspace's day, whatever the phone's zone`() {
        // 22 December picked in Amsterdam.
        val stored = "2026-12-21T23:00:00.000Z"
        WorkspaceClock.use("Europe/Amsterdam")
        assertEquals(LocalDate.of(2026, 12, 22), WorkspaceClock.day(stored))
        WorkspaceClock.use("America/New_York")
        assertEquals(LocalDate.of(2026, 12, 21), WorkspaceClock.day(stored))
    }

    @Test
    fun `a day without a time is that day in every zone`() {
        for (zone in listOf("America/Los_Angeles", "Europe/Amsterdam", "Pacific/Auckland")) {
            WorkspaceClock.use(zone)
            assertEquals(LocalDate.of(2026, 12, 22), WorkspaceClock.day("2026-12-22"))
            assertEquals(LocalDate.of(2026, 12, 22), WorkspaceClock.day("2026-12-22T00:00:00.000Z"))
        }
        // The web stores a time that falls on midnight UTC a millisecond later.
        WorkspaceClock.use("America/Los_Angeles")
        assertEquals(LocalDate.of(2026, 12, 21), WorkspaceClock.day("2026-12-22T00:00:00.001Z"))
    }

    @Test
    fun `no zone, or one the phone doesn't know, is the phone's own`() {
        for (name in listOf(null, "", "Mars/Olympus")) {
            WorkspaceClock.use("Pacific/Auckland")
            WorkspaceClock.use(name)
            assertEquals(ZoneId.systemDefault(), WorkspaceClock.zone)
        }
    }

    @Test
    fun `anything else is no day`() {
        assertNull(WorkspaceClock.day(null))
        assertNull(WorkspaceClock.day(" "))
        assertNull(WorkspaceClock.day("soon"))
    }
}
