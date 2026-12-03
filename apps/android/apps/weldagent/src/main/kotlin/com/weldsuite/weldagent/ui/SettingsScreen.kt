package com.weldsuite.weldagent.ui

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import com.weldsuite.weldagent.R
import org.weldsuite.core.AppEnvironment
import org.weldsuite.core.SessionState
import org.weldsuite.ui.AppearancePreference
import org.weldsuite.ui.commonSettingsItems
import org.weldsuite.ui.tagged

/**
 * The settings every app has: the workspace, the app lock, notifications,
 * appearance, language and the account. WeldAgent's agents are set up on
 * their own screens, so it adds none of its own.
 */
@Composable
fun SettingsScreen(env: AppEnvironment, session: SessionState.Ready, appearance: AppearancePreference, onBack: () -> Unit, onSwitchWorkspace: () -> Unit) {
    val appName = stringResource(R.string.weldagent_app_name)
    Column(Modifier.fillMaxSize()) {
        BackBar(stringResource(R.string.weldagent_settings_title), onBack)
        LazyColumn(Modifier.fillMaxSize().tagged("settings")) {
            commonSettingsItems(
                env = env,
                appName = appName,
                person = session.person,
                workspace = session.workspace,
                workspaces = session.workspaces,
                appearance = appearance,
                onSwitchWorkspace = onSwitchWorkspace,
            )
        }
    }
}
