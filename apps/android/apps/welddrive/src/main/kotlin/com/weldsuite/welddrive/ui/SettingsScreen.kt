package com.weldsuite.welddrive.ui

import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.material3.Scaffold
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import com.weldsuite.welddrive.R
import org.weldsuite.ui.AppearancePreference
import org.weldsuite.ui.commonSettingsItems
import org.weldsuite.ui.tagged

/** The settings every app has; WeldDrive's own (public links) are the admin's, on the web. */
@Composable
fun SettingsScreen(drive: Drive, appearance: AppearancePreference, onSwitchWorkspace: () -> Unit) {
    val appName = stringResource(R.string.welddrive_app_name)
    Scaffold(
        topBar = { DriveBar(stringResource(org.weldsuite.core.R.string.core_settings_title), drive.go.back) },
        contentWindowInsets = WindowInsets(0, 0, 0, 0),
    ) { padding ->
        LazyColumn(Modifier.padding(padding).fillMaxSize().tagged("settings")) {
            commonSettingsItems(
                env = drive.env,
                appName = appName,
                person = drive.session.person,
                workspace = drive.session.workspace,
                workspaces = drive.session.workspaces,
                appearance = appearance,
                onSwitchWorkspace = onSwitchWorkspace,
            )
        }
    }
}
