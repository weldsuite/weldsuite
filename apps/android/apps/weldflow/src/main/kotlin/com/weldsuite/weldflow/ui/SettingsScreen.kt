package com.weldsuite.weldflow.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.KeyboardArrowRight
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Icon
import androidx.compose.material3.ListItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.res.stringResource
import com.weldsuite.weldflow.FlowRoute
import com.weldsuite.weldflow.R
import org.weldsuite.core.AppEnvironment
import org.weldsuite.core.SessionState
import org.weldsuite.ui.AppearancePreference
import org.weldsuite.ui.SettingsHeader
import org.weldsuite.ui.commonSettingsItems
import org.weldsuite.ui.tagged
import org.weldsuite.core.R as CoreR

/** WeldSuite's privacy pages, as the Expo app linked them. */
internal const val PRIVACY_URL = "https://www.weldsuite.eu/privacy"
internal const val TERMS_URL = "https://www.weldsuite.eu/terms"
internal const val SUPPORT_URL = "mailto:privacy@weldsuite.com?subject=Privacy%20Inquiry"

/**
 * Settings: the way to Privacy & account first, then the settings every app
 * shares (workspace, lock, notifications, appearance, language, and the
 * account with sign-out and account deletion).
 */
@Composable
fun SettingsScreen(
    env: AppEnvironment,
    session: SessionState.Ready,
    appearance: AppearancePreference,
    onSwitchWorkspace: () -> Unit,
    onBack: () -> Unit,
    open: (FlowRoute) -> Unit,
) {
    val appName = stringResource(R.string.weldflow_app_name)
    FlowScaffold(title = stringResource(R.string.weldflow_settings_title), onBack = onBack) { padding ->
        LazyColumn(Modifier.padding(padding).fillMaxSize().tagged("settings")) {
            item("settings-privacy") {
                SettingsHeader(stringResource(R.string.weldflow_settings_privacy))
                ListItem(
                    headlineContent = { Text(stringResource(R.string.weldflow_settings_privacy_account)) },
                    trailingContent = { Icon(Icons.AutoMirrored.Outlined.KeyboardArrowRight, contentDescription = null) },
                    modifier = Modifier.clickable { open(FlowRoute.Privacy) }.tagged("settings-privacy"),
                )
            }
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

/** Privacy & account: the privacy policy, terms and support, and account deletion at the sign-in provider. */
@Composable
fun PrivacyScreen(env: AppEnvironment, onBack: () -> Unit) {
    val uri = LocalUriHandler.current
    val openLink: (String) -> Unit = { url -> runCatching { uri.openUri(url) } }
    var deleting by rememberSaveable { mutableStateOf(false) }
    FlowScaffold(title = stringResource(R.string.weldflow_settings_privacy_account), onBack = onBack) { padding ->
        LazyColumn(Modifier.padding(padding).fillMaxSize().tagged("privacy")) {
            item("privacy-links") {
                SettingsHeader(stringResource(R.string.weldflow_settings_privacy))
                LinkItem(stringResource(R.string.weldflow_settings_privacy_policy), "privacy-policy") { openLink(PRIVACY_URL) }
                LinkItem(stringResource(R.string.weldflow_settings_terms), "terms") { openLink(TERMS_URL) }
                LinkItem(stringResource(R.string.weldflow_settings_contact_support), "contact-support") { openLink(SUPPORT_URL) }
            }
            item("privacy-account") {
                SettingsHeader(stringResource(CoreR.string.core_settings_account))
                ListItem(
                    headlineContent = { Text(stringResource(CoreR.string.core_settings_delete_account), color = MaterialTheme.colorScheme.error) },
                    modifier = Modifier.clickable { deleting = true }.tagged("delete-account"),
                )
            }
        }
    }
    if (deleting) {
        val page = env.accountUrl
        AlertDialog(
            onDismissRequest = { deleting = false },
            title = { Text(stringResource(CoreR.string.core_settings_delete_account_title)) },
            text = {
                Text(stringResource(if (page != null) CoreR.string.core_settings_delete_account_message else CoreR.string.core_settings_delete_account_unavailable))
            },
            confirmButton = {
                if (page != null) {
                    TextButton(
                        onClick = {
                            deleting = false
                            openLink(page)
                        },
                        modifier = Modifier.tagged("delete-account-continue"),
                    ) { Text(stringResource(CoreR.string.core_settings_delete_account_continue), color = MaterialTheme.colorScheme.error) }
                }
            },
            dismissButton = { TextButton(onClick = { deleting = false }) { Text(stringResource(R.string.weldflow_common_cancel)) } },
        )
    }
}

@Composable
private fun LinkItem(label: String, tag: String, onClick: () -> Unit) {
    ListItem(
        headlineContent = { Text(label) },
        trailingContent = { Icon(Icons.AutoMirrored.Outlined.KeyboardArrowRight, contentDescription = null) },
        modifier = Modifier.clickable(onClick = onClick).tagged(tag),
    )
}
