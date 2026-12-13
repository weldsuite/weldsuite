package com.weldsuite.weldmail.ui

import androidx.compose.animation.core.Animatable
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.draggable
import androidx.compose.foundation.gestures.rememberDraggableState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.AccessTime
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.Archive
import androidx.compose.material.icons.outlined.Delete
import androidx.compose.material.icons.outlined.Drafts
import androidx.compose.material.icons.outlined.ExpandLess
import androidx.compose.material.icons.outlined.ExpandMore
import androidx.compose.material.icons.outlined.Inbox
import androidx.compose.material.icons.outlined.Mail
import androidx.compose.material.icons.outlined.PushPin
import androidx.compose.material.icons.outlined.Settings
import androidx.compose.material.icons.outlined.Unsubscribe
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DrawerValue
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalDrawerSheet
import androidx.compose.material3.ModalNavigationDrawer
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.material3.rememberDrawerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.weldsuite.weldmail.DateGroup
import com.weldsuite.weldmail.InboxFilter
import com.weldsuite.weldmail.MailAccount
import com.weldsuite.weldmail.MailLogic
import com.weldsuite.weldmail.MailMessage
import com.weldsuite.weldmail.MailStore
import com.weldsuite.weldmail.Mailbox
import com.weldsuite.weldmail.R
import com.weldsuite.weldmail.SystemLabel
import kotlin.math.roundToInt
import kotlinx.coroutines.launch
import org.weldsuite.core.SessionState
import org.weldsuite.core.apiErrorMessage
import org.weldsuite.ui.Avatar
import org.weldsuite.ui.ExtendedFloatingActionButton
import org.weldsuite.ui.Tokens
import org.weldsuite.ui.tagged

