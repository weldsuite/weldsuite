package com.weldsuite.weldchat.calls

import android.app.NotificationManager
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.os.Build
import android.provider.Settings
import androidx.annotation.RequiresApi
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.edit
import androidx.core.net.toUri
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import com.weldsuite.weldchat.R
import org.weldsuite.core.R as CoreR
import org.weldsuite.ui.tagged

private const val PREFS = "weldchat.calls"
private const val PUT_OFF_AT = "fullScreenPutOffAt"

/**
 * Asks for full-screen notifications when they're off (Android 14 and
 * later): without them a ring with the app closed can't wake the phone or
 * show its call screen over the lock screen, and is gone again before
 * anyone sees it. Google Play only grants them on install to an app it
 * lists as a calling app. Checked whenever the app comes back, so it goes
 * away once they're on; "Not now" puts it off for a week
 * ([CallRules.shouldAskForFullScreen]).
 */
@Composable
fun FullScreenCallPermission() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.UPSIDE_DOWN_CAKE) return
    val context = LocalContext.current
    var ask by remember { mutableStateOf(false) }
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) { ask = shouldAsk(context) }
    if (!ask) return
    AlertDialog(
        onDismissRequest = { ask = false },
        title = { Text(stringResource(R.string.weldchat_call_full_screen_title)) },
        text = { Text(stringResource(R.string.weldchat_call_full_screen_body)) },
        confirmButton = {
            TextButton(
                onClick = {
                    ask = false
                    openFullScreenSettings(context)
                },
                modifier = Modifier.tagged("full-screen-settings"),
            ) { Text(stringResource(CoreR.string.core_lock_open_settings)) }
        },
        dismissButton = {
            TextButton(
                onClick = {
                    ask = false
                    prefs(context).edit { putLong(PUT_OFF_AT, System.currentTimeMillis()) }
                },
                modifier = Modifier.tagged("full-screen-later"),
            ) { Text(stringResource(R.string.weldchat_call_full_screen_later)) }
        },
    )
}

@RequiresApi(Build.VERSION_CODES.UPSIDE_DOWN_CAKE)
private fun shouldAsk(context: Context): Boolean {
    val manager = context.getSystemService(NotificationManager::class.java) ?: return false
    val putOffAt = prefs(context).getLong(PUT_OFF_AT, 0L).takeIf { it > 0L }
    return CallRules.shouldAskForFullScreen(
        canUseFullScreen = manager.canUseFullScreenIntent(),
        notificationsOn = NotificationManagerCompat.from(context).areNotificationsEnabled(),
        putOffAt = putOffAt,
        now = System.currentTimeMillis(),
    )
}

/** The app's own full-screen notifications switch, else its notification settings. */
@RequiresApi(Build.VERSION_CODES.UPSIDE_DOWN_CAKE)
private fun openFullScreenSettings(context: Context) {
    val own = Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT, "package:${context.packageName}".toUri())
    val notifications = Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName)
    try {
        context.startActivity(own)
    } catch (_: ActivityNotFoundException) {
        runCatching { context.startActivity(notifications) }
    }
}

private fun prefs(context: Context) = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
