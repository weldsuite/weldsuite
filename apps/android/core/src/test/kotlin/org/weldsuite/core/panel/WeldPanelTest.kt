package org.weldsuite.core.panel

import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.weldsuite.core.SessionState
import org.weldsuite.core.auth.Person
import org.weldsuite.core.auth.WorkspaceRef
import org.weldsuite.core.storage.MemoryStore
import java.io.File
import java.io.IOException

@OptIn(ExperimentalCoroutinesApi::class)
class WeldPanelTest {
    private val contract: JsonObject = Json.parseToJsonElement(contractFile().readText()).jsonObject
    private val scenario = contract.getValue("scenario").jsonObject

    // ── The shared contract ─────────────────────────────────────────────

    @Test
    fun `the validators accept and refuse what the collector does`() {
        val cases = contract.getValue("cases").jsonObject
        check(cases, "eventNames", PanelWire::isCustomEventName)
        check(cases, "eventKeys", PanelWire::isEventKey)
        check(cases, "profileKeys", PanelWire::isProfileKey)
        check(cases, "userIds") { PanelWire.cleanUserId(it) == it }
        check(cases, "groupTypes", PanelWire::isGroupType)
    }

    @Test
    fun `the limits and names are the collector's`() {
        val limits = contract.getValue("limits").jsonObject
        assertEquals(limits.int("maxEventsPerBatch"), PanelWire.MAX_EVENTS_PER_BATCH)
        assertEquals(limits.int("maxBatchBytes"), PanelWire.MAX_BATCH_BYTES)
        assertEquals(limits.int("maxProperties"), PanelWire.MAX_PROPERTIES)
        assertEquals(limits.int("maxString"), PanelWire.MAX_STRING)
        assertEquals(limits.int("maxTitle"), PanelWire.MAX_TITLE)
        assertEquals(limits.int("maxId"), PanelWire.MAX_ID)
        assertEquals(limits.int("maxPeopleOpsPerBatch"), PanelWire.MAX_PEOPLE_OPS_PER_BATCH)
        assertEquals(limits.int("maxGroupOpsPerBatch"), PanelWire.MAX_GROUP_OPS_PER_BATCH)
        assertEquals(limits.int("maxGroupKey"), PanelWire.MAX_GROUP_KEY)
        assertEquals(limits.int("maxToken"), PanelWire.MAX_TOKEN)
        assertEquals(contract.string("lib"), PanelWire.LIB)
        assertEquals(contract.string("libVersion"), PanelWire.LIB_VERSION)
        assertEquals(
            contract.getValue("systemEvents").jsonArray.map { it.jsonPrimitive.content }.toSet(),
            setOf(PanelWire.SCREEN, PanelWire.IDENTIFY, PanelWire.APP_OPENED, PanelWire.APP_BACKGROUNDED),
        )
    }

    @Test
    fun `the scenario sends the contract's batches`() = runTest {
        val h = harness(os = scenario.getValue("device").jsonObject.string("os"))
        val person = scenario.getValue("person").jsonObject
        val workspace = scenario.getValue("workspace").jsonObject
        val panel = h.panel

        panel.screen("sign-in")
        panel.flush()
        runCurrent()
        panel.signInCompleted()
        panel.signedIn(
            PanelPerson(person.string("id"), person.string("email"), person.string("name")),
            PanelWorkspace(workspace.string("id"), workspace.string("name")),
        )
        panel.screen("invoice/:id")
        panel.track("Invoice sent", mapOf("channel" to "email", "lines" to 3, "draft" to false, "note" to null))
        panel.onBackground()
        runCurrent()
        panel.onForeground()
        panel.track(WeldPanel.SIGNED_OUT)
        panel.signedOut()
        runCurrent()
        panel.screen("sign-in")
        panel.flush()
        runCurrent()

        assertEquals(contract.getValue("batches"), JsonArray(h.transport.sent.map { placeholders(it) }))
        // One person from sign-in to sign-out; nothing of them before or after.
        val anon = h.transport.sent.drop(1).take(2).flatMap { it.events() }.map { it["anon_id"] }.toSet()
        assertEquals(1, anon.size)
        assertTrue(anon.single()!!.jsonPrimitive.content.startsWith("a_"))
        assertTrue(h.store.get(STATE_KEY) == null)
    }

