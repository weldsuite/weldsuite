package com.weldsuite.welddrive

import android.content.Intent
import android.os.Bundle
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.runtime.getValue
import androidx.fragment.app.FragmentActivity
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.weldsuite.welddrive.ui.WeldDriveApp
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import org.weldsuite.push.WeldPush
import org.weldsuite.ui.AppBranding
import org.weldsuite.ui.SessionGate
import org.weldsuite.ui.Tokens
import org.weldsuite.ui.WeldTheme

/** The one activity. A FragmentActivity, because the biometric prompt needs one. */
class MainActivity : FragmentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        WeldPush.handleIntent(intent)
        DriveLinks.handle(intent)
        val application = application as WeldDriveApplication
        val branding = AppBranding(
            name = getString(R.string.welddrive_app_name),
            subtitle = getString(R.string.welddrive_auth_subtitle),
            logo = R.drawable.welddrive_logo,
        )
        setContent {
            val appearance by application.appearance.value.collectAsStateWithLifecycle()
            WeldTheme(dark = appearance.isDark(isSystemInDarkTheme())) {
                SessionGate(env = application.env, branding = branding) { ready ->
                    WeldDriveApp(application = application, session = ready)
                }
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        WeldPush.handleIntent(intent)
        DriveLinks.handle(intent)
    }
}

/** A `welddrive://` link the app was opened with, waiting to be followed once the files are on screen. */
object DriveLinks {
    private val links = MutableStateFlow<DriveRoute?>(null)
    val pending: StateFlow<DriveRoute?> = links.asStateFlow()

    fun handle(intent: Intent?) {
        if (intent?.action != Intent.ACTION_VIEW) return
        DriveLogic.routeForLink(intent.dataString)?.let { links.value = it }
    }

    /** The waiting link, once. */
    fun take(): DriveRoute? = links.value.also { links.value = null }
}
