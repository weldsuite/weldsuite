package com.weldsuite.weldchat.ui

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material.icons.filled.Groups
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material.icons.filled.Tag
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.unit.dp
import com.weldsuite.weldchat.R
import org.weldsuite.core.AppEnvironment
import org.weldsuite.core.SessionState
import org.weldsuite.ui.Avatar
import org.weldsuite.ui.DayNight
import org.weldsuite.ui.Tokens
import org.weldsuite.ui.tagged
import org.weldsuite.core.R as CoreR

/**
 * The header every tab's first screen has (iOS `chatHeader`): the create
 * menu on the left (a private message, a group, a channel); the list's
 * [filter] when it has one (a [ListFilterMenu]), search and the signed-in
 * person's avatar on the right, as in WeldMail. The avatar is the menu for
 * profile and settings and the workspaces. No title: the header is the top.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ChatHeader(
    env: AppEnvironment,
    session: SessionState.Ready,
    nav: ChatNavigator,
    modifier: Modifier = Modifier,
    filter: (@Composable () -> Unit)? = null,
) {
    TopAppBar(
        title = {},
        navigationIcon = { CreateMenu(nav) },
        actions = {
            filter?.invoke()
            IconButton(onClick = { nav.openSearch() }, modifier = Modifier.tagged("home-search")) {
                Icon(painterResource(R.drawable.lucide_search), contentDescription = stringResource(CoreR.string.core_common_search))
            }
            AvatarMenu(env, session, nav)
        },
        modifier = modifier,
    )
}

/**
 * A list's filter in the tabs' header: the filter icon, a menu of the
 * choices with a check at the chosen one; the icon blue while a choice other
 * than the first (everything) is on.
 */
@Composable
fun <T> ListFilterMenu(
    options: List<T>,
    selection: T,
    onSelect: (T) -> Unit,
    label: @Composable (T) -> String,
    tag: String = "list-filter",
) {
    var open by remember { mutableStateOf(false) }
    val active = selection != options.firstOrNull()
    val filterLabel = stringResource(R.string.weldchat_common_filter)
    val chosen = label(selection)
    Box {
        IconButton(
            onClick = { open = true },
            modifier = Modifier
                .tagged(tag)
                .semantics {
                    contentDescription = filterLabel
                    stateDescription = chosen
                },
        ) {
            Icon(
                painterResource(R.drawable.lucide_list_filter),
                contentDescription = null,
                tint = if (active) ListFilterActiveTint.current() else MaterialTheme.colorScheme.onSurface,
            )
        }
        DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
            options.forEach { option ->
                DropdownMenuItem(
                    text = { Text(label(option)) },
                    leadingIcon = { if (option == selection) Icon(Icons.Filled.Check, contentDescription = null) },
                    onClick = {
                        open = false
                        onSelect(option)
                    },
                )
            }
        }
    }
}

/** The filter icon while a filter is on: the chat list's blue (its unread dot). */
val ListFilterActiveTint = DayNight(Color(0xFF2563EB), Color(0xFF3B82F6))

/** New: a private message, a group or a channel. */
@Composable
private fun CreateMenu(nav: ChatNavigator) {
    var open by remember { mutableStateOf(false) }
    Box {
        IconButton(onClick = { open = true }, modifier = Modifier.tagged("home-compose")) {
            Icon(painterResource(R.drawable.lucide_plus), contentDescription = stringResource(R.string.weldchat_home_new_item))
        }
        DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
            CreateItem(R.string.weldchat_home_compose_message, null, Icons.Filled.Edit, "compose-message") {
                open = false
                nav.newMessage()
            }
            CreateItem(R.string.weldchat_dms_compose_group, R.string.weldchat_dms_compose_group_hint, Icons.Filled.Groups, "compose-group") {
                open = false
                nav.newDm(group = true)
            }
            CreateItem(R.string.weldchat_home_compose_channel, R.string.weldchat_home_compose_channel_hint, Icons.Filled.Tag, "compose-channel") {
                open = false
                nav.newChannel()
            }
        }
    }
}

@Composable
private fun CreateItem(label: Int, hint: Int?, icon: ImageVector, tag: String, onClick: () -> Unit) {
    DropdownMenuItem(
        text = {
            Column {
                Text(stringResource(label))
                hint?.let { Text(stringResource(it), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant) }
            }
        },
        leadingIcon = { Icon(icon, contentDescription = null) },
        onClick = onClick,
        modifier = Modifier.tagged(tag),
    )
}

/**
 * The avatar: profile and settings, then the workspaces, the current one
 * ticked (shown even when it is the only one).
 */
@Composable
private fun AvatarMenu(env: AppEnvironment, session: SessionState.Ready, nav: ChatNavigator) {
    var open by remember { mutableStateOf(false) }
    val person = session.person
    val workspace = session.workspace
    val profileLabel = stringResource(R.string.weldchat_home_profile_and_settings)
    Box {
        IconButton(
            onClick = { open = true },
            modifier = Modifier.tagged("home-avatar").semantics { contentDescription = profileLabel },
        ) {
            // A little rounder than the platform's avatars, as on iOS.
            Avatar(name = person.name ?: person.email, size = 32.dp, modifier = Modifier.clip(RoundedCornerShape(13.dp)))
        }
        DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
            MenuSectionTitle(person.email ?: person.name ?: "")
            DropdownMenuItem(
                text = { Text(profileLabel) },
                leadingIcon = { Icon(Icons.Filled.Settings, contentDescription = null) },
                onClick = {
                    open = false
                    nav.openSettings()
                },
                modifier = Modifier.tagged("home-settings"),
            )
            HorizontalDivider()
            MenuSectionTitle(stringResource(R.string.weldchat_home_switch_workspace))
            val fallback = stringResource(R.string.weldchat_home_workspace_fallback)
            session.workspaces.ifEmpty { listOf(workspace) }.forEach { option ->
                DropdownMenuItem(
                    text = { Text(option.name.ifEmpty { fallback }) },
                    leadingIcon = { if (option.id == workspace.id) Icon(Icons.Filled.Check, contentDescription = null) },
                    onClick = {
                        open = false
                        if (option.id != workspace.id) env.chooseWorkspace(option.id)
                    },
                    modifier = Modifier.tagged("home-workspace-${option.id}"),
                )
            }
        }
    }
}

@Composable
private fun MenuSectionTitle(text: String) {
    if (text.isEmpty()) return
    Text(
        text,
        style = MaterialTheme.typography.labelMedium,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        modifier = Modifier.padding(horizontal = Tokens.Spacing.l, vertical = Tokens.Spacing.s),
    )
}
