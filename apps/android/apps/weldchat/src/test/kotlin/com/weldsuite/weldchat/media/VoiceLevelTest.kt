package com.weldsuite.weldchat.media

import org.junit.Assert.assertEquals
import org.junit.Test

class VoiceLevelTest {
    @Test
    fun quietIsFlatAndLoudSpeechIsFullHeight() {
        assertEquals(0f, VoiceRecorder.levelOf(0), 0f)
        assertEquals("-50 dB and under", 0f, VoiceRecorder.levelOf(100), 0f)
        assertEquals("-5 dB and over", 1f, VoiceRecorder.levelOf(18_500), 0f)
        assertEquals(1f, VoiceRecorder.levelOf(32_767), 0f)
        // -27.5 dB, halfway.
        assertEquals(0.5f, VoiceRecorder.levelOf(1_381), 0.01f)
    }
}
