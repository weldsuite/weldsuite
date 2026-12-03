package com.weldsuite.weldflow.ui

import android.Manifest
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.clickable
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.KeyboardArrowRight
import androidx.compose.material.icons.automirrored.outlined.Logout
import androidx.compose.material.icons.outlined.Apartment
import androidx.compose.material.icons.outlined.DarkMode
import androidx.compose.material.icons.outlined.LightMode
import androidx.compose.material.icons.outlined.Notifications
import androidx.compose.material.icons.outlined.Schedule
import androidx.compose.material.icons.outlined.Settings
import androidx.compose.material.icons.outlined.Shield
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.core.app.NotificationManagerCompat
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.weldsuite.weldflow.FlowRoute
import com.weldsuite.weldflow.R
import kotlinx.coroutines.launch
import org.weldsuite.core.AppEnvironment
import org.weldsuite.core.SessionState
import org.weldsuite.ui.AppAppearance
import org.weldsuite.ui.AppearancePreference
import org.weldsuite.ui.Card
import org.weldsuite.ui.Tokens
import org.weldsuite.ui.tagged
import org.weldsuite.core.R as CoreR

/** Tapping the theme row steps through the same three choices as Settings. */
internal fun nextAppearance(current: AppAppearance): AppAppearance = when (current) {
    AppAppearance.SYSTEM -> AppAppearance.LIGHT
    AppAppearance.LIGHT -> AppAppearance.DARK
    AppAppearance.DARK -> AppAppearance.SYSTEM
}

/** The More tab: the account, My time, settings shortcuts and sign-out. */
@Composable
fun MoreScreen(env: AppEnvironment, session: SessionState.Ready, appearance: AppearancePreference, open: (FlowRoute) -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val current by appearance.value.collectAsStateWithLifecycle()
    val dark = current.isDark(isSystemInDarkTheme())
    var confirmSignOut by rememberSaveable { mutableStateOf(false) }
    // Read the permission again whenever the screen comes back (from the system settings).
    var resumes by remember { mutableIntStateOf(0) }
    LifecycleResumeEffect(Unit) {
        resumes++
        onPauseOrDispose { }
    }
    val notificationsOn = remember(resumes) { NotificationManagerCompat.from(context).areNotificationsEnabled() }
    val permission = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        resumes++
        // Denied: Android won't ask again, so point to its settings.
        if (!granted) openNotificationSettings(context)
    }
    val appName = stringResource(R.string.weldflow_app_name)
    val person = session.person
    val themeLabel = when (current) {
        AppAppearance.SYSTEM -> stringResource(R.string.weldflow_more_theme_system)
        AppAppearance.LIGHT -> stringResource(R.string.weldflow_more_theme_light)
        AppAppearance.DARK -> stringResource(R.string.weldflow_more_theme_dark)
    }

    FlowScaffold(title = stringResource(R.string.weldflow_more_title)) { padding ->
        Column(Modifier.padding(padding).fillMaxSize().verticalScroll(rememberScrollState()).padding(bottom = Tokens.Spacing.xl).tagged("more")) {
            GroupTitle(stringResource(R.string.weldflow_more_account))
            MoreCard {
                MoreRow(
                    icon = Icons.Outlined.Apartment,
                    title = person.name?.takeIf { it.isNotBlank() } ?: person.email ?: stringResource(R.string.weldflow_common_dash),
                    subtitle = listOfNotNull(person.email?.takeIf { it.isNotBlank() }, session.workspace.name.takeIf { it.isNotBlank() }).joinToString(" · ").ifEmpty { null },
                    tag = "more-account",
                )
            }
            GroupTitle(stringResource(R.string.weldflow_more_workspace))
            MoreCard {
                MoreRow(Icons.Outlined.Schedule, stringResource(R.string.weldflow_time_my_time), stringResource(R.string.weldflow_time_my_time_sub), "more-my-time", tint = FlowColors.blue.current(), chevron = true) {
                    open(FlowRoute.Time)
                }
            }
            GroupTitle(stringResource(R.string.weldflow_more_preferences))
            MoreCard {
                MoreRow(Icons.Outlined.Settings, stringResource(R.string.weldflow_more_settings), stringResource(R.string.weldflow_more_settings_sub), "more-settings", chevron = true) {
                    open(FlowRoute.Settings)
                }
                RowDivider()
                MoreRow(
                    if (dark) Icons.Outlined.DarkMode else Icons.Outlined.LightMode,
                    stringResource(R.string.weldflow_more_theme),
                    themeLabel,
                    "more-theme",
                    tint = FlowColors.orange.current(),
                ) { appearance.set(nextAppearance(current)) }
                RowDivider()
                MoreRow(
                    Icons.Outlined.Notifications,
                    stringResource(R.string.weldflow_more_notifications),
                    stringResource(if (notificationsOn) R.string.weldflow_more_notifications_on else R.string.weldflow_more_notifications_off),
                    "more-notifications",
                    tint = FlowColors.orange.current(),
                    chevron = true,
                ) {
                    if (notificationsOn || Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
                        openNotificationSettings(context)
                    } else {
                        permission.launch(Manifest.permission.POST_NOTIFICATIONS)
                    }
                }
                RowDivider()
                MoreRow(Icons.Outlined.Shield, stringResource(R.string.weldflow_more_privacy), stringResource(R.string.weldflow_more_privacy_sub), "more-privacy", tint = FlowColors.emerald.current(), chevron = true) {
                    open(FlowRoute.Privacy)
                }
            }
            Card(Modifier.fillMaxWidth().padding(horizontal = Tokens.Spacing.l, vertical = Tokens.Spacing.l)) {
                Row(
                    Modifier.fillMaxWidth().clickable(role = Role.Button) { confirmSignOut = true }.tagged("sign-out").padding(Tokens.Spacing.l),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Icon(Icons.AutoMirrored.Outlined.Logout, contentDescription = null, tint = MaterialTheme.colorScheme.error)
                    Text(
                        stringResource(R.string.weldflow_more_sign_out),
                        color = MaterialTheme.colorScheme.error,
                        fontWeight = FontWeight.SemiBold,
                        modifier = Modifier.padding(start = Tokens.Spacing.m),
                    )
                }
            }
        }
    }

    if (confirmSignOut) {
        AlertDialog(
            onDismissRequest = { confirmSignOut = false },
            title = { Text(stringResource(CoreR.string.core_settings_sign_out_title, appName)) },
            text = { Text(stringResource(CoreR.string.core_settings_sign_out_message, appName)) },
            confirmButton = {
                TextButton(
                    onClick = {
                        confirmSignOut = false
                        scope.launch { env.signOut() }
                    },
                    modifier = Modifier.tagged("confirm-sign-out"),
                ) { Text(stringResource(R.string.weldflow_more_sign_out), color = MaterialTheme.colorScheme.error) }
            },
            dismissButton = { TextButton(onClick = { confirmSignOut = false }) { Text(stringResource(R.string.weldflow_common_cancel)) } },
        )
    }
}

