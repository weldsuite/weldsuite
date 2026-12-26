package com.weldsuite.weldpass.ui

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.DpOffset
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.weldsuite.weldpass.NewItem
import com.weldsuite.weldpass.PassLogic
import com.weldsuite.weldpass.PassRepository
import com.weldsuite.weldpass.R
import kotlinx.coroutines.launch
import org.weldsuite.api.weldpass.models.Item
import org.weldsuite.core.AppEnvironment
import org.weldsuite.core.api.ApiException
import org.weldsuite.ui.CenteredProgress
import org.weldsuite.ui.Tokens
import org.weldsuite.ui.combinedClickable
import org.weldsuite.ui.tagged

/** Every item the person can open, across vaults: the platform's Passwords page. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ItemsScreen(
    env: AppEnvironment,
    repository: PassRepository,
    header: HeaderActions,
    onOpen: (vaultId: String, itemId: String) -> Unit,
    onEdit: (vaultId: String, itemId: String) -> Unit,
    add: (NewItem) -> Unit,
) {
    var type by rememberTypeFilter()
    Scaffold(
        topBar = { TabHeader(header) { TypeFilterButton(type) { type = it } } },
        floatingActionButton = { AddButton(add, "add-item") },
        contentWindowInsets = WindowInsets(0, 0, 0, 0),
    ) { padding ->
        val offline by repository.offline.snapshot.collectAsStateWithLifecycle()
        val vaults by repository.vaults.collectAsStateWithLifecycle()
        val copy = offline.readable
        val canAdd = vaults.data.orEmpty().any(PassLogic::canEditVault)
        ItemList(
            env = env,
            repository = repository,
            vaultId = null,
            type = type,
            emptyTitle = stringResource(R.string.weldpass_items_empty),
            emptyDescription = stringResource(R.string.weldpass_items_empty_description),
            onOpen = onOpen,
            onEdit = onEdit,
            add = if (canAdd) add else null,
            modifier = Modifier.padding(padding),
            header = if (offline.offline && copy != null) {
                {
                    Row(
                        Modifier.fillMaxWidth().padding(vertical = Tokens.Spacing.xs).tagged("offline-banner"),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.s),
                    ) {
                        Icon(
                            painterResource(R.drawable.lucide_cloud_off),
                            contentDescription = null,
                            tint = MaterialTheme.colorScheme.onSurfaceVariant,
                            modifier = Modifier.size(16.dp),
                        )
                        Text(
                            stringResource(R.string.weldpass_items_offline_banner, formatWhen(copy.syncedAt)),
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                }
            } else {
                null
            },
        )
    }
}

/**
 * A list of items: all of them grouped by vault, one vault's, or what a
 * search finds. The words and the type filter run on the phone over what a
 * list carries (titles, usernames, sites), never a secret, so a keystroke
 * costs no request.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ItemList(
    env: AppEnvironment,
    repository: PassRepository,
    vaultId: String?,
    /** The type shown; null for everything. */
    type: Item.Type?,
    onOpen: (vaultId: String, itemId: String) -> Unit,
    onEdit: (vaultId: String, itemId: String) -> Unit,
    modifier: Modifier = Modifier,
    /** The words looked for; null outside the search. */
    query: String? = null,
    emptyTitle: String = stringResource(R.string.weldpass_items_empty),
    emptyDescription: String = stringResource(R.string.weldpass_items_empty_description),
    add: ((NewItem) -> Unit)? = null,
    header: (@Composable () -> Unit)? = null,
) {
    val state by repository.items.collectAsStateWithLifecycle()
    val vaults by repository.vaults.collectAsStateWithLifecycle()
    val scope = rememberCoroutineScope()
    val visible = remember(state.data, query, type, vaultId) {
        PassLogic.filterItems(state.data.orEmpty(), query.orEmpty(), type, vaultId)
    }
    // All items are grouped by vault, as on the platform; inside a vault they aren't.
    val groups = remember(visible, vaults.data, vaultId) {
        val known = vaults.data
        if (vaultId != null || known == null) listOf(null to visible) else PassLogic.groupByVault(visible, known)
    }
    val filtering = query != null || type != null
    val context = LocalContext.current
    val notify = LocalNotify.current
    val copier = rememberItemCopier(env, repository)
    // The item a held row's menu asks to delete.
    var doomed by remember { mutableStateOf<Item?>(null) }
    fun vaultOf(item: Item) = vaults.data?.firstOrNull { it.id == item.vaultId }

    PullToRefreshBox(
        isRefreshing = state.loading && state.data != null,
        onRefresh = { scope.launch { repository.refresh() } },
        modifier = modifier.fillMaxSize(),
    ) {
        // Room for the add button over the last row.
        LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 96.dp)) {
            if (header != null) {
                item { Box(Modifier.padding(horizontal = Tokens.Spacing.l).padding(bottom = Tokens.Spacing.m)) { header() } }
            }
            when {
                state.data == null && state.error == null -> item { CenteredProgress(Modifier.padding(top = 48.dp)) }
                state.data == null -> item {
                    EmptyMessage(
                        icon = R.drawable.lucide_triangle_alert,
                        title = stringResource(passErrorMessage(state.error)),
                        action = stringResource(R.string.weldpass_common_try_again) to { scope.launch { repository.refresh() }; Unit },
                        actionTag = "retry",
                    )
                }
                visible.isEmpty() && filtering -> item {
                    EmptyMessage(
                        icon = R.drawable.lucide_search_x,
                        title = stringResource(R.string.weldpass_items_no_matches),
                        description = stringResource(R.string.weldpass_items_no_matches_description),
                    )
                }
                visible.isEmpty() -> item {
                    EmptyMessage(
                        icon = R.drawable.lucide_lock_keyhole,
                        title = emptyTitle,
                        description = emptyDescription,
                        add = add,
                    )
                }
                else -> groupedRows(groups) { item, last ->
                    val writable = PassLogic.canEditVault(vaultOf(item))
                    ItemRow(
                        item = item,
                        last = last,
                        copies = { copier.actions(item, scope) },
                        onEdit = if (writable) ({ onEdit(item.vaultId, item.id) }) else null,
                        onDelete = if (writable) ({ doomed = item }) else null,
                        onClick = { onOpen(item.vaultId, item.id) },
                    )
                }
            }
        }
    }

    doomed?.let { item ->
        DeleteItemDialog(
            item,
            vaultOf(item),
            onDismiss = { doomed = null },
            onConfirm = {
                doomed = null
                scope.launch {
                    try {
                        repository.delete(item.vaultId, item.id)
                        notify(context.getString(R.string.weldpass_item_deleted))
                    } catch (error: ApiException) {
                        notify(context.getString(passErrorMessage(error)))
                    }
                }
            },
        )
    }
}

