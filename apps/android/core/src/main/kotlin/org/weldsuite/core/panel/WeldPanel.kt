package org.weldsuite.core.panel

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.longOrNull
import kotlinx.serialization.json.put
import org.weldsuite.core.SessionState
import org.weldsuite.core.WeldJson
import org.weldsuite.core.storage.KeyValueStore
import java.util.UUID

/** Where events go: the server's `/config.json` names the project, the collector defaults to the server itself. */
data class PanelSettings(val token: String, val collector: String) {
    companion object {
        /**
         * The settings from `/config.json`'s `env`: `VITE_WELDPANEL_TOKEN`, and
         * `VITE_WELDPANEL_HOST` when it is set, else [serverOrigin]. Null when
         * the server names no project (every self-hosted install): then
         * nothing is tracked at all.
         */
        fun from(env: Map<String, String>?, serverOrigin: String): PanelSettings? {
            val token = env?.get("VITE_WELDPANEL_TOKEN")?.trim()
                ?.takeIf { it.isNotEmpty() && it.length <= PanelWire.MAX_TOKEN && it.none(Char::isWhitespace) }
                ?: return null
            val host = env["VITE_WELDPANEL_HOST"]?.trim()
                ?.takeIf { it.startsWith("https://") || it.startsWith("http://") }
                ?: serverOrigin
            return PanelSettings(token, host.trimEnd('/'))
        }
    }
}

/** The app, sent on every event as `$app_id`, `$app_version` and `$app_build`. */
data class PanelApp(val id: String, val version: String?, val build: String?)

/** The device, sent on every event (`$os`, `$device_type`, …). Sizes in dp. */
data class PanelDevice(
    val os: String,
    val osVersion: String? = null,
    /** `mobile` or `tablet`. */
    val deviceType: String? = null,
    val deviceModel: String? = null,
    /** BCP 47, `nl-NL`. */
    val locale: String? = null,
    val screenWidth: Int? = null,
    val screenHeight: Int? = null,
    val windowWidth: Int? = null,
)

/** Who is signed in: the OIDC subject (the web platform's user id too), and the profile's email and name. */
data class PanelPerson(val id: String, val email: String?, val name: String?)

/** The workspace the person is in: `workspaces.id` (`ws_…`) and its name. */
data class PanelWorkspace(val id: String, val name: String)

/** Sends a request body; returns the HTTP status, throws when there is no answer. */
fun interface PanelTransport {
    suspend fun post(url: String, body: String): Int
}

/**
 * WeldPanel product analytics for the native apps: screens, the app going to
 * the foreground and background, custom events, the signed-in person and
 * their workspace. The client of `@weldsuite/panel-react-native`'s wire
 * format, kept small: no session recordings, no autocapture, nothing typed or
 * shown in the app.
 *
 * Consent follows the session: while someone is signed in, the client keeps
 * an anonymous id, a session id and the user id (in [store], under
 * `weldpanel:<token>`) and sends them; signed out, it deletes them and sends
 * screens without any id (the collector counts those with a daily-rotating
 * hash). Events are batched and sent to `POST {collector}/e` every
 * [flushIntervalMs] or [flushAt] events, and when the app goes to the
 * background; a failed send is retried with back-off.
 *
 * Built by [AppEnvironment][org.weldsuite.core.AppEnvironment] only when the
 * server names a project ([PanelSettings.from]). Never throws into the app.
 */
