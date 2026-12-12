package org.weldsuite.core.panel

import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import java.time.Instant
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter

/**
 * The wire format of WeldPanel's collector for `lib: "mobile"`, the one
 * `@weldsuite/panel-react-native` sends: `POST {collector}/e` with
 * `{ token, sent_at, lib, lib_version, consent, events, people?, groups? }`.
 * The collector's schema is `packages/domains/panel/src/wire.ts`;
 * `apps/mobile-shared/panel/contract.json` holds the cases and the batches
 * this client and the iOS one are both tested against, and the collector's
 * schema is tested against the same file.
 */
internal object PanelWire {
    const val LIB = "mobile"
    /** At most 32 characters (the collector's limit). */
    const val LIB_VERSION = "native-1.0.0"

    const val MAX_EVENTS_PER_BATCH = 100
    const val MAX_BATCH_BYTES = 64 * 1024
    const val MAX_PROPERTIES = 50
    const val MAX_STRING = 2048
    const val MAX_TITLE = 512
    const val MAX_ID = 64
    const val MAX_PEOPLE_OPS_PER_BATCH = 50
    const val MAX_GROUP_OPS_PER_BATCH = 50
    const val MAX_GROUP_KEY = 255
    const val MAX_TOKEN = 64
    /** A screen name, as the collector turns it into a path (`/` + the name), at most this long. */
    const val MAX_SCREEN = 199

    const val SCREEN = "\$screen"
    const val IDENTIFY = "\$identify"
    const val APP_OPENED = "\$app_opened"
    const val APP_BACKGROUNDED = "\$app_backgrounded"

    /** Custom event names: up to 100 characters, starting and ending with a non-space. `$` names are the SDK's own. */
    private val CUSTOM_EVENT_NAME = Regex("^[A-Za-z0-9](?:[A-Za-z0-9 _.:/-]{0,98}[A-Za-z0-9_.:/-])?$")
    /** The keys the app may set: identifiers. */
    private val PROPERTY_KEY = Regex("^[A-Za-z_][A-Za-z0-9_]{0,63}$")
    /** The reserved event keys this client sets itself: the device, the screen, group memberships. */
    private val RESERVED_EVENT_KEY = Regex(
        "^\\$(?:screen_name|os|os_version|device_type|device_model|app_id|app_version|app_build|screen_width|screen_height|locale|group_[a-z][a-z0-9_]{0,31})$",
    )
    /** Profile keys (people and groups): identifiers, plus the profile's own `$email`, `$name`, `$avatar`, `$created`. */
    private val PROFILE_KEY = Regex("^(?:[A-Za-z_][A-Za-z0-9_]{0,63}|\\$(?:email|name|avatar|created))$")
    /** User ids and group keys: 1 to 255 characters, no control characters. */
    private val USER_ID = Regex("^[^\\u0000-\\u001f\\u007f-\\u009f]{1,255}$")
    private val GROUP_TYPE = Regex("^[a-z][a-z0-9_]{0,31}$")

    private val ISO: DateTimeFormatter = DateTimeFormatter.ofPattern("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'").withZone(ZoneOffset.UTC)

    fun isCustomEventName(name: String): Boolean = CUSTOM_EVENT_NAME.matches(name)

    fun isPropertyKey(key: String): Boolean = PROPERTY_KEY.matches(key)

    fun isEventKey(key: String): Boolean = PROPERTY_KEY.matches(key) || RESERVED_EVENT_KEY.matches(key)

    fun isProfileKey(key: String): Boolean = PROFILE_KEY.matches(key)

    fun isGroupType(type: String): Boolean = GROUP_TYPE.matches(type)

    /** A user id the collector accepts (trimmed), else null. */
    fun cleanUserId(id: String?): String? = id?.trim()?.takeIf { USER_ID.matches(it) }

