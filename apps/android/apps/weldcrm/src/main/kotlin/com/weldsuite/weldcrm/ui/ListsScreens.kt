package com.weldsuite.weldcrm.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.Business
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.MoreHoriz
import androidx.compose.material.icons.outlined.Person
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.weldsuite.weldcrm.CrmList
import com.weldsuite.weldcrm.CrmRepository
import com.weldsuite.weldcrm.CrmRoute
import com.weldsuite.weldcrm.ListMember
import com.weldsuite.weldcrm.R
import com.weldsuite.weldcrm.RecordKind
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import org.weldsuite.ui.Button
import org.weldsuite.ui.OutlinedButton
import org.weldsuite.ui.Tokens
import org.weldsuite.ui.tagged
import java.time.Instant

/** The list tile's colours, as the Expo app's (indigo). */
private val LIST_TILE_BACKGROUND = Color(0xFFE0E7FF)
private val LIST_TILE_ICON = Color(0xFF4F46E5)

/** A list's kind filter: all lists, or company or person lists. */
private const val KIND_ALL = "all"

@Composable
private fun memberCountText(kind: RecordKind, count: Int): String = pluralStringResource(
    if (kind == RecordKind.COMPANY) R.plurals.weldcrm_lists_member_count_company else R.plurals.weldcrm_lists_member_count_person,
    count,
    count,
)

/** A list's icon in an indigo tile: a building for companies, a person (round) for people. */
@Composable
private fun ListTile(kind: RecordKind) {
    val shape = if (kind == RecordKind.PERSON) CircleShape else RoundedCornerShape(12.dp)
    Box(Modifier.size(38.dp).background(LIST_TILE_BACKGROUND, shape), contentAlignment = Alignment.Center) {
        Icon(if (kind == RecordKind.COMPANY) Icons.Outlined.Business else Icons.Outlined.Person, contentDescription = null, tint = LIST_TILE_ICON, modifier = Modifier.size(20.dp))
    }
}

/**
 * The lists (the Expo app's `app/lists/index.tsx`): search, a kind filter,
 * "New list" (a name and what it contains). A long press renames or
 * deletes a list.
 */
@Composable
fun ListsScreen(repository: CrmRepository, nav: CrmNav) {
    var kind by rememberSaveable { mutableStateOf(KIND_ALL) }
    var creating by remember { mutableStateOf(false) }
    var actionsFor by remember { mutableStateOf<CrmList?>(null) }
    var renaming by remember { mutableStateOf<CrmList?>(null) }
    var deleting by remember { mutableStateOf<CrmList?>(null) }
    val resources = LocalContext.current.resources
    val scope = rememberCoroutineScope()
    val lists = rememberPagedList(repository, kind) { search, cursor -> repository.lists(search, cursor, RecordKind.of(kind)) }

    fun open(list: CrmList) = nav.open(CrmRoute.ListDetail(list.id, list.name, list.kind))

    val filtered = lists.searchText.isNotBlank() || kind != KIND_ALL
    Page(
        title = stringResource(R.string.weldcrm_lists_title),
        refreshing = lists.state.refreshing,
        onRefresh = lists::refresh,
        onBack = nav.back,
        actions = {
            IconButton(onClick = { creating = true }, modifier = Modifier.tagged("list-new")) {
                Icon(Icons.Outlined.Add, contentDescription = stringResource(R.string.weldcrm_lists_add))
            }
        },
        header = {
            SearchField(value = lists.searchText, onChange = lists::setSearch, placeholder = stringResource(R.string.weldcrm_lists_search_placeholder), tag = "lists-search")
            FilterChips(
                options = listOf(
                    KIND_ALL to stringResource(R.string.weldcrm_lists_filter_all),
                    RecordKind.COMPANY.value to stringResource(R.string.weldcrm_lists_kind_company),
                    RecordKind.PERSON.value to stringResource(R.string.weldcrm_lists_kind_person),
                ),
                selected = kind,
                onSelect = { kind = it },
                tagPrefix = "lists-filter",
            )
        },
    ) {
        paged(
            list = lists,
            key = { it.id },
            emptyTitle = resources.getString(if (filtered) R.string.weldcrm_lists_empty_filtered else R.string.weldcrm_lists_empty),
            emptyDescription = if (filtered) null else resources.getString(R.string.weldcrm_lists_empty_hint),
        ) { list ->
            val count = memberCountText(list.kind, list.memberCount)
            RecordRow(
                title = list.name,
                subtitle = list.description?.let { "$count · $it" } ?: count,
                leading = { ListTile(list.kind) },
                tag = "list-row",
                onLongClick = { actionsFor = list },
                onClick = { open(list) },
            )
        }
    }

    if (creating) {
        NewListDialog(
            repository = repository,
            onDismiss = { creating = false },
            onCreated = { list ->
                creating = false
                nav.notify(resources.getString(R.string.weldcrm_lists_created_toast))
                open(list)
            },
        )
    }
    actionsFor?.let { list ->
        ActionSheet(
            title = list.name,
            actions = listOf(
                SheetAction(stringResource(R.string.weldcrm_lists_rename), "list-rename") { renaming = list },
                SheetAction(stringResource(R.string.weldcrm_lists_delete_list), "list-delete", destructive = true) { deleting = list },
            ),
            onDismiss = { actionsFor = null },
        )
    }
    renaming?.let { list ->
        TextPromptDialog(
            title = stringResource(R.string.weldcrm_lists_rename_title),
            label = stringResource(R.string.weldcrm_lists_name_label),
            initial = list.name,
            placeholder = null,
            confirm = stringResource(R.string.weldcrm_common_save),
            onConfirm = { name ->
                renaming = null
                scope.launch {
                    attemptCall { repository.renameList(list.id, name) }
                        .onSuccess { nav.notify(resources.getString(R.string.weldcrm_lists_renamed_toast)) }
                        .onFailure { nav.notify(resources.getString(R.string.weldcrm_lists_rename_failed)) }
                }
            },
            onDismiss = { renaming = null },
        )
    }
    deleting?.let { list ->
        ConfirmDialog(
            title = stringResource(R.string.weldcrm_lists_delete_title),
            message = stringResource(R.string.weldcrm_lists_delete_message, list.name),
            confirm = stringResource(R.string.weldcrm_common_delete),
            destructive = true,
            onConfirm = {
                deleting = null
                scope.launch {
                    attemptCall { repository.deleteList(list.id) }
                        .onSuccess {
                            lists.remove { it.id == list.id }
                            nav.notify(resources.getString(R.string.weldcrm_lists_deleted_toast))
                        }
                        .onFailure { nav.notify(resources.getString(R.string.weldcrm_lists_delete_failed)) }
                }
            },
            onDismiss = { deleting = null },
        )
    }
}

