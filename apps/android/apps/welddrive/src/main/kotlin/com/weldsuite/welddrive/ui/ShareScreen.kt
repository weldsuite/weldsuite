package com.weldsuite.welddrive.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.DatePicker
import androidx.compose.material3.DatePickerDialog
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SelectableDates
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberDatePickerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.weldsuite.welddrive.AccessRole
import com.weldsuite.welddrive.DriveFile
import com.weldsuite.welddrive.DriveItem
import com.weldsuite.welddrive.DriveLogic
import com.weldsuite.welddrive.DrivePerson
import com.weldsuite.welddrive.GeneralAccess
import com.weldsuite.welddrive.PublicLinkChange
import com.weldsuite.welddrive.PublicLinkInfo
import com.weldsuite.welddrive.PublicLinkState
import com.weldsuite.welddrive.R
import com.weldsuite.welddrive.ShareEntry
import com.weldsuite.welddrive.SharingInfo
import kotlinx.coroutines.CancellationException
import org.weldsuite.core.WeldDate
import org.weldsuite.ui.Avatar
import org.weldsuite.ui.Button
import org.weldsuite.ui.CenteredProgress
import org.weldsuite.ui.LoadErrorState
import org.weldsuite.ui.OutlinedButton
import org.weldsuite.ui.SettingsHeader
import org.weldsuite.ui.Tokens
import org.weldsuite.ui.tagged
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.ZoneOffset

/** What the screen shows; [sharing] is null for a file another module keeps. */
private data class ShareState(val item: DriveItem, val sharing: SharingInfo?, val link: PublicLinkState?)

/** Who can open an item: people, the workspace, and anyone with a public link. */
@Composable
fun ShareScreen(drive: Drive, isFolder: Boolean, id: String) {
    var state by remember { mutableStateOf<ShareState?>(null) }
    var error by remember { mutableStateOf<Throwable?>(null) }
    var attempt by remember { mutableIntStateOf(0) }
    LaunchedEffect(id, attempt) {
        error = null
        try {
            val item = if (isFolder) drive.repository.folder(id) else drive.repository.file(id)
            val own = item !is DriveFile || item.entityType == null
            state = ShareState(
                item,
                if (own) drive.repository.sharing(item) else null,
                // Only who can change a file may see its public link.
                if (own && item is DriveFile && item.canChange && DriveLogic.webPath(item) == null) drive.repository.publicLink(id) else null,
            )
        } catch (exception: CancellationException) {
            throw exception
        } catch (exception: Exception) {
            error = exception
        }
    }
    Scaffold(
        topBar = {
            DriveBar(stringResource(R.string.welddrive_share_title), drive.go.back) {
                state?.let { shown ->
                    BarButton(R.drawable.lucide_link, stringResource(R.string.welddrive_actions_copy_link), "share-copy-link") { drive.copyLink(shown.item) }
                }
            }
        },
        contentWindowInsets = WindowInsets(0, 0, 0, 0),
    ) { padding ->
        Box(Modifier.padding(padding).fillMaxSize().imePadding()) {
            val shown = state
            when {
                shown != null -> ShareContent(
                    drive,
                    shown,
                    onSharing = { state = shown.copy(sharing = it) },
                    onLink = { state = state?.copy(link = it) },
                    reload = { attempt++ },
                )
                error != null -> LoadErrorState(error, onRetry = { attempt++ })
                else -> CenteredProgress()
            }
        }
    }
}