/** The inbox: a folder of one mailbox or of all of them, with the mailbox menu in a drawer. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun InboxScreen(
    store: MailStore,
    session: SessionState.Ready,
    onOpen: (String) -> Unit,
    onCompose: () -> Unit,
    onSearch: () -> Unit,
    onSettings: () -> Unit,
    onSubscriptions: () -> Unit,
    onAddAccount: () -> Unit,
    onSwitchWorkspace: (String) -> Unit,
    aiAvailable: Boolean,
) {
    val inbox by store.inbox.collectAsStateWithLifecycle()
    val label by store.label.collectAsStateWithLifecycle()
    val labels by store.labels.collectAsStateWithLifecycle()
    val online by store.connectivity.online.collectAsStateWithLifecycle()
    val accountsLoaded by store.accountsLoaded.collectAsStateWithLifecycle()
    val accounts by store.accounts.collectAsStateWithLifecycle()
    val mailbox by store.mailbox.collectAsStateWithLifecycle()
    val drawer = rememberDrawerState(DrawerValue.Closed)
    // ☰ and the avatar open the same drawer: the folders and labels, or the
    // mailboxes to switch between. Back to the folders once it has closed.
    var drawerPage by remember { mutableStateOf(DrawerPage.MAILBOXES) }
    LaunchedEffect(drawer.currentValue) {
        if (drawer.currentValue == DrawerValue.Closed) drawerPage = DrawerPage.MAILBOXES
    }
    val scope = rememberCoroutineScope()
    val notify = LocalNotify.current
    val context = LocalContext.current
    var filter by rememberSaveable { mutableStateOf(InboxFilter.ALL) }
    var snoozing by remember { mutableStateOf<MailMessage?>(null) }

    val visible = remember(inbox.messages, filter) { MailLogic.filter(inbox.messages, filter) }
    val sections = remember(visible) { MailLogic.sections(visible) }
    LaunchedEffect(sections) { store.visibleIds = sections.flatMap { section -> section.messages.map { it.id } } }
    val labelColors = remember(labels.custom) { labels.custom.associate { it.name to it.color } }
    val outgoing = MailLogic.isOutgoingFolder(label)

    val system = SystemLabel.of(label)
    val title = system?.let { stringResource(systemLabelName(it)) } ?: labels.custom.firstOrNull { it.slug == label }?.name ?: label

    ModalNavigationDrawer(
        drawerState = drawer,
        drawerContent = {
            when (drawerPage) {
                DrawerPage.MAILBOXES -> MailboxDrawer(
                    store = store,
                    onLabel = { slug ->
                        scope.launch { drawer.close() }
                        store.selectLabel(slug)
                    },
                    onSubscriptions = {
                        scope.launch { drawer.close() }
                        onSubscriptions()
                    },
                    aiAvailable = aiAvailable,
                )
                DrawerPage.ACCOUNTS -> AccountsDrawer(
                    workspace = session.workspace.name,
                    accounts = accounts,
                    mailbox = mailbox,
                    onMailbox = { next ->
                        scope.launch { drawer.close() }
                        store.selectMailbox(next)
                    },
                    onOtherWorkspace = { account ->
                        scope.launch { drawer.close() }
                        account.workspaceId?.let { workspace ->
                            store.preselect(workspace, account.id)
                            onSwitchWorkspace(workspace)
                        }
                    },
                    onAddAccount = {
                        scope.launch { drawer.close() }
                        onAddAccount()
                    },
                    onSettings = {
                        scope.launch { drawer.close() }
                        onSettings()
                    },
                )
            }
        },
    ) {
        Scaffold(
            topBar = {
                TopAppBar(
                    title = { Text(title, maxLines = 1, overflow = TextOverflow.Ellipsis) },
                    navigationIcon = {
                        IconButton(
                            onClick = {
                                drawerPage = DrawerPage.MAILBOXES
                                scope.launch { drawer.open() }
                            },
                            modifier = Modifier.tagged("open-mailboxes"),
                        ) {
                            // Three lines of different lengths, as on iOS.
                            Icon(painterResource(R.drawable.menu_staggered), contentDescription = stringResource(R.string.weldmail_inbox_open_mailboxes))
                        }
                    },
                    actions = {
                        IconButton(onClick = onSearch, modifier = Modifier.tagged("search-mail")) {
                            Icon(painterResource(R.drawable.lucide_search), contentDescription = stringResource(R.string.weldmail_inbox_search_mail))
                        }
                        // The signed-in person's avatar: the mailboxes to switch between,
                        // adding one, and settings, where their profile is, in the drawer.
                        val accountLabel = stringResource(org.weldsuite.core.R.string.core_settings_account)
                        IconButton(
                            onClick = {
                                drawerPage = DrawerPage.ACCOUNTS
                                scope.launch { drawer.open() }
                            },
                            modifier = Modifier.tagged("open-accounts").semantics { contentDescription = accountLabel },
                        ) {
                            // A little rounder than the platform's avatars, as on iOS.
                            Avatar(
                                name = session.person.name ?: session.person.email,
                                size = 32.dp,
                                modifier = Modifier.clip(RoundedCornerShape(percent = 40)),
                            )
                        }
                    },
                )
            },
            floatingActionButton = {
                ExtendedFloatingActionButton(
                    onClick = onCompose,
                    icon = { Icon(painterResource(R.drawable.lucide_square_pen), contentDescription = null) },
                    text = { Text(stringResource(R.string.weldmail_inbox_compose)) },
                    modifier = Modifier.height(ComposeButtonSize).tagged("compose"),
                    // The composer's tool pill: a light, see-through capsule (iOS has Liquid Glass here).
                    shape = RoundedCornerShape(percent = 50),
                    containerColor = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.9f),
                    contentColor = MaterialTheme.colorScheme.onSurface,
                )
            },
        ) { padding ->
            Column(Modifier.padding(padding).fillMaxSize()) {
                if (!online) OfflineBanner()
                // The quick filters stay above the list, as on iOS.
                ListControls(filter = filter, onFilter = { filter = it })
                PullToRefreshBox(
                    isRefreshing = inbox.refreshing,
                    onRefresh = { scope.launch { store.refresh(pullToRefresh = true) } },
                    modifier = Modifier.fillMaxSize(),
                ) {
                    val listState = rememberLazyListState()
                    val nearEnd by remember {
                        derivedStateOf {
                            val last = listState.layoutInfo.visibleItemsInfo.lastOrNull()?.index ?: 0
                            last >= listState.layoutInfo.totalItemsCount - 10
                        }
                    }
                    LaunchedEffect(nearEnd, inbox.cursor) { if (nearEnd && inbox.cursor != null) store.loadMore() }
                    LazyColumn(state = listState, modifier = Modifier.fillMaxSize().tagged("inbox-list")) {
                        when {
                            inbox.loading && inbox.messages.isEmpty() -> item("loading") {
                                Box(Modifier.fillMaxWidth().padding(48.dp), contentAlignment = Alignment.Center) {
                                    CircularProgressIndicator(Modifier.size(24.dp), strokeWidth = 2.dp)
                                }
                            }
                            accountsLoaded && accounts.none { it.inActiveWorkspace } && inbox.messages.isEmpty() -> item("no-mailbox") {
                                MailEmptyState(
                                    icon = Icons.Outlined.Mail,
                                    title = stringResource(R.string.weldmail_empty_no_mailbox_title),
                                    description = stringResource(R.string.weldmail_empty_no_mailbox_description),
                                )
                            }
                            sections.isEmpty() -> item("empty") {
                                val (emptyTitle, emptyDescription) = emptyText(system)
                                MailEmptyState(
                                    icon = emptyIcon(system),
                                    title = stringResource(emptyTitle),
                                    description = stringResource(emptyDescription),
                                )
                            }
                            else -> sections.forEachIndexed { index, section ->
                                // As on the platform, today's mail at the top of the list has no header.
                                if (index > 0 || section.group.kind != DateGroup.Kind.TODAY) {
                                    item("group-${section.group.kind}-${section.group.day}-${section.group.weeks}") {
                                        GroupHeader(groupTitle(section.group), section.messages.size)
                                    }
                                }
                                items(section.messages, key = { "message-${it.id}" }) { message ->
                                    SwipeableMessageRow(
                                        message = message,
                                        pinned = MailLogic.isPinned(message),
                                        outgoing = outgoing,
                                        labelColors = labelColors,
                                        onOpen = {
                                            if (!message.isRead) scope.launch { store.setRead(message.id, true) }
                                            onOpen(message.id)
                                        },
                                        onToggleRead = { scope.launch { store.setRead(message.id, !message.isRead) } },
                                        onPin = {
                                            scope.launch {
                                                try {
                                                    store.setPinned(message.id, message.labels, !MailLogic.isPinned(message))
                                                } catch (error: Exception) {
                                                    notify.show(context.getString(apiErrorMessage(error)))
                                                }
                                            }
                                        },
                                        onSnooze = { snoozing = message },
                                        onArchive = { scope.launch { store.archive(message.id) } },
                                        onDelete = { scope.launch { store.delete(message.id) } },
                                    )
                                }
                            }
                        }
                        if (inbox.loadingMore) {
                            item("more") {
                                Box(Modifier.fillMaxWidth().padding(Tokens.Spacing.l), contentAlignment = Alignment.Center) {
                                    CircularProgressIndicator(Modifier.size(20.dp), strokeWidth = 2.dp)
                                }
                            }
                        }
                        item("bottom") { FabClearance() }
                    }
                }
            }
        }
    }

    snoozing?.let { message ->
        SnoozeSheet(
            onDismiss = { snoozing = null },
            onChoose = { at ->
                snoozing = null
                scope.launch {
                    store.snooze(message, org.weldsuite.core.WeldDate.timestampString(at.toInstant()))
                    notify.show(
                        context.getString(R.string.weldmail_inbox_snoozed, momentText(at.toInstant())),
                        context.getString(R.string.weldmail_common_undo),
                    ) { scope.launch { store.unsnooze(message) } }
                }
            },
        )
    }
}

/** Above the list: the quick filters, as Proton Mail's category chips. Search is the button in the top bar. */
@Composable
private fun ListControls(filter: InboxFilter, onFilter: (InboxFilter) -> Unit) {
    LazyRow(
        horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.s),
        contentPadding = PaddingValues(horizontal = Tokens.Spacing.l, vertical = Tokens.Spacing.xs),
        modifier = Modifier.padding(bottom = Tokens.Spacing.s),
    ) {
        items(InboxFilter.entries) { option ->
            QuickFilter(
                text = stringResource(
                    when (option) {
                        InboxFilter.ALL -> R.string.weldmail_inbox_filter_all
                        InboxFilter.UNREAD -> R.string.weldmail_inbox_filter_unread
                        InboxFilter.STARRED -> R.string.weldmail_inbox_filter_starred
                        InboxFilter.ATTACHMENTS -> R.string.weldmail_inbox_filter_attachments
                    },
                ),
                icon = painterResource(
                    when (option) {
                        InboxFilter.ALL -> R.drawable.lucide_inbox
                        InboxFilter.UNREAD -> R.drawable.lucide_mail
                        InboxFilter.STARRED -> R.drawable.lucide_star
                        InboxFilter.ATTACHMENTS -> R.drawable.lucide_paperclip
                    },
                ),
                selected = filter == option,
                onClick = { onFilter(option) },
                modifier = Modifier.tagged("filter-${option.name.lowercase()}"),
            )
        }
    }
}

