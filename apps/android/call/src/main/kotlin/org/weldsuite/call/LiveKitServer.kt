package org.weldsuite.call

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import okhttp3.Request
import org.weldsuite.core.AppEnvironment
import org.weldsuite.core.WeldJson

/**
 * The LiveKit server the install's calls and meetings run on, from its
 * `/config.json` (`videoProvider`, `videoUrl`; the core doesn't keep them).
 * Read once per process.
 */
class LiveKitServer(private val env: AppEnvironment) {
    private var url: String? = null
    private var loaded = false

    /** The server to join, or null when the install runs another provider or the config can't be read. */
    suspend fun url(): String? {
        if (loaded) return url
        val config = withContext(Dispatchers.IO) {
            runCatching {
                val request = Request.Builder().url("${env.serverOrigin}/config.json").build()
                env.http.newCall(request).execute().use { response ->
                    if (!response.isSuccessful) null else response.body?.string()
                }
            }.getOrNull()
        } ?: return null
        val json = runCatching { WeldJson.parseToJsonElement(config).jsonObject }.getOrNull() ?: return null
        url = parse(json.text("videoProvider"), json.text("videoUrl"))
        loaded = true
        return url
    }

    companion object {
        /**
         * The LiveKit server from `/config.json`: null when the server runs
         * another provider (RealtimeKit, WeldSuite cloud) or names no usable
         * URL, so a call can't be joined.
         */
        fun parse(provider: String?, url: String?): String? {
            // No provider named is RealtimeKit (Global), whose tokens LiveKit can't use.
            if (provider?.trim()?.lowercase() != "livekit") return null
            val server = url?.trim()?.trimEnd('/') ?: return null
            return server.takeIf { SERVER.matches(it) }
        }

        private val SERVER = Regex("^(wss?|https?)://.+", RegexOption.IGNORE_CASE)
    }
}

private fun JsonObject.text(key: String): String? = (this[key] as? JsonPrimitive)?.contentOrNull