/** A name and kind for a new list; the kind is fixed once the list exists. */
@Composable
private fun NewListDialog(repository: CrmRepository, onDismiss: () -> Unit, onCreated: (CrmList) -> Unit) {
    var name by remember { mutableStateOf("") }
    var kind by remember { mutableStateOf(RecordKind.COMPANY) }
    var error by remember { mutableStateOf<String?>(null) }
    var saving by remember { mutableStateOf(false) }
    val resources = LocalContext.current.resources
    val scope = rememberCoroutineScope()
    val nameLabel = stringResource(R.string.weldcrm_lists_name_label)
    val failed = stringResource(R.string.weldcrm_lists_create_failed)
    var failure by remember { mutableStateOf<String?>(null) }

    fun submit() {
        if (saving) return
        if (name.isBlank()) {
            error = resources.getString(R.string.weldcrm_validation_required, nameLabel)
            return
        }
        saving = true
        failure = null
        scope.launch {
            attemptCall { repository.createList(name.take(255), kind) }
                .onSuccess(onCreated)
                .onFailure { failure = failed }
            saving = false
        }
    }

    AlertDialog(
        onDismissRequest = { if (!saving) onDismiss() },
        title = { Text(stringResource(R.string.weldcrm_lists_create_title), style = MaterialTheme.typography.titleMedium) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(Tokens.Spacing.xs)) {
                FormField(
                    label = nameLabel,
                    value = name,
                    onChange = {
                        name = it
                        error = null
                    },
                    placeholder = stringResource(R.string.weldcrm_lists_name_placeholder),
                    required = true,
                    error = error,
                    tag = "list-name",
                )
                FieldLabel(stringResource(R.string.weldcrm_lists_kind_label))
                ChipChoices(
                    options = listOf(
                        RecordKind.COMPANY to stringResource(R.string.weldcrm_lists_kind_company),
                        RecordKind.PERSON to stringResource(R.string.weldcrm_lists_kind_person),
                    ),
                    selected = kind,
                    onSelect = { kind = it },
                    tagPrefix = "list-kind",
                )
                Text(stringResource(R.string.weldcrm_lists_kind_hint), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                failure?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.error) }
            }
        },
        confirmButton = {
            Button(onClick = ::submit, enabled = !saving, modifier = Modifier.tagged("confirm")) {
                if (saving) CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp, color = MaterialTheme.colorScheme.onPrimary) else Text(stringResource(R.string.weldcrm_common_create))
            }
        },
        dismissButton = {
            OutlinedButton(onClick = onDismiss, enabled = !saving, modifier = Modifier.tagged("cancel")) { Text(stringResource(R.string.weldcrm_common_cancel)) }
        },
    )
}