/** An action behind a row, revealed by a swipe. */
private data class SwipeAction(val label: String, val icon: ImageVector, val color: Color, val onClick: () -> Unit)

/**
 * A row whose actions sit behind it: a swipe to the right shows Read and
 * Pin, to the left Snooze, Archive and Delete, as in the Expo app. TalkBack
 * offers the same actions on the row.
 */
@Composable
private fun SwipeRow(leading: List<SwipeAction>, trailing: List<SwipeAction>, content: @Composable () -> Unit) {
    val width = 76.dp
    val density = LocalDensity.current
    val start = with(density) { (width * leading.size).toPx() }
    val end = with(density) { (width * trailing.size).toPx() }
    val offset = remember { Animatable(0f) }
    val scope = rememberCoroutineScope()
    fun close() = scope.launch { offset.animateTo(0f) }
    Box(
        Modifier
            .fillMaxWidth()
            .semantics {
                customActions = (leading + trailing).map { action ->
                    CustomAccessibilityAction(action.label) {
                        action.onClick()
                        true
                    }
                }
            },
    ) {
        Row(Modifier.matchParentSize()) {
            leading.forEach { action -> SwipeButton(action, width) { close(); action.onClick() } }
            Spacer(Modifier.weight(1f))
            trailing.forEach { action -> SwipeButton(action, width) { close(); action.onClick() } }
        }
        Box(
            Modifier
                .offset { IntOffset(offset.value.roundToInt(), 0) }
                .draggable(
                    orientation = Orientation.Horizontal,
                    state = rememberDraggableState { delta ->
                        scope.launch { offset.snapTo((offset.value + delta).coerceIn(-end, start)) }
                    },
                    onDragStopped = {
                        val target = when {
                            offset.value > start / 2 -> start
                            offset.value < -end / 2 -> -end
                            else -> 0f
                        }
                        offset.animateTo(target)
                    },
                )
                .background(MaterialTheme.colorScheme.background),
        ) { content() }
    }
}

