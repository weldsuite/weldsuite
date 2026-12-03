package com.weldsuite.weldflow

import android.content.Intent
import android.os.Bundle
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.runtime.getValue
import androidx.fragment.app.FragmentActivity
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.weldsuite.weldflow.ui.WeldFlowApp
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
        FlowLinks.handle(intent)
        val application = application as WeldFlowApplication
        val branding = AppBranding(
            name = getString(R.string.weldflow_app_name),
            subtitle = getString(R.string.weldflow_auth_subtitle),
            logo = R.drawable.weldflow_logo,
        )
        setContent {
            val appearance by application.appearance.value.collectAsStateWithLifecycle()
            WeldTheme(dark = appearance.isDark(isSystemInDarkTheme())) {
                SessionGate(env = application.env, branding = branding) { ready ->
                    WeldFlowApp(env = application.env, repository = application.repository, session = ready, appearance = application.appearance)
                }
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        WeldPush.handleIntent(intent)
        FlowLinks.handle(intent)
    }
}

/** A `weldflow://` link the app was opened with, waiting to be followed once the app is on screen. */
object FlowLinks {
    private val links = MutableStateFlow<FlowRoute?>(null)
    val pending: StateFlow<FlowRoute?> = links.asStateFlow()

    fun handle(intent: Intent?) {
        if (intent?.action != Intent.ACTION_VIEW) return
        FlowLogic.routeForLink(intent.dataString)?.let { links.value = it }
    }

    /** The waiting link, once. */
    fun take(): FlowRoute? = links.value.also { links.value = null }
}