@Composable
private fun ShareContent(
    drive: Drive,
    state: ShareState,
    onSharing: (SharingInfo) -> Unit,
    onLink: (PublicLinkState) -> Unit,
    reload: () -> Unit,
) {
    val item = state.item
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(bottom = Tokens.Spacing.xl).tagged("share")) {
        Row(
            Modifier.fillMaxWidth().padding(horizontal = Tokens.Spacing.l, vertical = Tokens.Spacing.s),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.m),
        ) {
            ItemIcon(item, 24.dp)
            Text(item.name, style = MaterialTheme.typography.titleMedium, maxLines = 2, overflow = TextOverflow.Ellipsis)
        }
        val sharing = state.sharing
        if (sharing == null) {
            Hint(stringResource(R.string.welddrive_share_module_file))
            return@Column
        }
        val mayChange = sharing.role != AccessRole.VIEWER
        if (mayChange) AddPeople(drive, item, sharing, onSharing)
        SettingsHeader(stringResource(R.string.welddrive_share_people_with_access))
        PeopleWithAccess(drive, item, sharing, mayChange, onSharing)
        SettingsHeader(stringResource(R.string.welddrive_share_general_access))
        GeneralAccessRow(sharing, mayChange) { access ->
            drive.attempt(R.string.welddrive_share_update_failed) {
                drive.repository.setGeneralAccess(item, access)
                drive.say(R.string.welddrive_share_access_updated)
                reload()
            }
        }
        val link = state.link
        if (link != null && item is DriveFile && link.linkable) {
            SettingsHeader(stringResource(R.string.welddrive_public_link_title))
            PublicLinkSection(drive, item, link, onLink)
        }
    }
}

@Composable
private fun Hint(text: String, modifier: Modifier = Modifier) {
    Text(
        text,
        style = MaterialTheme.typography.bodySmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        modifier = modifier.padding(horizontal = Tokens.Spacing.l, vertical = Tokens.Spacing.xs),
    )
}

// People

/** Finds a teammate; once picked, their role and whether to tell them. */
@Composable
private fun AddPeople(drive: Drive, item: DriveItem, sharing: SharingInfo, onSharing: (SharingInfo) -> Unit) {
    var query by rememberSaveable { mutableStateOf("") }
    var members by remember { mutableStateOf<List<DrivePerson>?>(null) }
    var person by remember { mutableStateOf<DrivePerson?>(null) }
    LaunchedEffect(Unit) {
        try {
            members = drive.repository.members()
        } catch (exception: CancellationException) {
            throw exception
        } catch (_: Exception) {
            members = emptyList()
        }
    }
    val picked = person
    if (picked != null) {
        ShareWith(drive, item, picked, onSharing) {
            person = null
            query = ""
        }
        return
    }
    SearchField(
        query,
        { query = it },
        stringResource(R.string.welddrive_share_add_people),
        "share-search",
        Modifier.fillMaxWidth().padding(horizontal = Tokens.Spacing.l, vertical = Tokens.Spacing.s),
    )
    val everyone = members
    if (query.isBlank() || everyone == null) return
    val found = remember(everyone, sharing, query) { DriveLogic.addable(everyone, sharing, drive.userId, query).take(MAX_SUGGESTIONS) }
    if (found.isEmpty()) Hint(stringResource(R.string.welddrive_share_no_teammates))
    found.forEach { teammate ->
        PersonRow(teammate, teammate.label, teammate.email.takeIf { it != teammate.label }, Modifier.clickable { person = teammate }.tagged("share-suggestion"))
    }
}

private const val MAX_SUGGESTIONS = 6

@Composable
private fun ShareWith(drive: Drive, item: DriveItem, person: DrivePerson, onSharing: (SharingInfo) -> Unit, onClose: () -> Unit) {
    var role by rememberSaveable { mutableStateOf(AccessRole.EDITOR) }
    var notify by rememberSaveable { mutableStateOf(true) }
    var message by rememberSaveable { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    PersonRow(person, person.label, person.email.takeIf { it != person.label }) {
        RoleMenu(role, onRole = { role = it })
    }
    Hint(stringResource(if (role == AccessRole.VIEWER) R.string.welddrive_share_viewer_description else R.string.welddrive_share_editor_description))
    SwitchRow(stringResource(R.string.welddrive_share_notify), null, notify, "share-notify") { notify = it }
    if (notify) {
        OutlinedTextField(
            message,
            { message = it.take(MAX_MESSAGE) },
            label = { Text(stringResource(R.string.welddrive_share_message)) },
            maxLines = 5,
            modifier = Modifier.fillMaxWidth().padding(horizontal = Tokens.Spacing.l).tagged("share-message"),
        )
    }
    Row(
        Modifier.fillMaxWidth().padding(horizontal = Tokens.Spacing.l, vertical = Tokens.Spacing.m),
        horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.s, Alignment.End),
    ) {
        OutlinedButton(onClose) { Text(stringResource(org.weldsuite.core.R.string.core_common_cancel)) }
        Button(
            onClick = {
                busy = true
                drive.attempt(R.string.welddrive_share_failed) {
                    try {
                        drive.repository.share(item, person.userId, role, notify, message.takeIf { notify })?.let(onSharing)
                        drive.say(R.string.welddrive_share_shared_with, person.label)
                        onClose()
                    } finally {
                        busy = false
                    }
                }
            },
            enabled = !busy,
            modifier = Modifier.tagged("share-send"),
        ) { Text(stringResource(R.string.welddrive_actions_share)) }
    }
}