/** A list with its members. */
private data class ListWithMembers(val list: CrmList, val members: List<ListMember>)

private suspend fun loadListDetail(repository: CrmRepository, id: String, kindHint: RecordKind?): ListWithMembers = coroutineScope {
    // A list's kind never changes, so a hint from the previous screen lets both requests go out together.
    val listCall = async { repository.list(id) }
    val hinted = kindHint?.let { kind -> async { repository.listMembers(id, kind) } }
    val list = listCall.await()
    val members = if (hinted != null && kindHint == list.kind) hinted.await() else repository.listMembers(id, list.kind)
    ListWithMembers(list, members)
}

/**
 * A list (the Expo app's `app/lists/[id].tsx`): its members (tap one to
 * open it, × to take it out), "Add to list" through the company or person
 * picker, and rename or delete the list.
 */
@Composable
fun ListDetailScreen(repository: CrmRepository, id: String, name: String?, kind: RecordKind?, nav: CrmNav) {
    val loader = rememberLoader(repository, id) { loadListDetail(repository, id, kind) }
    val resources = LocalContext.current.resources
    val scope = rememberCoroutineScope()
    var picking by remember { mutableStateOf(false) }
    var menuOpen by remember { mutableStateOf(false) }
    var renaming by remember { mutableStateOf(false) }
    var confirmDelete by remember { mutableStateOf(false) }
    var removing by remember { mutableStateOf<ListMember?>(null) }
    var adding by remember { mutableStateOf(false) }

    val detail = loader.state.data
    val listKind = detail?.list?.kind ?: kind ?: RecordKind.COMPANY
    val title = detail?.list?.name ?: name ?: stringResource(R.string.weldcrm_lists_title)

    LaunchedEffect(loader.state.error) {
        if (loader.state.error != null) {
            nav.notify(resources.getString(if (detail != null) R.string.weldcrm_lists_members_load_failed else R.string.weldcrm_lists_not_found))
        }
    }

    fun addMember(picked: PickedRecord) {
        if (adding) return
        adding = true
        val memberName = picked.ref.name.orEmpty()
        scope.launch {
            attemptCall { repository.addListMembers(id, listOf(picked.ref.id)) }
                .onSuccess { added ->
                    if (added == 0) {
                        nav.notify(resources.getString(R.string.weldcrm_lists_already_in_list, memberName))
                    } else {
                        loader.state.data?.let { current ->
                            val member = ListMember(
                                id = picked.ref.id,
                                memberId = "",
                                kind = picked.ref.kind,
                                name = memberName,
                                subtitle = picked.subtitle,
                                email = picked.email,
                                addedAt = Instant.now().toString(),
                            )
                            loader.set(current.copy(members = listOf(member) + current.members.filter { it.id != member.id }))
                        }
                        nav.notify(resources.getString(R.string.weldcrm_lists_added_toast, memberName))
                    }
                }
                .onFailure { nav.notify(resources.getString(R.string.weldcrm_lists_add_failed)) }
            adding = false
        }
    }

    Page(
        title = title,
        refreshing = loader.refreshing,
        onRefresh = loader::refresh,
        onBack = nav.back,
        actions = {
            if (detail != null) {
                IconButton(onClick = { picking = true }, modifier = Modifier.tagged("list-add-member")) {
                    Icon(Icons.Outlined.Add, contentDescription = stringResource(R.string.weldcrm_lists_add_member))
                }
                IconButton(onClick = { menuOpen = true }, modifier = Modifier.tagged("list-actions")) {
                    Icon(Icons.Outlined.MoreHoriz, contentDescription = stringResource(R.string.weldcrm_lists_actions_for, title))
                }
            }
        },
        header = {
            if (detail != null) {
                Column(Modifier.fillMaxWidth().padding(horizontal = Tokens.Spacing.l, vertical = Tokens.Spacing.m).tagged("list-summary")) {
                    Text(memberCountText(listKind, detail.members.size), style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold)
                    detail.list.description?.let {
                        Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(top = 2.dp))
                    }
                }
                HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
            }
        },
    ) {
        query(loader.state, loader::retry) { data ->
            if (data.members.isEmpty()) {
                empty(
                    resources.getString(if (listKind == RecordKind.COMPANY) R.string.weldcrm_lists_empty_members_company else R.string.weldcrm_lists_empty_members_person),
                    resources.getString(R.string.weldcrm_lists_empty_members_hint),
                )
            } else {
                items(data.members, key = { it.id }) { member ->
                    RecordRow(
                        title = member.name,
                        subtitle = member.subtitle,
                        leading = { InitialsTile(member.name, round = member.kind == RecordKind.PERSON) },
                        trailing = {
                            IconButton(onClick = { removing = member }, modifier = Modifier.size(32.dp).tagged("list-member-remove")) {
                                Icon(
                                    Icons.Outlined.Close,
                                    contentDescription = stringResource(R.string.weldcrm_lists_remove_member, member.name),
                                    tint = MaterialTheme.colorScheme.onSurfaceVariant,
                                    modifier = Modifier.size(18.dp),
                                )
                            }
                        },
                        tag = "list-member-row",
                        onClick = {
                            nav.open(if (member.kind == RecordKind.COMPANY) CrmRoute.Company(member.id, member.name) else CrmRoute.Person(member.id, member.name))
                        },
                    )
                }
            }
        }
    }

    if (picking && detail != null) {
        RecordPickerSheet(
            repository = repository,
            kind = listKind,
            excludeIds = detail.members.map { it.id }.toSet(),
            onSelect = { picked ->
                picking = false
                addMember(picked)
            },
            onDismiss = { picking = false },
        )
    }
    if (menuOpen) {
        ActionSheet(
            title = title,
            actions = listOf(
                SheetAction(stringResource(R.string.weldcrm_lists_rename), "list-rename") { renaming = true },
                SheetAction(stringResource(R.string.weldcrm_lists_delete_list), "list-delete", destructive = true) { confirmDelete = true },
            ),
            onDismiss = { menuOpen = false },
        )
    }
    if (renaming && detail != null) {
        TextPromptDialog(
            title = stringResource(R.string.weldcrm_lists_rename_title),
            label = stringResource(R.string.weldcrm_lists_name_label),
            initial = detail.list.name,
            placeholder = null,
            confirm = stringResource(R.string.weldcrm_common_save),
            onConfirm = { newName ->
                renaming = false
                scope.launch {
                    attemptCall { repository.renameList(id, newName) }
                        .onSuccess { renamed ->
                            loader.state.data?.let { current -> loader.set(current.copy(list = current.list.copy(name = renamed.name, updatedAt = renamed.updatedAt))) }
                            nav.notify(resources.getString(R.string.weldcrm_lists_renamed_toast))
                        }
                        .onFailure { nav.notify(resources.getString(R.string.weldcrm_lists_rename_failed)) }
                }
            },
            onDismiss = { renaming = false },
        )
    }
    if (confirmDelete) {
        ConfirmDialog(
            title = stringResource(R.string.weldcrm_lists_delete_title),
            message = stringResource(R.string.weldcrm_lists_delete_message, title),
            confirm = stringResource(R.string.weldcrm_common_delete),
            destructive = true,
            onConfirm = {
                confirmDelete = false
                scope.launch {
                    attemptCall { repository.deleteList(id) }
                        .onSuccess {
                            nav.notify(resources.getString(R.string.weldcrm_lists_deleted_toast))
                            nav.back()
                        }
                        .onFailure { nav.notify(resources.getString(R.string.weldcrm_lists_delete_failed)) }
                }
            },
            onDismiss = { confirmDelete = false },
        )
    }
    removing?.let { member ->
        ConfirmDialog(
            title = stringResource(R.string.weldcrm_lists_remove_title),
            message = stringResource(R.string.weldcrm_lists_remove_message, member.name),
            confirm = stringResource(R.string.weldcrm_common_delete),
            destructive = true,
            onConfirm = {
                removing = null
                scope.launch {
                    attemptCall { repository.removeListMember(id, member.id) }
                        .onSuccess {
                            loader.state.data?.let { current -> loader.set(current.copy(members = current.members.filter { it.id != member.id })) }
                            nav.notify(resources.getString(R.string.weldcrm_lists_removed_toast))
                        }
                        .onFailure { nav.notify(resources.getString(R.string.weldcrm_lists_remove_failed)) }
                }
            },
            onDismiss = { removing = null },
        )
    }
}