class WeldPanel(
    private val settings: PanelSettings,
    private val app: PanelApp,
    private val device: () -> PanelDevice,
    private val store: KeyValueStore,
    private val transport: PanelTransport,
    private val scope: CoroutineScope,
    foreground: Boolean,
    private val clock: () -> Long = System::currentTimeMillis,
    private val newId: () -> String = { UUID.randomUUID().toString() },
    private val flushAt: Int = FLUSH_AT,
    private val flushIntervalMs: Long = FLUSH_INTERVAL_MS,
) {
    private val lock = Any()
    private val endpoint = "${settings.collector}/e"
    private val stateKey = "weldpanel:${settings.token}"

    /** The ids; non-null exactly while there is consent (someone is signed in). */
    private var ids: Ids? = null
    /** Group type → key: carried on consented events as `$group_<type>`. */
    private var memberships: Map<String, String> = emptyMap()
    private var screenName: String? = null
    private var foreground = foreground
    private val queue = ArrayList<QueuedEvent>()
    private val people = ArrayList<QueuedOp>()
    private val groupOps = ArrayList<QueuedOp>()
    private var timer: Job? = null
    private var retry: Job? = null
    private var backoffMs = 0L
    private var draining: Job? = null
    /** What was last sent to the profile and the workspace group, so an unchanged session sends nothing again. */
    private var profileSent: PanelPerson? = null
    private var workspaceSent: PanelWorkspace? = null
    /** A sign-in just completed: "Signed in" goes out once the person is identified. */
    private var signInPending = false

    init {
        safe {
            restore()
            if (foreground) emit(PanelWire.APP_OPENED)
        }
    }

    /** The user id once identified, else the anonymous id; null without consent. */
    val distinctId: String? get() = synchronized(lock) { ids?.let { it.userId ?: it.anonId } }

    val sessionId: String? get() = synchronized(lock) { ids?.sessionId }

    // ── What the app calls ──────────────────────────────────────────────

    /** The person is on this screen now: a route template (`invoice/:id`), never a record's name or id. */
    fun screen(name: String) = safe {
        val clean = name.trim().take(PanelWire.MAX_SCREEN)
        if (clean.isEmpty()) return@safe
        screenName = clean
        emit(PanelWire.SCREEN)
    }

    /** A custom event: a name like `Invoice sent`, flat properties (strings, numbers, booleans, null). */
    fun track(name: String, props: Map<String, Any?> = emptyMap()) = safe {
        val clean = name.trim()
        if (!PanelWire.isCustomEventName(clean)) return@safe
        emit(clean, PanelWire.cleanProps(props))
    }

    /**
     * Follows the session ([AppEnvironment.state][org.weldsuite.core.AppEnvironment.state]):
     * signed in, consent is granted and the person identified, with their
     * workspace as group `workspace`; signed out, everything stored goes.
     */
    fun sessionChanged(state: SessionState) = when (state) {
        is SessionState.Ready -> signedIn(state.person.panel(), PanelWorkspace(state.workspace.id, state.workspace.name))
        is SessionState.ChoosingWorkspace -> signedIn(state.person.panel(), null)
        SessionState.SignedOut -> signedOut()
        else -> Unit
    }

    /**
     * A sign-in just completed: "Signed in" is sent once the person is
     * identified, straight away when the session got there first.
     */
    fun signInCompleted() = safe {
        if (ids?.userId != null) emit(SIGNED_IN) else signInPending = true
    }

    /** Someone is signed in (and in [workspace], if any): grant, identify, profile and group, each only when it changed. */
    fun signedIn(person: PanelPerson, workspace: PanelWorkspace?) = safe {
        grantConsent()
        identify(person.id)
        val current = ids ?: return@safe
        if (current.userId == null) return@safe
        if (profileSent != person) {
            setProfile(mapOf("email" to person.email, "name" to person.name).filterValues { it != null })
            profileSent = person
        }
        if (workspace == null) {
            if (memberships.isNotEmpty()) resetGroups()
            workspaceSent = null
        } else if (workspaceSent != workspace) {
            group(WORKSPACE_GROUP, workspace.id, mapOf("name" to workspace.name))
            workspaceSent = workspace
        }
        if (signInPending) {
            signInPending = false
            emit(SIGNED_IN)
        }
    }

    /** Signed out: forget the person, their workspace and the ids, and send what is waiting. */
    fun signedOut() = safe {
        memberships = emptyMap()
        profileSent = null
        workspaceSent = null
        signInPending = false
        revokeConsent()
    }

    fun onForeground() = safe {
        if (foreground) return@safe
        foreground = true
        emit(PanelWire.APP_OPENED)
    }

    /** The app may not come back: send what is waiting now. */
    fun onBackground() = safe {
        if (!foreground) return@safe
        foreground = false
        emit(PanelWire.APP_BACKGROUNDED)
        flush()
    }

    /** Send what is waiting now. */
    fun flush(): Job = synchronized(lock) {
        draining?.takeIf { it.isActive } ?: run {
            timer?.cancel()
            timer = null
            retry?.cancel()
            retry = null
            scope.launch {
                try {
                    drain()
                } catch (e: CancellationException) {
                    throw e
                } catch (_: Exception) {
                    // Kept for the next flush.
                }
            }.also { draining = it }
        }
    }

    // ── Consent, identity, profile, groups ──────────────────────────────

    /** Keep and send an anonymous id and a session from now on. */
    fun grantConsent() = safe {
        if (ids != null) return@safe
        ids = newIds()
        save()
    }

    /** Delete what is stored and send without ids from now on; what was collected with consent still leaves as it was. */
    fun revokeConsent() = safe {
        val had = ids != null
        ids = null
        people.clear()
        store.remove(stateKey)
        if (had && queue.isNotEmpty()) flush()
    }

    /** Who the person is: links the anonymous id to them and adds `user_id` to every later event. Needs consent. */
    fun identify(userId: String) = safe {
        val id = PanelWire.cleanUserId(userId) ?: return@safe
        val current = ids ?: return@safe
        if (current.userId == id) return@safe
        // Someone else was signed in on this phone: don't join their history to this person.
        val base = if (current.userId != null) {
            memberships = emptyMap()
            workspaceSent = null
            newIds()
        } else {
            current
        }
        ids = base.copy(userId = id)
        profileSent = null
        save()
        emit(PanelWire.IDENTIFY)
    }

    /** Forget the user id and groups, and start a new anonymous id and session. */
    fun reset() = safe {
        memberships = emptyMap()
        profileSent = null
        workspaceSent = null
        if (ids != null) ids = newIds()
        save()
    }

    /** `people.set`: the identified person's profile (`email` and `name` are the profile's own). */
    fun setProfile(props: Map<String, Any?>) = safe {
        val userId = ids?.userId ?: return@safe
        val clean = PanelWire.profileProps(props)
        if (clean.isEmpty()) return@safe
        people += QueuedOp(
            buildJsonObject {
                put("op", "set")
                put("user_id", userId)
                put("ts", PanelWire.isoTime(clock()))
                put("props", JsonObject(clean))
            },
        )
        if (people.size > MAX_PENDING_OPS) people.removeAt(0)
        schedule()
    }

    /** The person belongs to this group: later events carry `$group_<type>`, and the group's profile gets [props]. Needs consent. */
    fun group(type: String, key: String, props: Map<String, Any?> = emptyMap()) = safe {
        if (ids == null || !PanelWire.isGroupType(type)) return@safe
        val cleanKey = PanelWire.cleanGroupKey(key) ?: return@safe
        memberships = memberships + (type to cleanKey)
        save()
        groupOps += QueuedOp(
            buildJsonObject {
                put("op", "set")
                put("type", type)
                put("key", cleanKey)
                put("props", JsonObject(PanelWire.profileProps(props)))
            },
        )
        if (groupOps.size > MAX_PENDING_OPS) groupOps.removeAt(0)
        schedule()
    }

    fun resetGroups() = safe {
        memberships = emptyMap()
        save()
    }

    // ── Events ──────────────────────────────────────────────────────────

    private fun emit(name: String, own: Map<String, JsonElement> = emptyMap()) {
        val now = clock()
        val device = runCatching(device).getOrNull()
        val event = buildJsonObject {
            put("event_id", newId())
            put("name", name)
            put("ts", PanelWire.isoTime(now))
            ids?.let { current ->
                val touched = touch(current, now)
                ids = touched
                put("anon_id", touched.anonId)
                put("session_id", touched.sessionId)
                touched.userId?.let { put("user_id", it) }
            }
            put("url", PanelWire.screenUrl(app.id, screenName))
            screenName?.let { put("title", it) }
            device?.windowWidth?.let { put("viewport_w", it.coerceIn(0, 20_000)) }
            val props = PanelWire.mergeProps(own, groupProps(), deviceProps(device))
            if (props.isNotEmpty()) put("props", props)
        }
        queue += QueuedEvent(event, consent = ids != null)
        if (queue.size > MAX_QUEUE) queue.subList(0, queue.size - MAX_QUEUE).clear()
        if (ids != null) save()
        if (queue.size >= flushAt && retry == null) flush() else schedule()
    }

    private fun groupProps(): Map<String, JsonElement> {
        // Memberships tie events together across people: only sent with consent, like the ids.
        if (ids == null) return emptyMap()
        return memberships.entries.associate { (type, key) -> "\$group_$type" to JsonPrimitive(key) }
    }

    private fun deviceProps(device: PanelDevice?): Map<String, JsonElement> {
        val props = LinkedHashMap<String, JsonElement>()
        fun text(key: String, value: String?) {
            value?.takeIf { it.isNotEmpty() }?.let { props[key] = JsonPrimitive(it.take(PanelWire.MAX_STRING)) }
        }
        text("\$screen_name", screenName)
        text("\$os", device?.os)
        text("\$os_version", device?.osVersion)
        text("\$device_type", device?.deviceType)
        text("\$device_model", device?.deviceModel)
        text("\$app_id", app.id)
        text("\$app_version", app.version)
        text("\$app_build", app.build)
        if (device?.screenWidth != null && device.screenHeight != null) {
            props["\$screen_width"] = JsonPrimitive(device.screenWidth)
            props["\$screen_height"] = JsonPrimitive(device.screenHeight)
        }
        text("\$locale", device?.locale)
        return props
    }

    // ── Sending ─────────────────────────────────────────────────────────

    /** A flush in [flushIntervalMs], unless one (or a retry) is already due. */
    private fun schedule() {
        if (timer != null || retry != null || queue.isEmpty()) return
        timer = scope.launch {
            delay(flushIntervalMs)
            synchronized(lock) { timer = null }
            flush()
        }
    }

    /** Sends the queue one batch at a time, oldest first, until it is empty or a send fails. */
    private suspend fun drain() {
        while (true) {
            val plan = synchronized(lock) {
                nextBatch(settings.token, queue, people, groupOps, PanelWire.isoTime(clock()))
            } ?: return
            val outcome = plan.body?.let { post(it.toString()) } ?: Outcome.REFUSED
            synchronized(lock) {
                if (outcome == Outcome.RETRY) {
                    backoffMs = if (backoffMs == 0L) RETRY_BASE_MS else minOf(backoffMs * 2, RETRY_MAX_MS)
                    val wait = backoffMs
                    retry = scope.launch {
                        delay(wait)
                        synchronized(lock) { retry = null }
                        flush()
                    }
                    return
                }
                backoffMs = 0
                // The queues may have changed while the batch was in flight: take out exactly what it carried.
                val events = plan.events.toIdentitySet()
                val ops = (plan.people + plan.groups).toIdentitySet()
                queue.removeAll { it in events }
                people.removeAll { it in ops }
                groupOps.removeAll { it in ops }
            }
        }
    }

    private suspend fun post(body: String): Outcome = try {
        val status = transport.post(endpoint, body)
        when {
            status in 200..299 -> Outcome.SENT
            // Busy or broken: try again later. Any other answer won't change on a retry.
            status == 408 || status == 429 || status >= 500 -> Outcome.RETRY
            else -> Outcome.REFUSED
        }
    } catch (e: CancellationException) {
        throw e
    } catch (_: Exception) {
        Outcome.RETRY
    }

    // ── Storage ─────────────────────────────────────────────────────────

    /** Rolls the session after [SESSION_TIMEOUT_MS] of silence and records this event's time. */
    private fun touch(current: Ids, now: Long): Ids = current.copy(
        sessionId = if (now - current.lastEventAt > SESSION_TIMEOUT_MS) "s_${newId()}" else current.sessionId,
        lastEventAt = now,
    )

    private fun newIds(): Ids = Ids(anonId = "a_${newId()}", sessionId = "s_${newId()}", lastEventAt = clock(), userId = null)

    /** The stored ids and groups, kept while someone was signed in. */
    private fun restore() {
        val record = store.get(stateKey)?.let { runCatching { WeldJson.parseToJsonElement(it).jsonObject }.getOrNull() } ?: return
        val anon = record["anonId"]?.jsonPrimitive?.contentOrNull
        val session = record["sessionId"]?.jsonPrimitive?.contentOrNull
        val last = record["lastEventAt"]?.jsonPrimitive?.longOrNull
        if (anon == null || session == null || last == null) {
            store.remove(stateKey)
            return
        }
        ids = Ids(anon, session, last, PanelWire.cleanUserId(record["userId"]?.jsonPrimitive?.contentOrNull))
        memberships = (record["groups"] as? JsonObject).orEmpty()
            .mapNotNull { (type, key) ->
                val clean = PanelWire.cleanGroupKey((key as? JsonPrimitive)?.contentOrNull)
                if (PanelWire.isGroupType(type) && clean != null) type to clean else null
            }
            .toMap()
    }

    /** Writes the ids and groups: only with consent. */
    private fun save() {
        val current = ids ?: return
        val record = buildJsonObject {
            put("anonId", current.anonId)
            put("sessionId", current.sessionId)
            put("lastEventAt", current.lastEventAt)
            put("granted", true)
            current.userId?.let { put("userId", it) }
            put("groups", JsonObject(memberships.mapValues { JsonPrimitive(it.value) }))
        }
        store.set(stateKey, record.toString())
    }

    private inline fun safe(block: () -> Unit) {
        try {
            synchronized(lock) { block() }
        } catch (_: Exception) {
            // Analytics never breaks the app.
        }
    }

    private enum class Outcome { SENT, REFUSED, RETRY }

    private data class Ids(val anonId: String, val sessionId: String, val lastEventAt: Long, val userId: String?)

    companion object {
        /** Send as soon as this many events wait… */
        const val FLUSH_AT = 20
        /** …or at the latest this long after one was queued. */
        const val FLUSH_INTERVAL_MS = 10_000L
        /** Events kept waiting (offline) at most; the oldest go first. */
        const val MAX_QUEUE = 1000
        /** Profile and group operations kept waiting at most, each. */
        const val MAX_PENDING_OPS = 500
        /** The first retry waits this long, each next one twice as long, up to [RETRY_MAX_MS]. */
        const val RETRY_BASE_MS = 1_000L
        const val RETRY_MAX_MS = 60_000L
        /** A session ends after 30 minutes without events. */
        const val SESSION_TIMEOUT_MS = 30 * 60 * 1000L
        const val WORKSPACE_GROUP = "workspace"
        const val SIGNED_IN = "Signed in"
        const val SIGNED_OUT = "Signed out"
    }
}

private fun org.weldsuite.core.auth.Person.panel() = PanelPerson(id, email, name)

private fun <T> List<T>.toIdentitySet(): Set<T> =
    java.util.Collections.newSetFromMap(java.util.IdentityHashMap<T, Boolean>()).also { it.addAll(this) }

/**
 * A Navigation Compose route as a screen name: the template the destination
 * was registered with, without its query part, `{id}` written `:id`
 * (`invoice/{id}` → `invoice/:id`). Never a value: only the template is read.
 */
fun screenOfRoute(route: String?): String? {
    val path = route?.substringBefore('?')?.trim()?.trim('/')?.takeIf { it.isNotEmpty() } ?: return null
    return path.replace(Regex("\\{([^}/]*)\\}"), ":$1")
}