private const val MAX_MESSAGE = 1_000

@Composable
private fun PeopleWithAccess(drive: Drive, item: DriveItem, sharing: SharingInfo, mayChange: Boolean, onSharing: (SharingInfo) -> Unit) {
    val you = stringResource(R.string.welddrive_share_you)
    fun name(person: DrivePerson) = if (person.userId == drive.userId) "${person.label} $you" else person.label

    fun remove(entry: ShareEntry) {
        val me = entry.person.userId == drive.userId
        drive.attempt(R.string.welddrive_share_update_failed) {
            val left = drive.repository.unshare(item, entry.person.userId)
            if (me) drive.say(R.string.welddrive_share_left) else drive.say(R.string.welddrive_share_access_removed, entry.person.label)
            // Without access the item is gone for them.
            if (left == null) drive.go.left(item) else onSharing(left)
        }
    }

    sharing.owner?.let { owner -> PersonRow(owner, name(owner), owner.email.takeIf { it != owner.label }) { RoleText(R.string.welddrive_share_owner) } }
    sharing.shares.forEach { entry ->
        val me = entry.person.userId == drive.userId
        PersonRow(entry.person, name(entry.person), entry.person.email.takeIf { it != entry.person.label }, Modifier.tagged("share-person")) {
            if (mayChange || me) {
                RoleMenu(
                    entry.role,
                    onRole = if (!mayChange) {
                        null
                    } else {
                        { role ->
                            drive.attempt(R.string.welddrive_share_update_failed) {
                                drive.repository.share(item, entry.person.userId, role)?.let(onSharing)
                                drive.say(R.string.welddrive_share_access_updated)
                            }
                        }
                    },
                    removeLabel = if (me) R.string.welddrive_share_leave else R.string.welddrive_share_remove_access,
                    onRemove = { remove(entry) },
                )
            } else {
                RoleText(roleLabel(entry.role))
            }
        }
    }
    sharing.inherited.forEach { entry ->
        val via = entry.folderName?.let { stringResource(R.string.welddrive_share_via_folder, it) } ?: entry.person.email
        PersonRow(entry.person, name(entry.person), via) { RoleText(roleLabel(entry.role)) }
    }
}

