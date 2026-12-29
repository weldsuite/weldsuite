package org.weldsuite.ui

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.weldsuite.core.auth.WorkspaceRef

class PlatformPageLogicTest {
    private val origin = "https://app.weldsuite.eu"

    @Test
    fun aPageOpensInItsWorkspace() {
        assertEquals("$origin/w/acme/weldsheets/s1", PlatformPageLogic.url(origin, WorkspaceRef("ws_1", "Acme", "acme"), "/weldsheets/s1"))
        assertEquals("$origin/w/ws_1/welddocs/d1", PlatformPageLogic.url("$origin/", WorkspaceRef("ws_1", "Acme"), "/welddocs/d1"))
    }

    @Test
    fun goingBackToAnAppsHomeClosesTheScreen() {
        listOf("/w/acme/weldsheets", "/w/acme/weldboard/", "/w/acme", "/weldslides?tab=1", "/").forEach {
            assertTrue(it, PlatformPageLogic.isHome(origin + it))
        }
        listOf("/w/acme/weldsheets/s1", "/w/acme/documents/f1", "/w/acme/weldflow/project/p1/documents").forEach {
            assertFalse(it, PlatformPageLogic.isHome(origin + it))
        }
    }

    @Test
    fun onlyTheServersOwnPagesStayInTheApp() {
        assertTrue(PlatformPageLogic.isServer("$origin/w/acme/weldsheets/s1", origin))
        listOf("http://app.weldsuite.eu/", "https://auth.weldsuite.eu/", "https://app.weldsuite.eu.evil.example/", "https://app.weldsuite.eu:8443/", "mailto:a@b.nl").forEach {
            assertFalse(it, PlatformPageLogic.isServer(it, origin))
        }
    }
}
