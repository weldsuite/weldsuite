package org.weldsuite.call

import android.media.AudioDeviceInfo
import io.livekit.android.events.DisconnectReason
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class CallSharedTest {
    @Test
    fun liveKitServerOnlyForLiveKitWithAUsableUrl() {
        assertEquals("wss://video.example.eu", LiveKitServer.parse("livekit", "wss://video.example.eu/"))
        assertEquals("https://video.example.eu", LiveKitServer.parse(" LiveKit ", " https://video.example.eu "))
        assertNull(LiveKitServer.parse("realtimekit", "wss://video.example.eu"))
        assertNull(LiveKitServer.parse(null, "wss://video.example.eu"))
        assertNull(LiveKitServer.parse("livekit", null))
        assertNull(LiveKitServer.parse("livekit", "ftp://video.example.eu"))
        assertNull(LiveKitServer.parse("livekit", "wss://"))
    }

    @Test
    fun routesAreListedOnceInOrder() {
        val types = listOf(
            AudioDeviceInfo.TYPE_BUILTIN_SPEAKER,
            AudioDeviceInfo.TYPE_BLUETOOTH_SCO,
            AudioDeviceInfo.TYPE_BUILTIN_EARPIECE,
            AudioDeviceInfo.TYPE_BLE_HEADSET,
            AudioDeviceInfo.TYPE_BUILTIN_MIC,
        )
        assertEquals(listOf(AudioRoute.EARPIECE, AudioRoute.SPEAKER, AudioRoute.BLUETOOTH), AudioRoutes.available(types))
    }

    @Test
    fun aHeadsetWinsUnlessThePersonChoseAnotherRoute() {
        val all = listOf(AudioRoute.EARPIECE, AudioRoute.SPEAKER, AudioRoute.WIRED, AudioRoute.BLUETOOTH)
        assertEquals(AudioRoute.BLUETOOTH, AudioRoutes.pick(all, chosen = null, speakerOn = true))
        assertEquals(AudioRoute.WIRED, AudioRoutes.pick(all - AudioRoute.BLUETOOTH, chosen = null, speakerOn = true))
        assertEquals(AudioRoute.SPEAKER, AudioRoutes.pick(all, chosen = AudioRoute.SPEAKER, speakerOn = false))
        // A chosen headset that went away falls back to the default.
        assertEquals(AudioRoute.SPEAKER, AudioRoutes.pick(listOf(AudioRoute.EARPIECE, AudioRoute.SPEAKER), AudioRoute.BLUETOOTH, speakerOn = true))
    }

    @Test
    fun withoutAHeadsetTheSpeakerOrTheEarpiece() {
        val phone = listOf(AudioRoute.EARPIECE, AudioRoute.SPEAKER)
        assertEquals(AudioRoute.SPEAKER, AudioRoutes.pick(phone, chosen = null, speakerOn = true))
        assertEquals(AudioRoute.EARPIECE, AudioRoutes.pick(phone, chosen = null, speakerOn = false))
        // A tablet has no earpiece.
        assertEquals(AudioRoute.SPEAKER, AudioRoutes.pick(listOf(AudioRoute.SPEAKER), chosen = null, speakerOn = false))
        assertNull(AudioRoutes.pick(emptyList(), chosen = null, speakerOn = false))
    }

    @Test
    fun aLostConnectionIsNotTheEndOfTheCall() {
        // LiveKit gave up reconnecting, or its server restarted.
        assertTrue(CallRecovery.isLost(DisconnectReason.UNKNOWN_REASON))
        assertTrue(CallRecovery.isLost(DisconnectReason.SIGNAL_CLOSE))
        assertTrue(CallRecovery.isLost(DisconnectReason.SERVER_SHUTDOWN))
        // Hung up, removed by the host or another device, ended for everyone.
        assertFalse(CallRecovery.isLost(DisconnectReason.CLIENT_INITIATED))
        assertFalse(CallRecovery.isLost(DisconnectReason.DUPLICATE_IDENTITY))
        assertFalse(CallRecovery.isLost(DisconnectReason.PARTICIPANT_REMOVED))
        assertFalse(CallRecovery.isLost(DisconnectReason.ROOM_DELETED))
        assertFalse(CallRecovery.isLost(DisconnectReason.ROOM_CLOSED))
    }

    @Test
    fun onlyARefusalStopsTheRejoin() {
        assertTrue(CallRecovery.isFinal(400))
        assertTrue(CallRecovery.isFinal(403))
        assertTrue(CallRecovery.isFinal(404))
        assertFalse(CallRecovery.isFinal(null))
        assertFalse(CallRecovery.isFinal(429))
        assertFalse(CallRecovery.isFinal(503))
    }
}