@Composable
private fun PersonRow(person: DrivePerson, title: String, subtitle: String?, modifier: Modifier = Modifier, trailing: @Composable () -> Unit = {}) {
    Row(
        modifier.fillMaxWidth().heightIn(min = 60.dp).padding(horizontal = Tokens.Spacing.l),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.m),
    ) {
        Avatar(person.label, person.picture, 36.dp)
        Column(Modifier.weight(1f)) {
            Text(title, style = MaterialTheme.typography.bodyLarge, maxLines = 1, overflow = TextOverflow.Ellipsis)
            if (!subtitle.isNullOrBlank()) {
                Text(subtitle, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
        trailing()
    }
}

private fun roleLabel(role: AccessRole): Int = when (role) {
    AccessRole.OWNER -> R.string.welddrive_share_owner
    AccessRole.EDITOR -> R.string.welddrive_share_editor
    AccessRole.VIEWER -> R.string.welddrive_share_viewer
}

@Composable
private fun RoleText(label: Int) {
    Text(stringResource(label), style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
}

@Composable
private fun RoleMenu(role: AccessRole, onRole: ((AccessRole) -> Unit)?, removeLabel: Int? = null, onRemove: () -> Unit = {}) {
    var open by remember { mutableStateOf(false) }
    Box {
        TextButton({ open = true }, Modifier.tagged("share-role")) {
            Text(stringResource(roleLabel(role)))
            Icon(painterResource(R.drawable.lucide_chevron_down), null, Modifier.padding(start = 4.dp).size(16.dp))
        }
        DropdownMenu(open, { open = false }) {
            if (onRole != null) {
                listOf(AccessRole.EDITOR, AccessRole.VIEWER).forEach { choice ->
                    DropdownMenuItem(
                        text = { Text(stringResource(roleLabel(choice))) },
                        trailingIcon = if (choice == role) {
                            { Icon(painterResource(R.drawable.lucide_check), null, Modifier.size(18.dp)) }
                        } else {
                            null
                        },
                        onClick = {
                            open = false
                            if (choice != role) onRole(choice)
                        },
                    )
                }
            }
            if (removeLabel != null) {
                DropdownMenuItem(
                    text = { Text(stringResource(removeLabel), color = MaterialTheme.colorScheme.error) },
                    onClick = {
                        open = false
                        onRemove()
                    },
                )
            }
        }
    }
}

// The workspace

@Composable
private fun GeneralAccessRow(sharing: SharingInfo, mayChange: Boolean, onChange: (GeneralAccess) -> Unit) {
    var open by remember { mutableStateOf(false) }
    val restricted = sharing.general == GeneralAccess.RESTRICTED
    val hint = when (sharing.general) {
        GeneralAccess.WORKSPACE_EDIT -> R.string.welddrive_share_workspace_edit_hint
        GeneralAccess.WORKSPACE_VIEW -> R.string.welddrive_share_workspace_view_hint
        GeneralAccess.RESTRICTED -> R.string.welddrive_share_restricted_hint
    }
    Box {
        SheetRow(
            stringResource(accessLabel(sharing.general)),
            "general-access",
            if (restricted) R.drawable.lucide_lock else R.drawable.lucide_users,
            enabled = mayChange,
            trailing = { if (mayChange) Icon(painterResource(R.drawable.lucide_chevron_down), null, Modifier.size(18.dp)) },
        ) { open = true }
        DropdownMenu(open, { open = false }) {
            GeneralAccess.entries.forEach { access ->
                DropdownMenuItem(
                    text = { Text(stringResource(accessLabel(access))) },
                    trailingIcon = if (access == sharing.general) {
                        { Icon(painterResource(R.drawable.lucide_check), null, Modifier.size(18.dp)) }
                    } else {
                        null
                    },
                    onClick = {
                        open = false
                        if (access != sharing.general) onChange(access)
                    },
                )
            }
        }
    }
    Hint(stringResource(hint))
    if (sharing.limitedByFolder) Hint(stringResource(R.string.welddrive_share_restricted_by_folder))
}

// The public link

@Composable
private fun SwitchRow(label: String, hint: String?, checked: Boolean, tag: String, enabled: Boolean = true, onChange: (Boolean) -> Unit) {
    Row(
        Modifier
            .fillMaxWidth()
            .toggleable(checked, enabled = enabled, role = Role.Switch, onValueChange = onChange)
            .padding(horizontal = Tokens.Spacing.l, vertical = Tokens.Spacing.s)
            .tagged(tag),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.m),
    ) {
        Column(Modifier.weight(1f)) {
            Text(label, style = MaterialTheme.typography.bodyLarge)
            if (hint != null) Text(hint, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        Switch(checked, onCheckedChange = null, enabled = enabled)
    }
}

@Composable
private fun PublicLinkSection(drive: Drive, file: DriveFile, state: PublicLinkState, onLink: (PublicLinkState) -> Unit) {
    val link = state.link
    if (link == null && !(state.allowed && state.configured)) {
        Hint(stringResource(if (state.configured) R.string.welddrive_public_link_not_allowed else R.string.welddrive_public_link_not_configured))
        return
    }
    var busy by remember { mutableStateOf(false) }

    fun change(done: Int, action: suspend () -> PublicLinkInfo?) {
        if (busy) return
        busy = true
        drive.attempt(R.string.welddrive_public_link_failed) {
            try {
                onLink(state.copy(link = action()))
                drive.say(done)
            } finally {
                busy = false
            }
        }
    }

    fun save(change: PublicLinkChange) = change(R.string.welddrive_public_link_updated) { drive.repository.savePublicLink(file.id, change) }

    SwitchRow(
        stringResource(R.string.welddrive_public_link_title),
        stringResource(if (link == null) R.string.welddrive_public_link_description else R.string.welddrive_public_link_description_on),
        link != null,
        "public-link",
        enabled = !busy,
    ) { on ->
        if (on) {
            change(R.string.welddrive_public_link_created) { drive.repository.savePublicLink(file.id, PublicLinkChange()) }
        } else {
            change(R.string.welddrive_public_link_removed) {
                drive.repository.deletePublicLink(file.id)
                null
            }
        }
    }
    if (link == null) return
    if (!state.allowed) Hint(stringResource(R.string.welddrive_public_link_not_allowed))
    link.token?.let { token ->
        OutlinedButton(
            { drive.copy(DriveLogic.publicLink(drive.env.serverOrigin, token)) },
            Modifier.fillMaxWidth().padding(horizontal = Tokens.Spacing.l, vertical = Tokens.Spacing.s).tagged("copy-public-link"),
        ) {
            Icon(painterResource(R.drawable.lucide_link), null, Modifier.padding(end = Tokens.Spacing.s).size(16.dp))
            Text(stringResource(R.string.welddrive_public_link_copy))
        }
    }
    if (link.expired) {
        link.expiresAt?.let { Hint(stringResource(R.string.welddrive_public_link_expired_note, WeldDate.date(dayOf(it)))) }
    }
    PasswordRow(link, ::save)
    ExpiryRow(link, ::save)
    SwitchRow(
        stringResource(R.string.welddrive_public_link_allow_download),
        stringResource(R.string.welddrive_public_link_allow_download_hint),
        link.allowDownload,
        "public-link-download",
        enabled = !busy,
    ) { save(PublicLinkChange(allowDownload = it)) }
    HorizontalDivider(Modifier.padding(vertical = Tokens.Spacing.s), color = MaterialTheme.colorScheme.outlineVariant)
    StatRow(R.string.welddrive_public_link_views, link.views.toString())
    StatRow(R.string.welddrive_public_link_downloads, link.downloads.toString())
    StatRow(R.string.welddrive_public_link_last_opened, link.lastViewedAt?.let { WeldDate.dateTime(it) } ?: stringResource(R.string.welddrive_public_link_not_opened))
}

private fun dayOf(at: Instant): LocalDate = at.atZone(ZoneId.systemDefault()).toLocalDate()

@Composable
private fun StatRow(label: Int, value: String) {
    Row(Modifier.fillMaxWidth().padding(horizontal = Tokens.Spacing.l, vertical = 6.dp)) {
        Text(stringResource(label), style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.weight(1f))
        Text(value, style = MaterialTheme.typography.bodyMedium)
    }
}

/** A setting of the link: what it is, what it is now, and what to do about it. */
@Composable
private fun LinkSetting(title: String, value: String, actions: @Composable () -> Unit) {
    Column(Modifier.fillMaxWidth().padding(horizontal = Tokens.Spacing.l).padding(top = Tokens.Spacing.s)) {
        Text(title, style = MaterialTheme.typography.bodyLarge)
        Text(value, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        Row { actions() }
    }
}

@Composable
private fun PasswordRow(link: PublicLinkInfo, onSave: (PublicLinkChange) -> Unit) {
    var editing by remember { mutableStateOf(false) }
    LinkSetting(
        stringResource(R.string.welddrive_public_link_password),
        stringResource(if (link.hasPassword) R.string.welddrive_public_link_password_on else R.string.welddrive_public_link_password_off),
    ) {
        TextButton({ editing = true }, Modifier.tagged("public-link-password")) {
            Text(stringResource(if (link.hasPassword) R.string.welddrive_public_link_change_password else R.string.welddrive_public_link_add_password))
        }
        if (link.hasPassword) {
            TextButton({ onSave(PublicLinkChange(password = "")) }) { Text(stringResource(R.string.welddrive_public_link_remove_password)) }
        }
    }
    if (!editing) return
    var password by remember { mutableStateOf("") }
    val short = password.isNotEmpty() && password.length < DriveLogic.PASSWORD_MIN
    DriveDialog(
        stringResource(if (link.hasPassword) R.string.welddrive_public_link_new_password else R.string.welddrive_public_link_password),
        stringResource(org.weldsuite.core.R.string.core_common_save),
        onDismiss = { editing = false },
        onConfirm = {
            editing = false
            onSave(PublicLinkChange(password = password))
        },
        enabled = password.length >= DriveLogic.PASSWORD_MIN,
    ) {
        OutlinedTextField(
            password,
            { password = it.take(DriveLogic.PASSWORD_MAX) },
            singleLine = true,
            isError = short,
            visualTransformation = PasswordVisualTransformation(),
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
            supportingText = {
                val text = if (short) R.string.welddrive_public_link_password_too_short else R.string.welddrive_public_link_password_hint
                Text(stringResource(text, DriveLogic.PASSWORD_MIN))
            },
            modifier = Modifier.fillMaxWidth().tagged("password-field"),
        )
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun ExpiryRow(link: PublicLinkInfo, onSave: (PublicLinkChange) -> Unit) {
    var picking by remember { mutableStateOf(false) }
    val day = link.expiresAt?.let(::dayOf)
    LinkSetting(
        stringResource(R.string.welddrive_public_link_expires),
        stringResource(if (day == null) R.string.welddrive_public_link_never_expires else R.string.welddrive_public_link_expires_hint),
    ) {
        TextButton({ picking = true }, Modifier.tagged("public-link-expiry")) {
            Text(day?.let { WeldDate.date(it) } ?: stringResource(R.string.welddrive_public_link_never))
        }
        if (day != null) {
            TextButton({ onSave(PublicLinkChange(neverExpires = true)) }) { Text(stringResource(R.string.welddrive_public_link_remove_expiry)) }
        }
    }
    if (!picking) return
    // Material's picker counts its days in UTC.
    val today = remember { LocalDate.now() }
    val picker = rememberDatePickerState(
        initialSelectedDateMillis = (day?.takeIf { it >= today } ?: today.plusDays(7)).atStartOfDay(ZoneOffset.UTC).toInstant().toEpochMilli(),
        selectableDates = object : SelectableDates {
            override fun isSelectableDate(utcTimeMillis: Long): Boolean = pickedDay(utcTimeMillis) >= today

            override fun isSelectableYear(year: Int): Boolean = year >= today.year
        },
    )
    DatePickerDialog(
        onDismissRequest = { picking = false },
        confirmButton = {
            TextButton(
                onClick = {
                    picking = false
                    picker.selectedDateMillis?.let { onSave(PublicLinkChange(expiresAt = DriveLogic.endOfDay(pickedDay(it)))) }
                },
                enabled = picker.selectedDateMillis != null,
            ) { Text(stringResource(org.weldsuite.core.R.string.core_common_save)) }
        },
        dismissButton = {
            TextButton({ picking = false }) { Text(stringResource(org.weldsuite.core.R.string.core_common_cancel)) }
        },
    ) { DatePicker(picker) }
}

private fun pickedDay(millis: Long): LocalDate = Instant.ofEpochMilli(millis).atZone(ZoneOffset.UTC).toLocalDate()
