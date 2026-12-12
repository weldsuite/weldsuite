package org.weldsuite.core.panel

import android.content.Context
import android.os.Build
import androidx.core.content.pm.PackageInfoCompat
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.weldsuite.core.storage.PreferencesStore
import java.util.Locale
import java.util.concurrent.TimeUnit
import kotlin.math.roundToInt

/** `POST` with OkHttp, off the main thread: `text/plain` JSON, no cookies, no credentials. */
class OkHttpPanelTransport(http: OkHttpClient) : PanelTransport {
    // A stalled connection must not hold the queue; the event ids let the collector drop a late duplicate.
    private val client = http.newBuilder().callTimeout(SEND_TIMEOUT_SECONDS, TimeUnit.SECONDS).build()

    override suspend fun post(url: String, body: String): Int = withContext(Dispatchers.IO) {
        val request = Request.Builder()
            .url(url)
            .post(body.toRequestBody(TEXT_PLAIN))
            .build()
        client.newCall(request).execute().use { it.code }
    }

    private companion object {
        val TEXT_PLAIN = "text/plain; charset=utf-8".toMediaType()
        const val SEND_TIMEOUT_SECONDS = 30L
    }
}

/** This phone or tablet, read on every event (the window changes when it turns). */
internal fun androidDevice(context: Context): PanelDevice {
    val resources = context.resources
    val metrics = resources.displayMetrics
    val configuration = resources.configuration
    val density = metrics.density.takeIf { it > 0f } ?: 1f
    return PanelDevice(
        os = "android",
        osVersion = Build.VERSION.RELEASE,
        // The usual Android split: a screen whose shorter side is at least 600 dp is a tablet.
        deviceType = if (configuration.smallestScreenWidthDp >= TABLET_DP) "tablet" else "mobile",
        deviceModel = listOf(Build.MANUFACTURER, Build.MODEL).filter { !it.isNullOrBlank() }.joinToString(" ").ifBlank { null },
        locale = Locale.getDefault().toLanguageTag(),
        screenWidth = (metrics.widthPixels / density).roundToInt(),
        screenHeight = (metrics.heightPixels / density).roundToInt(),
        windowWidth = configuration.screenWidthDp.takeIf { it > 0 },
    )
}

/** The client for this app, or null when the server names no WeldPanel project. */
internal fun createWeldPanel(
    context: Context,
    settings: PanelSettings?,
    appVersion: String,
    http: OkHttpClient,
    scope: CoroutineScope,
    foreground: Boolean,
): WeldPanel? {
    settings ?: return null
    val appContext = context.applicationContext
    val build = runCatching {
        @Suppress("DEPRECATION")
        val info = appContext.packageManager.getPackageInfo(appContext.packageName, 0)
        PackageInfoCompat.getLongVersionCode(info).toString()
    }.getOrNull()
    return WeldPanel(
        settings = settings,
        app = PanelApp(id = appContext.packageName, version = appVersion, build = build),
        device = { androidDevice(appContext) },
        store = PreferencesStore(appContext, "weldpanel"),
        transport = OkHttpPanelTransport(http),
        scope = scope,
        foreground = foreground,
    )
}

private const val TABLET_DP = 600
