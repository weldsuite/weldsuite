package com.weldsuite.weldmeet.ui

import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import com.weldsuite.weldmeet.R
import org.weldsuite.core.AppEnvironment
import org.weldsuite.core.SessionState
import org.weldsuite.ui.AppearancePreference
import org.weldsuite.ui.commonSettingsItems
import org.weldsuite.ui.tagged

/** The settings every app has; WeldMeet's own are on the web (Settings, Apps). */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun SettingsScreen(env: AppEnvironment, session: SessionState.Ready, appearance: AppearancePreference, onSwitchWorkspace: () -> Unit) {
    val appName = stringResource(R.string.weldmeet_app_name)
    Scaffold(
        topBar = { TopAppBar(title = { Text(stringResource(R.string.weldmeet_settings_title)) }) },
        contentWindowInsets = WindowInsets(0, 0, 0, 0),
    ) { padding ->
        LazyColumn(Modifier.padding(padding).fillMaxSize().tagged("settings")) {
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
