package com.weldsuite.weldchat.calls

import com.weldsuite.weldchat.R
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** The Calls tab's filter and the call overlay's screens (the iOS app's `CallsFilter`, `CallManager.showsBand`). */
class CallsFilterTest {
    private fun entry(id: String, direction: String, outcome: String) = CallHistoryEntry(
        id = id,
        channelId = "ch_$id",
        channelType = "dm",
        channelName = null,
        callType = CallType.VOICE,
        status = "ended",
        direction = direction,
        outcome = outcome,
        counterpart = null,
        otherMembers = emptyList(),
        duration = null,
        createdAt = null,
    )

    private val missed = entry("1", "incoming", "missed")
    private val answered = entry("2", "incoming", "answered")
    private val declined = entry("3", "incoming", "declined")
    private val noAnswer = entry("4", "outgoing", "missed")
    private val outgoing = entry("5", "outgoing", "answered")
    private val history = listOf(missed, answered, declined, noAnswer, outgoing)

    private fun shown(filter: CallsFilter) = history.filter(filter::includes).map { it.id }

    @Test
    fun allShowsEveryCall() {
        assertEquals(listOf("1", "2", "3", "4", "5"), shown(CallsFilter.ALL))
    }

    @Test
    fun missedShowsOnlyCallsThatRangYouUnanswered() {
        // An outgoing call nobody answered is "No answer", not missed.
        assertEquals(listOf("1"), shown(CallsFilter.MISSED))
    }

    @Test
    fun incomingAndOutgoingSplitByDirection() {
        assertEquals(listOf("1", "2", "3"), shown(CallsFilter.INCOMING))
        assertEquals(listOf("4", "5"), shown(CallsFilter.OUTGOING))
    }

    @Test
    fun theFilterMenuListsAllMissedIncomingOutgoing() {
        assertEquals(
            listOf(R.string.weldchat_dms_filter_all, R.string.weldchat_calls_missed, R.string.weldchat_calls_incoming, R.string.weldchat_calls_outgoing),
            CallsFilter.entries.map { it.label },
        )
    }

    @Test
    fun theBandShowsOnlyForAMinimizedCallWithoutARing() {
        val session = CallSession(callId = "call_1", channelId = "ch_1", callType = CallType.VOICE, token = "t")
        val ring = IncomingCall(callId = "call_2", channelId = "ch_2", callType = CallType.VOICE, callerName = "Ann")

        val full = CallUiState(session = session)
        assertTrue(full.showsCallScreen)
        assertFalse(full.showsBand)

        val minimized = CallUiState(session = session, minimized = true)
        assertTrue(minimized.showsBand)
        assertFalse(minimized.showsCallScreen)

        val ringing = CallUiState(session = session, minimized = true, incoming = ring)
        assertFalse(ringing.showsBand)
        assertFalse(ringing.showsCallScreen)

        assertFalse(CallUiState().showsBand)
        assertFalse(CallUiState().showsCallScreen)
    }
}