    // ── No project, no tracking ─────────────────────────────────────────

    @Test
    fun `no token means no client`() {
        assertNull(PanelSettings.from(null, SERVER))
        assertNull(PanelSettings.from(emptyMap(), SERVER))
        assertNull(PanelSettings.from(mapOf("VITE_WELDPANEL_TOKEN" to "  "), SERVER))
        assertNull(PanelSettings.from(mapOf("VITE_WELDPANEL_HOST" to "https://collector.example"), SERVER))
        assertNull(PanelSettings.from(mapOf("VITE_WELDPANEL_TOKEN" to "wpk_" + "x".repeat(80)), SERVER))
    }

    @Test
    fun `events go to the server unless a collector is named`() {
        assertEquals(PanelSettings(TOKEN, SERVER), PanelSettings.from(mapOf("VITE_WELDPANEL_TOKEN" to " $TOKEN "), "$SERVER/"))
        assertEquals(
            PanelSettings(TOKEN, "https://collector.example"),
            PanelSettings.from(mapOf("VITE_WELDPANEL_TOKEN" to TOKEN, "VITE_WELDPANEL_HOST" to "https://collector.example//"), SERVER),
        )
        assertEquals(
            PanelSettings(TOKEN, SERVER),
            PanelSettings.from(mapOf("VITE_WELDPANEL_TOKEN" to TOKEN, "VITE_WELDPANEL_HOST" to "collector.example"), SERVER),
        )
    }

    // ── Batching and retries ────────────────────────────────────────────

    @Test
    fun `events wait for the interval, or go at once when enough are waiting`() = runTest {
        val h = harness(foreground = false)
        h.panel.track("One")
        runCurrent()
        assertTrue(h.transport.sent.isEmpty())
        advanceTimeBy(WeldPanel.FLUSH_INTERVAL_MS + 1)
        assertEquals(listOf("One"), h.transport.sent.single().names())

        repeat(WeldPanel.FLUSH_AT) { h.panel.track("Many") }
        runCurrent()
        assertEquals(WeldPanel.FLUSH_AT, h.transport.sent.last().names().size)
    }

    @Test
    fun `a batch holds at most 100 events and 64 KiB`() = runTest {
        val h = harness(foreground = false, flushAt = 10_000)
        repeat(150) { h.panel.track("Small") }
        h.panel.flush()
        runCurrent()
        assertEquals(listOf(100, 50), h.transport.sent.map { it.events().size })

        val big = "x".repeat(PanelWire.MAX_STRING)
        repeat(60) { h.panel.track("Big", (1..10).associate { i -> "p$i" to big }) }
        h.panel.flush()
        runCurrent()
        val bigBatches = h.transport.sent.drop(2)
        assertTrue(bigBatches.size > 1)
        assertEquals(60, bigBatches.sumOf { it.events().size })
        for (body in h.transport.bodies.drop(2)) assertTrue(body.toByteArray().size <= PanelWire.MAX_BATCH_BYTES)
    }

    @Test
    fun `a failed send is retried with back-off, a refused one dropped`() = runTest {
        val h = harness(foreground = false)
        h.transport.answers.addAll(listOf(503, IOException("offline"), 200))
        h.panel.track("Kept")
        h.panel.flush()
        runCurrent()
        assertEquals(1, h.transport.attempts.size)
        advanceTimeBy(WeldPanel.RETRY_BASE_MS + 1)
        assertEquals(2, h.transport.attempts.size)
        // The second wait is twice as long.
        advanceTimeBy(WeldPanel.RETRY_BASE_MS + 1)
        assertEquals(2, h.transport.attempts.size)
        advanceTimeBy(WeldPanel.RETRY_BASE_MS)
        assertEquals(3, h.transport.attempts.size)
        // The same event each time, so the collector counts it once.
        assertEquals(1, h.transport.attempts.map { it.events().single()["event_id"] }.toSet().size)

        h.transport.answers.add(400)
        h.panel.track("Refused")
        h.panel.flush()
        runCurrent()
        advanceTimeBy(WeldPanel.RETRY_MAX_MS * 2)
        assertEquals(listOf("Kept"), h.transport.sent.flatMap { it.names() })
        assertEquals(4, h.transport.attempts.size)
    }