@Composable
private fun MoreCard(content: @Composable () -> Unit) {
    Card(Modifier.fillMaxWidth().padding(horizontal = Tokens.Spacing.l)) {
        Column { content() }
    }
}

@Composable
private fun RowDivider() {
    HorizontalDivider(Modifier.padding(start = 62.dp), color = MaterialTheme.colorScheme.outlineVariant)
}

@Composable
private fun MoreRow(
    icon: ImageVector,
    title: String,
    subtitle: String?,
    tag: String,
    tint: Color = MaterialTheme.colorScheme.onSurfaceVariant,
    chevron: Boolean = false,
    onClick: (() -> Unit)? = null,
) {
    Row(
        Modifier
            .fillMaxWidth()
            .then(if (onClick != null) Modifier.clickable(role = Role.Button, onClick = onClick) else Modifier)
            .tagged(tag)
            .padding(horizontal = Tokens.Spacing.l, vertical = Tokens.Spacing.m),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        IconTile(icon, tint)
        Column(Modifier.weight(1f).padding(horizontal = Tokens.Spacing.m)) {
            Text(title, style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.Medium, maxLines = 1, overflow = TextOverflow.Ellipsis)
            if (subtitle != null) {
                Text(subtitle, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
        if (chevron) Icon(Icons.AutoMirrored.Outlined.KeyboardArrowRight, contentDescription = null, tint = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

/** The app's notification page in the system settings; its details page where that page is missing. */
internal fun openNotificationSettings(context: Context) {
    val details = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", context.packageName, null))
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        val intent = Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName)
        if (runCatching { context.startActivity(intent) }.isSuccess) return
    }
    runCatching { context.startActivity(details) }
}
