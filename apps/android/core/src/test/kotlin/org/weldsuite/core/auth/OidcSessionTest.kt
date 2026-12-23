package org.weldsuite.core.auth

import android.content.ContextWrapper
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import net.openid.appauth.AuthorizationException
import okhttp3.OkHttpClient
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.weldsuite.core.server.OidcSettings
import org.weldsuite.core.storage.KeyValueStore
import org.weldsuite.core.storage.MemoryStore
import org.weldsuite.core.storage.retrying

/** Staying signed in: WeldID's refresh tokens work once, so each new one has to be kept. */
@OptIn(ExperimentalCoroutinesApi::class)
class OidcSessionTest {
    private val secure = MemoryStore().apply { set(SECURE_KEY, """{"sub":"usr_1","refresh":"rt-0"}""") }
    private val cache = MemoryStore().apply {
        set(
            PROFILE_KEY,
            """{"person":{"id":"usr_1","name":"Ann","email":null},"workspaces":[{"id":"ws_1","name":"Acme"}],""" +
                """"activeWorkspaceId":"ws_1","directoryAt":1}""",
        )
    }
    private var clock = 1_000_000_000L

    /** WeldID: a new token for the current one, and the end of the session for any other. */
    private inner class WeldId {
        var current = "rt-0"
        var answers: CompletableDeferred<Unit>? = null
        var failure: AuthorizationException? = null
        private var renewals = 0

        suspend fun exchange(refreshToken: String): RefreshedTokens {
            failure?.let { throw it }
            if (refreshToken != current) throw AuthorizationException.TokenRequestErrors.INVALID_GRANT
            renewals += 1
            current = "rt-$renewals"
            val tokens = RefreshedTokens("at-$renewals", current, id = null, accessExpiresAt = clock + 600_000)
            answers?.await()
            return tokens
        }
    }

    private fun TestScope.session(weldId: WeldId, secure: KeyValueStore = this@OidcSessionTest.secure) = OidcSession(
        context = ContextWrapper(null),
        settings = OidcSettings("https://auth.weldsuite.eu", "weldsuite-mobile", listOf("openid")),
        redirectUri = "weldchat://sso-callback",
        storageId = STORAGE_ID,
        secure = secure,
        cache = cache,
        http = OkHttpClient(),
        loadWorkspaces = { listOf(WorkspaceRef("ws_1", "Acme")) },
        scope = backgroundScope,
        now = { clock },
        exchange = weldId::exchange,
    )

    @Test
    fun `a renewal finishes and is saved when its caller goes away`() = runTest {
        val weldId = WeldId()
        val session = session(weldId)
        session.init()
        runCurrent()
        clock += HOUR

        // The app comes to the front, its socket asks for a token, and the app
        // goes to the background before WeldID has answered.
        val answers = CompletableDeferred<Unit>().also { weldId.answers = it }
        val socket = launch { session.getToken() }
        runCurrent()
        socket.cancel()
        answers.complete(Unit)
        runCurrent()

        assertTrue(secure.get(SECURE_KEY).orEmpty().contains(weldId.current))
        clock += HOUR
        assertEquals("at-3", session.getToken())
        assertNotNull(session.snapshot.value.person)
    }

    @Test
    fun `a renewal that fails keeps the session, a refused one ends it`() = runTest {
        val weldId = WeldId()
        val session = session(weldId)
        session.init()
        runCurrent()
        clock += HOUR

        weldId.failure = AuthorizationException.GeneralErrors.NETWORK_ERROR
        assertNull(session.getToken())
        assertNotNull(session.snapshot.value.person)

        weldId.failure = AuthorizationException.TokenRequestErrors.INVALID_GRANT
        assertNull(session.getToken())
        assertNull(session.snapshot.value.person)
        assertNull(secure.get(SECURE_KEY))
    }

    @Test
    fun `a session that can't be read is still there at the next start`() = runTest {
        val unreadable = object : KeyValueStore by secure {
            override fun get(key: String): String? = null
        }
        session(WeldId(), unreadable).run {
            init()
            assertNull(snapshot.value.person)
        }
        session(WeldId()).run {
            init()
            assertEquals("usr_1", snapshot.value.person?.id)
        }
    }

    @Test
    fun `the profile of someone else ends the session`() = runTest {
        secure.set(SECURE_KEY, """{"sub":"usr_2","refresh":"rt-0"}""")
        val session = session(WeldId())
        session.init()
        assertNull(session.snapshot.value.person)
        assertNull(secure.get(SECURE_KEY))
        assertNull(cache.get(PROFILE_KEY))
    }

    @Test
    fun `the Keystore is asked again before it counts as failed`() {
        var tries = 0
        assertEquals("ok", retrying(waitMs = 0) { if (++tries < 3) error("busy") else "ok" })
        assertEquals(3, tries)

        val failure = runCatching { retrying(waitMs = 0) { error("gone") } }.exceptionOrNull()
        assertEquals("gone", failure?.message)
    }

    private companion object {
        const val STORAGE_ID = "app.weldsuite.eu"
        const val SECURE_KEY = "weldsuite.oidc.$STORAGE_ID"
        const val PROFILE_KEY = "weldsuite:oidc-profile:$STORAGE_ID"
        const val HOUR = 3_600_000L
    }
}