@Composable
private fun SwipeButton(action: SwipeAction, width: Dp, onClick: () -> Unit) {
    Column(
        Modifier
            .width(width)
            .fillMaxHeight()
            .background(action.color)
            .clickable(onClick = onClick),
        verticalArrangement = Arrangement.Center,
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        // Light marks on the action's saturated colour, in both appearances.
        Icon(action.icon, contentDescription = null, tint = Color.White, modifier = Modifier.size(20.dp))
        Text(action.label, color = Color.White, style = MaterialTheme.typography.labelSmall, maxLines = 1)
    }
}

@Composable
private fun SwipeableMessageRow(
    message: MailMessage,
    pinned: Boolean,
    outgoing: Boolean,
    labelColors: Map<String, String?>,
    onOpen: () -> Unit,
    onToggleRead: () -> Unit,
    onPin: () -> Unit,
    onSnooze: () -> Unit,
    onArchive: () -> Unit,
    onDelete: () -> Unit,
) {
    val leading = listOf(
        SwipeAction(
            stringResource(if (message.isRead) R.string.weldmail_swipe_unread else R.string.weldmail_swipe_read),
            Icons.Outlined.Drafts,
            MailColors.neutral,
            onToggleRead,
        ),
        SwipeAction(stringResource(if (pinned) R.string.weldmail_swipe_unpin else R.string.weldmail_swipe_pin), Icons.Outlined.PushPin, MailColors.pin, onPin),
    )
    val trailing = listOf(
        SwipeAction(stringResource(R.string.weldmail_swipe_snooze), Icons.Outlined.AccessTime, MailColors.snooze, onSnooze),
        SwipeAction(stringResource(R.string.weldmail_swipe_archive), Icons.Outlined.Archive, MailColors.neutral, onArchive),
        SwipeAction(stringResource(R.string.weldmail_swipe_delete), Icons.Outlined.Delete, Tokens.Status.danger.current(), onDelete),
    )
    SwipeRow(leading, trailing) {
        MessageRow(
            message = message,
            pinned = pinned,
            outgoing = outgoing,
            labelColors = labelColors,
            modifier = Modifier.clickable(onClick = onOpen).tagged("inbox-email-row"),
        )
    }
    HorizontalDivider(color = rowLineColor())
}

