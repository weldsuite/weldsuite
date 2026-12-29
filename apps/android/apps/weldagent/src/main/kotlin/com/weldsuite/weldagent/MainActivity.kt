package com.weldsuite.weldagent

import android.content.Intent
import android.os.Bundle
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.runtime.getValue
import androidx.fragment.app.FragmentActivity
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.weldsuite.weldagent.ui.AiConsentGate
import com.weldsuite.weldagent.ui.WeldAgentApp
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
        AgentLinks.handle(intent)
        val application = application as WeldAgentApplication
        val branding = AppBranding(
            name = getString(R.string.weldagent_app_name),
            subtitle = getString(R.string.weldagent_auth_subtitle),
            logo = R.drawable.weldagent_logo,
        )
        setContent {
            val appearance by application.appearance.value.collectAsStateWithLifecycle()
            WeldTheme(dark = appearance.isDark(isSystemInDarkTheme())) {
                SessionGate(env = application.env, branding = branding) { ready ->
                    AiConsentGate(env = application.env, personId = ready.person.id) {
                        WeldAgentApp(env = application.env, repository = application.repository, session = ready, appearance = application.appearance)
                    }
                }
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        WeldPush.handleIntent(intent)
        AgentLinks.handle(intent)
    }
}

/** A `weldagent://` link the app was opened with, waiting to be followed once the tabs are on screen. */
object AgentLinks {
    private val links = MutableStateFlow<AgentRoute?>(null)
    val pending: StateFlow<AgentRoute?> = links.asStateFlow()

    fun handle(intent: Intent?) {
        if (intent?.action != Intent.ACTION_VIEW) return
        AgentLogic.routeForLink(intent.dataString)?.let { links.value = it }
    }

    /** The waiting link, once. */
    fun take(): AgentRoute? = links.value.also { links.value = null }
}