    @Test
    fun `going to the background sends what is waiting`() = runTest {
        val h = harness()
        h.panel.screen("home")
        h.panel.onBackground()
        runCurrent()
        assertEquals(listOf(PanelWire.APP_OPENED, PanelWire.SCREEN, PanelWire.APP_BACKGROUNDED), h.transport.sent.single().names())
        // Only once per trip to the background.
        h.panel.onBackground()
        h.panel.onForeground()
        h.panel.onForeground()
        h.panel.flush()
        runCurrent()
        assertEquals(listOf(PanelWire.APP_OPENED), h.transport.sent.last().names())
    }

    // ── Identify and reset ──────────────────────────────────────────────

    @Test
    fun `nobody is identified without consent`() = runTest {
        val h = harness(foreground = false)
        h.panel.identify("user-1")
        h.panel.setProfile(mapOf("email" to "a@b.co"))
        h.panel.group("workspace", "ws_1")
        h.panel.track("Anonymous")
        h.panel.flush()
        runCurrent()
        val batch = h.transport.sent.single()
        assertEquals(JsonPrimitive(false), batch["consent"])
        assertEquals(listOf("Anonymous"), batch.names())
        val event = batch.events().single()
        assertFalse("anon_id" in event || "session_id" in event || "user_id" in event)
        assertFalse("people" in batch || "groups" in batch)
        assertNull(h.panel.distinctId)
        assertNull(h.store.get(STATE_KEY))
    }

    @Test
    fun `identify links the anonymous id to the person, and another person starts over`() = runTest {
        val h = harness(foreground = false)
        h.panel.grantConsent()
        val anonymous = h.panel.distinctId
        assertNotNull(anonymous)
        h.panel.identify("user-1")
        h.panel.identify("user-1")
        assertEquals("user-1", h.panel.distinctId)
        h.panel.identify("user-2")
        h.panel.flush()
        runCurrent()
        val identifies = h.transport.sent.single().events()
        assertEquals(listOf("user-1", "user-2"), identifies.map { it.getValue("user_id").jsonPrimitive.content })
        assertEquals(anonymous, identifies[0].getValue("anon_id").jsonPrimitive.content)
        assertNotEquals(identifies[0]["anon_id"], identifies[1]["anon_id"])
    }

    @Test
    fun `reset forgets the person but keeps consent, sign-out forgets everything`() = runTest {
        val h = harness(foreground = false)
        h.panel.signedIn(PanelPerson("user-1", "a@b.co", "Ann"), PanelWorkspace("ws_1", "Acme"))
        val before = h.panel.distinctId
        h.panel.reset()
        assertNotNull(h.panel.distinctId)
        assertNotEquals(before, h.panel.distinctId)
        h.panel.track("After reset")

        h.panel.signedOut()
        assertNull(h.panel.distinctId)
        assertNull(h.store.get(STATE_KEY))
        h.panel.track("Signed out later")
        runCurrent()
        h.panel.flush()
        runCurrent()
        val events = h.transport.sent.flatMap { it.events() }
        val afterReset = events.single { it.name() == "After reset" }
        assertFalse("user_id" in afterReset)
        assertFalse(afterReset.getValue("props").jsonObject.containsKey("\$group_workspace"))
        val later = events.single { it.name() == "Signed out later" }
        assertFalse("anon_id" in later || "user_id" in later)
    }

    @Test
    fun `the session follows the app's state, sending the profile and workspace once`() = runTest {
        val h = harness(foreground = false)
        val person = Person("user-1", "Ann", "a@b.co")
        val acme = WorkspaceRef("ws_1", "Acme", "acme")
        val other = WorkspaceRef("ws_2", "Other", "other")
        h.panel.sessionChanged(SessionState.ChoosingWorkspace(person, loading = true, workspaces = emptyList()))
        h.panel.sessionChanged(SessionState.Ready(person, acme, listOf(acme)))
        h.panel.sessionChanged(SessionState.Ready(person, acme, listOf(acme, other)))
        h.panel.sessionChanged(SessionState.Ready(person, other, listOf(acme, other)))
        h.panel.track("In other")
        h.panel.flush()
        runCurrent()
        val batch = h.transport.sent.single()
        assertEquals(1, batch.getValue("people").jsonArray.size)
        assertEquals(
            listOf("ws_1", "ws_2"),
            batch.getValue("groups").jsonArray.map { it.jsonObject.getValue("key").jsonPrimitive.content },
        )
        assertEquals(listOf(PanelWire.IDENTIFY, "In other"), batch.names())
        assertEquals(JsonPrimitive("ws_2"), batch.events().last().getValue("props").jsonObject["\$group_workspace"])
        assertEquals("user-1", h.panel.distinctId)

        h.panel.sessionChanged(SessionState.SignedOut)
        assertNull(h.panel.distinctId)
        assertNull(h.store.get(STATE_KEY))
    }