/** What the inbox's drawer shows: the folders and labels (☰), or the mailboxes (the avatar). */
private enum class DrawerPage { MAILBOXES, ACCOUNTS }

/**
 * The mailboxes, behind the avatar, in the drawer's style: all mailboxes or one
 * of this workspace's (the one on screen on a soft grey), adding one, the
 * mailboxes in other workspaces, and at the foot settings, where the person's
 * profile is.
 */
@Composable
private fun AccountsDrawer(
    workspace: String,
    accounts: List<MailAccount>,
    mailbox: Mailbox,
    onMailbox: (Mailbox) -> Unit,
    onOtherWorkspace: (MailAccount) -> Unit,
    onAddAccount: () -> Unit,
    onSettings: () -> Unit,
) {
    val own = accounts.filter { it.inActiveWorkspace }
    val others = accounts.filterNot { it.inActiveWorkspace }.groupBy { it.workspaceName.orEmpty() }.toSortedMap()
    ModalDrawerSheet(
        drawerContainerColor = MaterialTheme.colorScheme.surface,
        modifier = Modifier.tagged("account-menu"),
    ) {
        LazyColumn(
            modifier = Modifier.weight(1f),
            contentPadding = PaddingValues(horizontal = Tokens.Spacing.m, vertical = Tokens.Spacing.s),
        ) {
            item {
                GroupLabel(workspace)
                // As tall as the accounts under it: how many there are, under its name.
                DrawerRow(
                    label = stringResource(R.string.weldmail_drawer_all_inboxes),
                    supporting = pluralStringResource(R.plurals.weldmail_drawer_accounts, own.size, own.size),
                    selected = mailbox is Mailbox.Unified,
                    onClick = { onMailbox(Mailbox.Unified) },
                    leading = {
                        // A tile the size of the avatars, as they are: white on a solid colour.
                        Box(
                            Modifier
                                .size(22.dp)
                                .background(MaterialTheme.colorScheme.onSurface, RoundedCornerShape(22.dp * 0.32f + 1.dp)),
                            contentAlignment = Alignment.Center,
                        ) {
                            Icon(Icons.Outlined.Inbox, contentDescription = null, tint = MaterialTheme.colorScheme.surface, modifier = Modifier.size(13.dp))
                        }
                    },
                    modifier = Modifier.tagged("mailbox-unified"),
                )
            }
            items(own, key = { "account-${it.id}" }) { account ->
                DrawerRow(
                    label = account.displayName,
                    supporting = account.email.takeIf { it != account.displayName },
                    selected = (mailbox as? Mailbox.Account)?.id == account.id,
                    onClick = { onMailbox(Mailbox.Account(account.id)) },
                    leading = { MailAvatar(account.displayName, size = 22.dp) },
                    modifier = Modifier.tagged("mailbox-${account.email}"),
                )
            }
            item {
                // Taller than "Add label": the accounts above it are 52dp rows.
                DashedAddButton(stringResource(R.string.weldmail_drawer_add_account), Modifier.tagged("add-account"), height = 44.dp, onClick = onAddAccount)
            }
            others.forEach { (name, list) ->
                item(key = "workspace-$name") {
                    GroupLabel(stringResource(R.string.weldmail_drawer_in_workspace, name), Modifier.padding(top = Tokens.Spacing.l))
                }
                items(list, key = { "other-${it.id}" }) { account ->
                    DrawerRow(
                        label = account.displayName,
                        supporting = account.email.takeIf { it != account.displayName },
                        selected = false,
                        onClick = { onOtherWorkspace(account) },
                        leading = { MailAvatar(account.displayName, size = 22.dp) },
                    )
                }
            }
        }
        // Settings at the foot of the drawer, under however many mailboxes.
        DrawerRow(
            label = stringResource(org.weldsuite.core.R.string.core_settings_title),
            selected = false,
            onClick = onSettings,
            leading = { DrawerIcon(Icons.Outlined.Settings) },
            modifier = Modifier.padding(horizontal = Tokens.Spacing.m, vertical = Tokens.Spacing.s).tagged("open-settings"),
        )
    }
}

