package com.weldsuite.weldmeet

import android.content.Intent
import android.os.Bundle
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.runtime.getValue
import androidx.fragment.app.FragmentActivity
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.weldsuite.weldmeet.ui.WeldMeetApp
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import org.weldsuite.push.WeldPush
import org.weldsuite.ui.AppBranding
import org.weldsuite.ui.SessionGate
import org.weldsuite.ui.WeldTheme

/** The one activity. A FragmentActivity, because the biometric prompt needs one. */
class MainActivity : FragmentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        WeldPush.handleIntent(intent)
        MeetLinks.handle(intent)
        val application = application as WeldMeetApplication
        val branding = AppBranding(
            name = getString(R.string.weldmeet_app_name),
            subtitle = getString(R.string.weldmeet_auth_subtitle),
            logo = R.drawable.weldmeet_logo,
        )
        setContent {
            val appearance by application.appearance.value.collectAsStateWithLifecycle()
            WeldTheme(dark = appearance.isDark(isSystemInDarkTheme())) {
                SessionGate(env = application.env, branding = branding) { ready ->
                    WeldMeetApp(
                        env = application.env,
                        repository = application.repository,
                        room = application.room,
                        session = ready,
                        appearance = application.appearance,
                    )
                }
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        WeldPush.handleIntent(intent)
        MeetLinks.handle(intent)
    }
}

/** A `weldmeet://` link the app was opened with, waiting to be followed once the tabs are on screen. */
object MeetLinks {
    private val links = MutableStateFlow<MeetRoute?>(null)
    val pending: StateFlow<MeetRoute?> = links.asStateFlow()

    fun handle(intent: Intent?) {
        if (intent?.action != Intent.ACTION_VIEW) return
        MeetLogic.routeForLink(intent.dataString)?.let { links.value = it }
    }

    /** Opens [route] as if a link asked for it (the room's notification does). */
    fun open(route: MeetRoute) {
        links.value = route
    }

    /** The waiting link, once. */
    fun take(): MeetRoute? = links.value.also { links.value = null }
}