    @Test
    fun `signed in goes out once after identify, whichever of sign-in and session comes first`() = runTest {
        val person = PanelPerson("user-1", null, null)
        val workspace = PanelWorkspace("ws_1", "Acme")
        for (sessionFirst in listOf(false, true)) {
            val h = harness(foreground = false)
            if (sessionFirst) {
                h.panel.signedIn(person, workspace)
                h.panel.signInCompleted()
            } else {
                h.panel.signInCompleted()
                h.panel.signedIn(person, workspace)
            }
            h.panel.signedIn(person, workspace)
            h.panel.flush()
            runCurrent()
            assertEquals(listOf(PanelWire.IDENTIFY, WeldPanel.SIGNED_IN), h.transport.sent.single().names())
        }
    }

    @Test
    fun `a signed-in person keeps their ids across launches`() = runTest {
        val first = harness(foreground = false)
        first.panel.signedIn(PanelPerson("user-1", null, null), PanelWorkspace("ws_1", "Acme"))
        val anon = first.panel.distinctId
        val second = harness(foreground = true, store = first.store)
        assertEquals(anon, second.panel.distinctId)
        second.panel.flush()
        runCurrent()
        val opened = second.transport.sent.single().events().single()
        assertEquals("user-1", opened.getValue("user_id").jsonPrimitive.content)
        assertEquals(JsonPrimitive("ws_1"), opened.getValue("props").jsonObject["\$group_workspace"])
    }

    @Test
    fun `custom events keep only what the collector takes`() = runTest {
        val h = harness(foreground = false)
        h.panel.track("\$screen")
        h.panel.track("not ok!")
        h.panel.track(
            " Kept ",
            mapOf("ok" to 1, "nan" to Double.NaN, "list" to listOf(1), "bad key" to 1, "\$os" to "forged", "long" to "y".repeat(3000)),
        )
        h.panel.flush()
        runCurrent()
        val event = h.transport.sent.single().events().single()
        assertEquals("Kept", event.name())
        val props = event.getValue("props").jsonObject
        assertEquals(JsonPrimitive(1), props["ok"])
        assertFalse("nan" in props || "list" in props || "bad key" in props)
        assertEquals("android-test", props.getValue("\$os").jsonPrimitive.content)
        assertEquals(PanelWire.MAX_STRING, props.getValue("long").jsonPrimitive.content.length)
    }

    // ── Screens ─────────────────────────────────────────────────────────

    @Test
    fun `screens are route templates, never values`() {
        assertEquals("home", screenOfRoute("home"))
        assertEquals("invoice/:id", screenOfRoute("invoice/{id}"))
        assertEquals("invoice/:id/document", screenOfRoute("invoice/{id}/document"))
        assertEquals("bill/new", screenOfRoute("bill/new?documentId={documentId}&receipt={receipt}"))
        assertEquals("settings", screenOfRoute("/settings/"))
        assertNull(screenOfRoute(null))
        assertNull(screenOfRoute(""))
        assertNull(screenOfRoute("?x={x}"))
    }

    @Test
    fun `a screen's URL is the React Native SDK's`() {
        assertEquals("app://com.acme.shop/", PanelWire.screenUrl("com.acme.shop", null))
        assertEquals("app://com.acme.shop/invoice/:id", PanelWire.screenUrl("com.acme.shop", "invoice/:id"))
        assertEquals("app://app/Product-Detail-%23%3F", PanelWire.screenUrl("", " Product \t Detail #? "))
        assertEquals("app://a-b/%C3%BC", PanelWire.screenUrl("a b", "ü"))
    }

    // ── Harness ─────────────────────────────────────────────────────────