/**
 * The mailbox menu, as the platform's mail sidebar in a drawer: the
 * "Mailboxes" group (the folders, more behind More) and the "Labels" group
 * with each label's colour and count. The mailboxes to switch between are
 * behind the avatar.
 */
@Composable
private fun MailboxDrawer(
    store: MailStore,
    onLabel: (String) -> Unit,
    onSubscriptions: () -> Unit,
    aiAvailable: Boolean,
) {
    val accounts by store.accounts.collectAsStateWithLifecycle()
    val mailbox by store.mailbox.collectAsStateWithLifecycle()
    val label by store.label.collectAsStateWithLifecycle()
    val labels by store.labels.collectAsStateWithLifecycle()
    var more by rememberSaveable { mutableStateOf(false) }
    var creating by remember { mutableStateOf(false) }
    val selected = (mailbox as? Mailbox.Account)?.let { m -> accounts.firstOrNull { it.inActiveWorkspace && it.id == m.id } }

    ModalDrawerSheet(
        drawerContainerColor = MaterialTheme.colorScheme.surface,
        modifier = Modifier.tagged("mailbox-drawer"),
    ) {
        LazyColumn(contentPadding = PaddingValues(horizontal = Tokens.Spacing.m, vertical = Tokens.Spacing.s)) {
            item {
                GroupLabel(stringResource(R.string.weldmail_drawer_title))
            }
            items(SystemLabel.MAIN) { system ->
                FolderItem(system, labels.systemCounts[system.slug], label == system.slug) { onLabel(system.slug) }
            }
            if (more) {
                items(SystemLabel.SECONDARY) { system ->
                    FolderItem(system, labels.systemCounts[system.slug], label == system.slug) { onLabel(system.slug) }
                }
                item {
                    DrawerRow(
                        label = stringResource(R.string.weldmail_drawer_subscriptions),
                        selected = false,
                        onClick = onSubscriptions,
                        leading = { DrawerIcon(Icons.Outlined.Unsubscribe) },
                        modifier = Modifier.tagged("open-subscriptions"),
                    )
                }
            }
            item {
                DrawerRow(
                    label = stringResource(if (more) R.string.weldmail_drawer_less else R.string.weldmail_drawer_more),
                    selected = false,
                    onClick = { more = !more },
                    leading = { DrawerIcon(if (more) Icons.Outlined.ExpandLess else Icons.Outlined.ExpandMore) },
                    muted = true,
                    modifier = Modifier.tagged("drawer-more"),
                )
                GroupLabel(stringResource(R.string.weldmail_drawer_labels), Modifier.padding(top = Tokens.Spacing.l))
                if (labels.custom.isEmpty()) {
                    Text(
                        stringResource(R.string.weldmail_drawer_no_labels),
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.padding(horizontal = Tokens.Spacing.m, vertical = Tokens.Spacing.xs),
                    )
                }
            }
            items(labels.custom, key = { "label-${it.id}" }) { custom ->
                DrawerRow(
                    label = custom.name,
                    selected = label == custom.slug,
                    onClick = { onLabel(custom.slug) },
                    leading = { Box(Modifier.size(8.dp).background(labelTint(custom.name, custom.color), CircleShape)) },
                    count = custom.count,
                )
            }
            if (selected != null) {
                item {
                    DashedAddButton(stringResource(R.string.weldmail_drawer_add_label), Modifier.tagged("create-label")) { creating = true }
                }
            }
        }
    }
    if (creating && selected != null) {
        CreateLabelDialog(aiAvailable = aiAvailable, onDismiss = { creating = false }) { name, color, aiDescription ->
            store.createLabel(selected.id, name, color, aiDescription)
        }
    }
}