/** The rows, under a header per vault when there is more than the one group of a vault's own list. */
@OptIn(ExperimentalFoundationApi::class)
private fun LazyListScope.groupedRows(
    groups: List<Pair<org.weldsuite.api.weldpass.models.Vault?, List<Item>>>,
    row: @Composable (item: Item, last: Boolean) -> Unit,
) {
    groups.forEach { (vault, rows) ->
        if (vault != null) {
            stickyHeader(key = "group-${vault.id}") { GroupHeader(vaultLabel(vault), rows.size, vault) }
        }
        items(rows, key = { it.id }) { item -> row(item, item == rows.last()) }
    }
}

/**
 * One item: its logo or coloured tile, the title with a green shield when it
 * has a 2FA code, and the username and site under it. A tap opens it; holding
 * it shows what the ⋮ menu on its page has.
 */
@Composable
private fun ItemRow(
    item: Item,
    last: Boolean,
    copies: () -> List<MenuAction>,
    onEdit: (() -> Unit)?,
    onDelete: (() -> Unit)?,
    onClick: () -> Unit,
) {
    var menu by remember { mutableStateOf(false) }
    val supporting = listOfNotNull(item.subtitle, item.host).filter { it.isNotBlank() }.joinToString(" · ")
    Column {
        Row(
            Modifier
                .fillMaxWidth()
                .background(if (menu) Tokens.Palette.muted.current() else Color.Transparent)
                .combinedClickable(
                    onLongClickLabel = stringResource(R.string.weldpass_item_more_actions),
                    onLongClick = { menu = true },
                    onClick = onClick,
                )
                .padding(horizontal = Tokens.Spacing.l, vertical = RowPadding)
                .tagged("item-${item.title}"),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.m),
        ) {
            ItemMark(item.type, item.title, item.host)
            Column(Modifier.weight(1f)) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text(
                        item.title,
                        style = rowTitleStyle(),
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.weight(1f, fill = false),
                    )
                    if (item.hasTotp) {
                        Icon(
                            painterResource(R.drawable.lucide_shield_check),
                            contentDescription = stringResource(R.string.weldpass_items_has_totp),
                            tint = Tokens.Status.success.current(),
                            modifier = Modifier.size(14.dp),
                        )
                    }
                }
                if (supporting.isNotEmpty()) {
                    Text(
                        supporting,
                        style = secondaryTextStyle(),
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
            }
        }
        Box {
            ItemDropdown(menu, onDismiss = { menu = false }, if (menu) copies() else emptyList(), onEdit, onDelete, DpOffset(Tokens.Spacing.l, 0.dp))
        }
        if (!last) RowDivider()
    }
}
