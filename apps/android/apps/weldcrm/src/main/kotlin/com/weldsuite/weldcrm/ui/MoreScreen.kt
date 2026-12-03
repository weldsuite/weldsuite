package com.weldsuite.weldcrm.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.KeyboardArrowRight
import androidx.compose.material.icons.automirrored.outlined.Send
import androidx.compose.material.icons.outlined.Checklist
import androidx.compose.material.icons.outlined.Description
import androidx.compose.material.icons.outlined.TrackChanges
import androidx.compose.material3.Icon
import androidx.compose.material3.ListItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.weldsuite.weldcrm.CrmRepository
import com.weldsuite.weldcrm.CrmRoute
import com.weldsuite.weldcrm.R
import org.weldsuite.core.AppEnvironment
import org.weldsuite.core.SessionState
import org.weldsuite.ui.AppearancePreference
import org.weldsuite.ui.SettingsHeader
import org.weldsuite.ui.Tokens
import org.weldsuite.ui.commonSettingsItems
import org.weldsuite.ui.tagged

/**
 * The More tab (the Expo app's `(tabs)/more`): the CRM's other screens
 * (deals, notes, lists, sequences), then the settings every app has (the
 * workspace and switching it, the app lock, notifications, appearance,
 * language, the account and sign-out). Tags `more-deals`, `more-notes`,
 * `more-lists`, `more-sequences`, plus those of `commonSettingsItems`.
 * [repository] is part of the tab's fixed signature; nothing here reads it.
 */
@Composable
fun MoreScreen(
    env: AppEnvironment,
    repository: CrmRepository,
    session: SessionState.Ready,
    appearance: AppearancePreference,
    onSwitchWorkspace: () -> Unit,
    nav: CrmNav,
) {
    val appName = stringResource(R.string.weldcrm_app_name)
    Column(Modifier.fillMaxSize()) {
        TabBarTitle(stringResource(R.string.weldcrm_more_title))
        LazyColumn(Modifier.fillMaxSize().tagged("settings")) {
            item("more-crm") {
                SettingsHeader(stringResource(R.string.weldcrm_more_crm))
                CrmMoreLink(Icons.Outlined.TrackChanges, stringResource(R.string.weldcrm_more_deals), stringResource(R.string.weldcrm_more_deals_hint), "more-deals") {
                    nav.open(CrmRoute.Deals())
                }
                CrmMoreLink(Icons.Outlined.Description, stringResource(R.string.weldcrm_more_notes), stringResource(R.string.weldcrm_more_notes_hint), "more-notes") {
                    nav.open(CrmRoute.Notes)
                }
                CrmMoreLink(Icons.Outlined.Checklist, stringResource(R.string.weldcrm_more_lists), stringResource(R.string.weldcrm_more_lists_hint), "more-lists") {
                    nav.open(CrmRoute.Lists)
                }
                CrmMoreLink(Icons.AutoMirrored.Outlined.Send, stringResource(R.string.weldcrm_more_sequences), stringResource(R.string.weldcrm_more_sequences_hint), "more-sequences") {
                    nav.open(CrmRoute.Sequences)
                }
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

/** A row that opens one of the CRM's screens: the platform's neutral icon square, the name, a hint and a chevron. */
@Composable
private fun CrmMoreLink(icon: ImageVector, label: String, hint: String, tag: String, onClick: () -> Unit) {
    ListItem(
        headlineContent = { Text(label) },
        supportingContent = { Text(hint, maxLines = 1) },
        leadingContent = {
            Box(
                Modifier.size(36.dp).background(MaterialTheme.colorScheme.surfaceVariant, RoundedCornerShape(Tokens.Radius.medium)),
                contentAlignment = Alignment.Center,
            ) {
                Icon(icon, contentDescription = null, tint = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.size(18.dp))
            }
        },
        trailingContent = {
            Icon(Icons.AutoMirrored.Outlined.KeyboardArrowRight, contentDescription = null, tint = MaterialTheme.colorScheme.onSurfaceVariant)
        },
        modifier = Modifier.clickable(onClick = onClick).tagged(tag),
    )
}