    /** A group key the collector accepts (trimmed), else null. */
    fun cleanGroupKey(key: String?): String? = cleanUserId(key)?.takeIf { it.length <= MAX_GROUP_KEY }

    /** `2026-01-02T03:04:05.678Z`: always with milliseconds, so both platforms write the same. */
    fun isoTime(epochMillis: Long): String = ISO.format(Instant.ofEpochMilli(epochMillis))

    /**
     * The flat properties the collector accepts: strings (cut to
     * [MAX_STRING]), finite numbers, booleans and null, under keys [keyOk]
     * accepts, at most [MAX_PROPERTIES]. Anything else is left out.
     */
    fun cleanProps(props: Map<String, Any?>, keyOk: (String) -> Boolean = ::isPropertyKey): LinkedHashMap<String, JsonElement> {
        val out = LinkedHashMap<String, JsonElement>()
        for ((key, value) in props) {
            if (out.size >= MAX_PROPERTIES) break
            if (!keyOk(key)) continue
            primitive(value)?.let { out[key] = it }
        }
        return out
    }

    /** `email` and `name` are a profile's own `$email` and `$name`. */
    fun profileProps(props: Map<String, Any?>): LinkedHashMap<String, JsonElement> =
        cleanProps(props.mapKeys { (key, _) -> if (key == "email" || key == "name") "\$$key" else key }, ::isProfileKey)

    private fun primitive(value: Any?): JsonElement? = when (value) {
        null -> JsonNull
        is String -> JsonPrimitive(value.take(MAX_STRING))
        is Boolean -> JsonPrimitive(value)
        is Int, is Long, is Short, is Byte -> JsonPrimitive(value as Number)
        is Double -> value.takeIf { it.isFinite() }?.let(::JsonPrimitive)
        is Float -> value.takeIf { it.isFinite() }?.let(::JsonPrimitive)
        else -> null
    }

    /**
     * Layers of properties in order of precedence: a key keeps the value of
     * the first layer that has it, and only the first [MAX_PROPERTIES] keys
     * are kept.
     */
    fun mergeProps(vararg layers: Map<String, JsonElement>): JsonObject {
        val out = LinkedHashMap<String, JsonElement>()
        for (layer in layers) {
            for ((key, value) in layer) {
                if (key in out) continue
                if (out.size >= MAX_PROPERTIES) return JsonObject(out)
                out[key] = value
            }
        }
        return JsonObject(out)
    }

    /** The URL host for an app id: what a URL host may hold, `app` when there is nothing. */
    fun appHost(appId: String?): String =
        appId.orEmpty().replace(Regex("[^A-Za-z0-9._-]+"), "-").take(253).ifEmpty { "app" }

    /**
     * `app://<app id>/<screen>`, as the React Native SDK writes it. The
     * collector takes the place from `$app_id` and `$screen_name`; the URL
     * only has to be valid.
     */
    fun screenUrl(appId: String?, screen: String?): String {
        val base = "app://${appHost(appId)}/"
        val slug = screen?.trim()?.replace(Regex("\\s+"), "-")?.take(MAX_SCREEN).orEmpty()
        if (slug.isEmpty()) return base
        val url = base + encodeUri(slug)
        return if (url.length <= MAX_STRING) url else base
    }

    /** JavaScript's `encodeURI`, then `#` and `?` encoded too: what the React Native SDK does to a screen. */
    private fun encodeUri(text: String): String {
        val out = StringBuilder()
        for (byte in text.toByteArray(Charsets.UTF_8)) {
            val c = byte.toInt() and 0xff
            if (c < 0x80 && (c.toChar().isLetterOrDigit() || c.toChar() in KEPT)) {
                out.append(c.toChar())
            } else {
                out.append('%').append(HEX[c shr 4]).append(HEX[c and 0xf])
            }
        }
        return out.toString()
    }

    private const val KEPT = ";,/:@&=+$-_.!~*'()"
    private const val HEX = "0123456789ABCDEF"
}