    private class Harness(val panel: WeldPanel, val transport: FakeTransport, val store: MemoryStore)

    private fun TestScope.harness(
        foreground: Boolean = true,
        flushAt: Int = WeldPanel.FLUSH_AT,
        store: MemoryStore = MemoryStore(),
        os: String = "android-test",
    ): Harness {
        val transport = FakeTransport()
        val app = scenario.getValue("app").jsonObject
        val device = scenario.getValue("device").jsonObject
        var n = 0
        val panel = WeldPanel(
            settings = PanelSettings(scenario.string("token"), scenario.string("collector")),
            app = PanelApp(app.string("id"), app.string("version"), app.string("build")),
            device = {
                PanelDevice(
                    os = os,
                    osVersion = device.string("osVersion"),
                    deviceType = device.string("deviceType"),
                    deviceModel = device.string("deviceModel"),
                    locale = device.string("locale"),
                    screenWidth = device.int("screenWidth"),
                    screenHeight = device.int("screenHeight"),
                    windowWidth = device.int("windowWidth"),
                )
            },
            store = store,
            transport = transport,
            scope = backgroundScope,
            foreground = foreground,
            clock = { scenario.getValue("now").jsonPrimitive.long },
            newId = { "00000000-0000-4000-8000-%012d".format(++n) },
            flushAt = flushAt,
        )
        return Harness(panel, transport, store)
    }

    private class FakeTransport : PanelTransport {
        /** What the next sends answer, in order: a status, or an exception to throw. 200 when empty. */
        val answers = ArrayDeque<Any>()
        val bodies = mutableListOf<String>()
        val attempts = mutableListOf<JsonObject>()
        val sent = mutableListOf<JsonObject>()

        override suspend fun post(url: String, body: String): Int {
            assertEquals("$SERVER/e", url)
            val batch = Json.parseToJsonElement(body).jsonObject
            attempts += batch
            val answer = answers.removeFirstOrNull() ?: 200
            if (answer is Exception) throw answer
            if (answer == 200) {
                sent += batch
                bodies += body
            }
            return answer as Int
        }
    }

    private companion object {
        const val SERVER = "https://app.weldsuite.eu"
        const val TOKEN = "wpk_0123456789abcdef0123456789abcdef"
        const val STATE_KEY = "weldpanel:$TOKEN"

        /** `apps/mobile-shared/panel/contract.json`, found from wherever Gradle runs the tests. */
        fun contractFile(): File {
            var dir: File? = File("").absoluteFile
            while (dir != null) {
                val file = File(dir, "mobile-shared/panel/contract.json")
                if (file.isFile) return file
                val nested = File(dir, "apps/mobile-shared/panel/contract.json")
                if (nested.isFile) return nested
                dir = dir.parentFile
            }
            error("apps/mobile-shared/panel/contract.json not found")
        }

        fun check(cases: JsonObject, name: String, accepts: (String) -> Boolean) {
            val set = cases.getValue(name).jsonObject
            for (value in set.getValue("valid").jsonArray) assertTrue("$name accepts $value", accepts(value.jsonPrimitive.content))
            for (value in set.getValue("invalid").jsonArray) assertFalse("$name refuses $value", accepts(value.jsonPrimitive.content))
        }

        /** The ids the scenario can't fix, as the contract writes them. */
        fun placeholders(batch: JsonObject): JsonObject = JsonObject(
            batch.mapValues { (key, value) ->
                if (key != "events") {
                    value
                } else {
                    JsonArray(
                        value.jsonArray.map { event ->
                            JsonObject(
                                event.jsonObject.mapValues { (field, v) ->
                                    when (field) {
                                        "event_id", "anon_id", "session_id" -> JsonPrimitive("<$field>")
                                        else -> v
                                    }
                                },
                            )
                        },
                    )
                }
            },
        )

        fun JsonObject.string(key: String): String = getValue(key).jsonPrimitive.content
        fun JsonObject.int(key: String): Int = getValue(key).jsonPrimitive.int
        fun JsonObject.events(): List<JsonObject> = getValue("events").jsonArray.map { it.jsonObject }
        fun JsonObject.names(): List<String> = events().map { it.name() }
        fun JsonObject.name(): String = getValue("name").jsonPrimitive.content
    }
}
