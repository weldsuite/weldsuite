package com.weldsuite.weldflow

import org.junit.Assert.assertEquals
import org.junit.Test

class WeldFlowTest {
    @Test
    fun theAppIdMatchesTheExpoApp() {
        assertEquals("com.weldsuite.weldflow", BuildConfig.APPLICATION_ID.removeSuffix(".dev"))
    }
}