/** A group's name in the drawer: small, semibold, muted, lined up with the rows' icons. */
@Composable
private fun GroupLabel(text: String, modifier: Modifier = Modifier) {
    Text(
        text,
        style = MaterialTheme.typography.labelLarge.copy(fontSize = 13.sp),
        fontWeight = FontWeight.SemiBold,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        modifier = modifier.padding(start = Tokens.Spacing.m, top = Tokens.Spacing.s, bottom = Tokens.Spacing.xs),
    )
}

/** A drawer row's icon, in the row's colour. */
@Composable
private fun DrawerIcon(icon: ImageVector) {
    Icon(icon, contentDescription = null, tint = LocalContentColor.current, modifier = Modifier.size(20.dp))
}

/**
 * A row of the drawer: an icon, the name and its count as plain muted text.
 * The one on screen sits on a soft grey, its name in medium, as on iOS.
 */
@Composable
private fun DrawerRow(
    label: String,
    selected: Boolean,
    onClick: () -> Unit,
    leading: @Composable () -> Unit,
    modifier: Modifier = Modifier,
    supporting: String? = null,
    count: Int? = null,
    muted: Boolean = false,
) {
    val ink = MaterialTheme.colorScheme.onSurface
    val softInk = MaterialTheme.colorScheme.onSurfaceVariant
    Row(
        modifier
            .fillMaxWidth()
            .height(if (supporting != null) 52.dp else 40.dp)
            .clip(RoundedCornerShape(12.dp))
            .background(if (selected) MaterialTheme.colorScheme.surfaceVariant else Color.Transparent)
            .clickable(onClick = onClick)
            .semantics { this.selected = selected }
            .padding(horizontal = Tokens.Spacing.m),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        CompositionLocalProvider(LocalContentColor provides if (selected) ink else ink.copy(alpha = 0.6f)) {
            Box(Modifier.size(22.dp), contentAlignment = Alignment.Center) { leading() }
        }
        Column(Modifier.weight(1f).padding(start = 14.dp, end = Tokens.Spacing.s)) {
            Text(
                label,
                style = MaterialTheme.typography.bodyLarge,
                fontWeight = if (selected) FontWeight.Medium else FontWeight.Normal,
                color = if (muted) softInk else ink,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            if (supporting != null) {
                Text(supporting, style = MaterialTheme.typography.bodySmall, color = softInk, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
        if (count != null && count > 0) {
            Text(
                count.toString(),
                style = MaterialTheme.typography.labelMedium,
                fontWeight = if (selected) FontWeight.Medium else FontWeight.Normal,
                color = if (selected) ink else softInk,
            )
        }
    }
}

/** "Add label", "Add account": the platform's dashed button, under the rows. */
@Composable
private fun DashedAddButton(text: String, modifier: Modifier = Modifier, height: Dp = 36.dp, onClick: () -> Unit) {
    val dash = MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.3f)
    val density = LocalDensity.current
    val radius = with(density) { Tokens.Radius.medium.toPx() }
    Row(
        Modifier
            .padding(horizontal = Tokens.Spacing.s, vertical = Tokens.Spacing.s)
            .fillMaxWidth()
            .height(height)
            .clip(MaterialTheme.shapes.small)
            .drawBehind {
                drawRoundRect(
                    color = dash,
                    cornerRadius = CornerRadius(radius),
                    style = Stroke(width = 1.dp.toPx(), pathEffect = PathEffect.dashPathEffect(floatArrayOf(4.dp.toPx(), 3.dp.toPx()))),
                )
            }
            .clickable(onClick = onClick)
            .then(modifier),
        horizontalArrangement = Arrangement.Center,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(Icons.Outlined.Add, contentDescription = null, tint = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.size(14.dp))
        Text(
            text,
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.padding(start = 6.dp),
        )
    }
}

@Composable
private fun FolderItem(system: SystemLabel, count: Int?, selected: Boolean, onClick: () -> Unit) {
    DrawerRow(
        label = stringResource(systemLabelName(system)),
        selected = selected,
        onClick = onClick,
        leading = { DrawerIcon(systemLabelIcon(system)) },
        count = count,
        modifier = Modifier.tagged("folder-${system.slug.lowercase()}"),
    )
}
