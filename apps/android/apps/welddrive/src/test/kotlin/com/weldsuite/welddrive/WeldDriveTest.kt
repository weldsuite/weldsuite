package com.weldsuite.welddrive

import org.junit.Assert.assertEquals
import org.junit.Test

class WeldDriveTest {
    @Test
    fun theAppIdIsTheOneInTheStore() {
        assertEquals("com.weldsuite.welddrive", BuildConfig.APPLICATION_ID.removeSuffix(".dev"))
    }
}
