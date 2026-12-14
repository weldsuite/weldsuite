package com.weldsuite.weldchat.ui

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.gestures.animateScrollBy
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Archive
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Notifications
import androidx.compose.material.icons.filled.NotificationsOff
import androidx.compose.material.icons.filled.PushPin
import androidx.compose.material.icons.outlined.Forum
import androidx.compose.material.icons.outlined.PushPin
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.stringResource
import com.weldsuite.weldchat.ChatBookmark
import com.weldsuite.weldchat.ChatChannel
import com.weldsuite.weldchat.ChatListItem
import com.weldsuite.weldchat.ChatListLogic
import com.weldsuite.weldchat.ChatLogic
import com.weldsuite.weldchat.ChatStore
import com.weldsuite.weldchat.ConversationPatch
import com.weldsuite.weldchat.DmConversation
import com.weldsuite.weldchat.R
import com.weldsuite.weldchat.RecordChat
import com.weldsuite.weldchat.RecordChatPatch
import com.weldsuite.weldchat.RecordChatRules
import com.weldsuite.weldchat.RecordRefreshKind
import com.weldsuite.weldchat.text
import com.weldsuite.weldchat.ui.screens.DraftItem
import com.weldsuite.weldchat.ui.screens.DraftSwipeRow
import com.weldsuite.weldchat.ui.screens.DraftsEmptyState
import com.weldsuite.weldchat.ui.screens.DraftsLoader
import com.weldsuite.weldchat.ui.screens.QuickFilter
import com.weldsuite.weldchat.ui.screens.SavedEmptyState
import com.weldsuite.weldchat.ui.screens.SavedRules
import com.weldsuite.weldchat.ui.screens.SavedSwipeRow
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import org.weldsuite.core.AppEnvironment
import org.weldsuite.core.SessionState
import org.weldsuite.ui.CenteredProgress
import org.weldsuite.ui.EmptyState
import org.weldsuite.ui.LoadErrorState
import org.weldsuite.ui.Tokens
import org.weldsuite.ui.tagged
import org.weldsuite.core.R as CoreR

/** What Home's list shows: the chats, the drafts or the saved messages. */
private enum class HomeSection { CHATS, DRAFTS, SAVED }

/**
 * Home: every conversation in one list, as WhatsApp and Teams have it, under
 * the tabs' header ([ChatHeader]). DMs, channels and the record chats
 * followed together, pinned first then the newest, in WeldMail's inbox rows
 * with two lines of the latest message. The header's filter, before search,
 * picks the filter (All, Unread, DMs, Channels, Favourites, Muted); the
 * chips under the header are this page's tabs, one on at a time: All,
 * Favourites, Drafts and Saved items, the last two in the chat rows too.
 * Swipe a DM to mute or pin, archive or delete it, a channel to mute it;
 * hold a row for its menu. A new message, group or channel starts from the
 * header's create menu.
 */
@OptIn(ExperimentalMaterial3Api::class, ExperimentalFoundationApi::class)
@Composable
fun HomeScreen(env: AppEnvironment, store: ChatStore, session: SessionState.Ready, nav: ChatNavigator) {
    val scope = rememberCoroutineScope()
    var filter by remember { mutableStateOf(ChatListLogic.Filter.ALL) }
    var section by remember { mutableStateOf(HomeSection.CHATS) }
    var refreshing by remember { mutableStateOf(false) }
    var menuTarget by remember { mutableStateOf<ConversationTarget?>(null) }
    // The drafts and the saved messages, null until loaded.
    var drafts by remember { mutableStateOf<List<DraftItem>?>(null) }
    var draftsError by remember { mutableStateOf<Exception?>(null) }
    var saved by remember { mutableStateOf<List<ChatBookmark>?>(null) }
    var savedError by remember { mutableStateOf<Exception?>(null) }

    val records = RecordChatRules.types.flatMap { store.recordRows[it].orEmpty() }
    val rows = ChatListLogic.items(store.dms, store.channels, records, session.person.id, filter)
    val names = store.memberNames

    /** Every chat of the list, by id, for a draft's or a saved message's row. */
    fun knownConversations(): Map<String, ChatListItem> =
        ChatListLogic.items(store.dms, store.channels, records, session.person.id, ChatListLogic.Filter.ALL)
            .associateBy { it.id }

    suspend fun loadDrafts() {
        try {
            drafts = DraftsLoader.items(store, knownConversations())
            draftsError = null
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            draftsError = error
            if (drafts == null) drafts = emptyList()
        }
    }

    suspend fun loadSaved() {
        try {
            saved = store.repository.listBookmarks(ChatLogic.SAVED_CAP)
            savedError = null
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            savedError = error
            if (saved == null) saved = emptyList()
        }
    }

    suspend fun reload() {
        if (section == HomeSection.DRAFTS) loadDrafts()
        if (section == HomeSection.SAVED) loadSaved()
        store.loadHome()
        store.refreshRecordChats(RecordRefreshKind.ALL, immediate = true)
        store.loadCounts()
        store.loadRosterIfNeeded()
    }

    LaunchedEffect(Unit) { reload() }
    LaunchedEffect(section) {
        if (section == HomeSection.DRAFTS) loadDrafts()
        if (section == HomeSection.SAVED) loadSaved()
    }

    fun deleteDraft(draft: DraftItem) {
        drafts = drafts?.filter { it.id != draft.id }
        store.env.scope.launch {
            try {
                store.repository.deleteDraft(draft.id)
                store.loadCounts()
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                loadDrafts()
            }
        }
    }

    fun removeSaved(bookmark: ChatBookmark) {
        saved = saved?.filter { it.id != bookmark.id }
        store.env.scope.launch {
            try {
                store.repository.deleteBookmark(bookmark.id)
                store.loadCounts()
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                loadSaved()
            }
        }
    }

    /** Open a draft's or a saved message's conversation, as its row in the chat list would. */
    fun open(conversation: ChatListItem?, channelId: String, name: String, type: String?) {
        when (conversation) {
            is ChatListItem.Channel -> nav.openConversation(conversation.channel.id, conversation.channel.name, conversation.channel.type)
            is ChatListItem.Record -> nav.openConversation(conversation.chat.id, conversation.chat.displayName, "entity", conversation.chat.entityType)
            is ChatListItem.Dm, null -> nav.openConversation(channelId, name, type)
        }
    }

    Scaffold(
        topBar = {
            // The tabs' header, with the filter before search, as Activity's.
            ChatHeader(env, session, nav) {
                ListFilterMenu(
                    options = ChatListLogic.Filter.entries,
                    selection = filter,
                    onSelect = {
                        // A filter from the header is about the chats.
                        if (it != filter) {
                            filter = it
                            section = HomeSection.CHATS
                        }
                    },
                    label = { it.label() },
                    tag = "home-filter",
                )
            }
        },
    ) { padding ->
        Column(Modifier.padding(padding).fillMaxSize()) {
            // The shortcuts under the header, as WeldMail's inbox's filters.
            Shortcuts(
                filter = filter,
                section = section,
                onAll = {
                    filter = ChatListLogic.Filter.ALL
                    section = HomeSection.CHATS
                },
                onFavourites = {
                    filter = ChatListLogic.Filter.FAVOURITES
                    section = HomeSection.CHATS
                },
                onDrafts = { section = HomeSection.DRAFTS },
                onSaved = { section = HomeSection.SAVED },
            )
            PullToRefreshBox(
                isRefreshing = refreshing,
                onRefresh = {
                    scope.launch {
                        refreshing = true
                        reload()
                        refreshing = false
                    }
                },
                modifier = Modifier.fillMaxSize(),
            ) {
                LazyColumn(Modifier.fillMaxSize().tagged("home-list")) {
                    when (section) {
                        HomeSection.DRAFTS -> listState(
                            loaded = drafts,
                            error = draftsError,
                            onRetry = { scope.launch { loadDrafts() } },
                            empty = { DraftsEmptyState() },
                        ) { list ->
                            items(list, key = { "draft-${it.id}" }) { draft ->
                                DraftSwipeRow(
                                    draft = draft,
                                    names = names,
                                    onOpen = { open(draft.conversation, draft.channelId, draft.channelName, if (draft.isDm) "dm" else null) },
                                    onDelete = { deleteDraft(draft) },
                                )
                            }
                        }
                        HomeSection.SAVED -> listState(
                            loaded = saved,
                            error = savedError,
                            onRetry = { scope.launch { loadSaved() } },
                            empty = { SavedEmptyState() },
                        ) { list ->
                            val known = knownConversations()
                            val dms = store.dms
                            items(list, key = { "saved-${it.id}" }) { bookmark ->
                                val conversation = known[bookmark.channelId]
                                val name = SavedRules.bookmarkConversation(bookmark, dms).text()
                                SavedSwipeRow(
                                    bookmark = bookmark,
                                    conversation = conversation,
                                    names = names,
                                    dms = dms,
                                    onOpen = { open(conversation, bookmark.channelId, name, bookmark.channelType) },
                                    onRemove = { removeSaved(bookmark) },
                                )
                            }
                        }
                        HomeSection.CHATS -> when {
                            !store.homeLoaded && store.dms.isEmpty() && store.channels.isEmpty() -> item("loading") { ListProgress() }
                            rows.isEmpty() -> item("empty") {
                                EmptyState(
                                    stringResource(R.string.weldchat_dms_empty_title),
                                    if (filter == ChatListLogic.Filter.ALL) stringResource(R.string.weldchat_home_empty_hint) else null,
                                    icon = { EmptyIcon(Icons.Outlined.Forum) },
                                )
                            }
                            else -> items(rows, key = { "${it::class.simpleName}-${it.id}" }) { item ->
                                when (item) {
                                    is ChatListItem.Dm -> DmRow(store, item, names, nav) { menuTarget = ConversationTarget.Dm(item.dm) }
                                    is ChatListItem.Channel -> ChannelRow(store, item, names, nav) { menuTarget = ConversationTarget.Channel(item.channel) }
                                    is ChatListItem.Record -> RecordRow(item, names, nav) { menuTarget = ConversationTarget.Record(item.chat) }
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    menuTarget?.let { target ->
        ConversationMenuSheet(
            target = target,
            store = store,
            nav = nav,
            onChange = { id, patch -> applyHomePatch(store, target, id, patch) },
            onDismiss = { menuTarget = null },
        )
    }
}

/** A drafts or saved list's states: its rows, the error, loading, or empty. */
private fun <T> LazyListScope.listState(
    loaded: List<T>?,
    error: Exception?,
    onRetry: () -> Unit,
    empty: @Composable () -> Unit,
    rows: LazyListScope.(List<T>) -> Unit,
) {
    when {
        !loaded.isNullOrEmpty() -> rows(loaded)
        error != null -> item("error") { LoadErrorState(error, onRetry = onRetry) }
        loaded == null -> item("loading") { ListProgress() }
        else -> item("empty") { empty() }
    }
}

@Composable
private fun ListProgress() {
    Column(Modifier.fillMaxWidth().padding(vertical = Tokens.Spacing.l)) { CenteredProgress() }
}

/**
 * WeldMail's quick filters as tabs of this page: a capsule with a Lucide
 * icon, black while on, one on at a time. All is the chats, Favourites only
 * those; Drafts and Saved items swap in their rows. The tab that is on stays
 * scrolled into view.
 */
@Composable
private fun Shortcuts(
    filter: ChatListLogic.Filter,
    section: HomeSection,
    onAll: () -> Unit,
    onFavourites: () -> Unit,
    onDrafts: () -> Unit,
    onSaved: () -> Unit,
) {
    val state = rememberLazyListState()
    val selected = when (section) {
        HomeSection.DRAFTS -> 2
        HomeSection.SAVED -> 3
        HomeSection.CHATS -> if (filter == ChatListLogic.Filter.FAVOURITES) 1 else 0
    }
    LaunchedEffect(selected) { state.reveal(selected) }
    Spacer(Modifier.height(Tokens.Spacing.s))
    LazyRow(
        state = state,
        contentPadding = PaddingValues(start = Tokens.Spacing.l, end = Tokens.Spacing.l, bottom = Tokens.Spacing.s),
        horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.s),
        modifier = Modifier.fillMaxWidth(),
    ) {
        item("all") {
            QuickFilter(
                stringResource(R.string.weldchat_dms_filter_all),
                R.drawable.lucide_message_circle,
                selected = selected == 0,
                onClick = onAll,
                modifier = Modifier.tagged("home-filter-all"),
            )
        }
        item("favourites") {
            QuickFilter(
                stringResource(R.string.weldchat_dms_filter_favourites),
                R.drawable.lucide_star,
                selected = selected == 1,
                onClick = onFavourites,
                modifier = Modifier.tagged("home-filter-favourites"),
            )
        }
        item("drafts") {
            QuickFilter(
                stringResource(R.string.weldchat_home_drafts),
                R.drawable.lucide_pencil_line,
                selected = selected == 2,
                onClick = onDrafts,
                modifier = Modifier.tagged("home-tile-drafts"),
            )
        }
        item("saved") {
            QuickFilter(
                stringResource(R.string.weldchat_home_saved),
                R.drawable.lucide_bookmark,
                selected = selected == 3,
                onClick = onSaved,
                modifier = Modifier.tagged("home-tile-saved"),
            )
        }
    }
}

/** Scroll just enough to show the item whole; to its start when it is off screen. */
private suspend fun LazyListState.reveal(index: Int) {
    val info = layoutInfo
    val item = info.visibleItemsInfo.firstOrNull { it.index == index }
    if (item == null) {
        animateScrollToItem(index)
        return
    }
    val end = info.viewportEndOffset - info.afterContentPadding
    when {
        item.offset < 0 -> animateScrollBy(item.offset.toFloat())
        item.offset + item.size > end -> animateScrollBy((item.offset + item.size - end).toFloat())
    }
}

// Rows

/** Swipe right to mute or pin, left to archive or delete; hold for the menu. */
@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun DmRow(store: ChatStore, item: ChatListItem.Dm, names: Map<String, String>, nav: ChatNavigator, onMenu: () -> Unit) {
    val dm = item.dm
    SwipeActions(
        start = listOf(
            SwipeAction(
                stringResource(if (dm.isMuted) R.string.weldchat_dms_unmute else R.string.weldchat_dms_mute),
                if (dm.isMuted) Icons.Filled.Notifications else Icons.Filled.NotificationsOff,
                SwipeGray,
                "dm-swipe-mute-${dm.id}",
            ) { toggleMute(store, dm) },
            SwipeAction(
                stringResource(if (dm.isPinned) R.string.weldchat_dms_unpin else R.string.weldchat_dms_pin),
                if (dm.isPinned) Icons.Outlined.PushPin else Icons.Filled.PushPin,
                MaterialTheme.colorScheme.primary,
                "dm-swipe-pin-${dm.id}",
            ) { togglePin(store, dm) },
        ),
        end = listOf(
            SwipeAction(stringResource(R.string.weldchat_dms_archive), Icons.Filled.Archive, SwipeOrange, "dm-swipe-archive-${dm.id}") {
                drop(store, dm) { store.repository.setArchived(dm.id, true) }
            },
            SwipeAction(stringResource(CoreR.string.core_common_delete), Icons.Filled.Delete, MaterialTheme.colorScheme.error, "dm-swipe-delete-${dm.id}") {
                drop(store, dm) { store.repository.leaveDm(dm.id) }
            },
        ),
    ) {
        Column(
            Modifier
                .combinedClickable(onClick = { nav.openConversation(dm.id, dm.name, "dm") }, onLongClick = onMenu)
                .tagged("dm-row-${dm.id}"),
        ) {
            ChatListRow(item, names)
            ChatListDivider()
        }
    }
}

/** Swipe right to mute; hold for the menu. */
@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun ChannelRow(store: ChatStore, item: ChatListItem.Channel, names: Map<String, String>, nav: ChatNavigator, onMenu: () -> Unit) {
    val channel = item.channel
    SwipeActions(
        start = listOf(
            SwipeAction(
                stringResource(if (channel.isMuted) R.string.weldchat_dms_unmute else R.string.weldchat_dms_mute),
                if (channel.isMuted) Icons.Filled.Notifications else Icons.Filled.NotificationsOff,
                SwipeGray,
                "channel-swipe-mute-${channel.id}",
            ) { toggleMute(store, channel) },
        ),
        end = emptyList(),
    ) {
        Column(
            Modifier
                .combinedClickable(onClick = { nav.openConversation(channel.id, channel.name, channel.type) }, onLongClick = onMenu)
                .tagged("channel-row-${channel.id}"),
        ) {
            ChatListRow(item, names)
            ChatListDivider()
        }
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun RecordRow(item: ChatListItem.Record, names: Map<String, String>, nav: ChatNavigator, onMenu: () -> Unit) {
    val chat: RecordChat = item.chat
    Column(
        Modifier
            .combinedClickable(onClick = { nav.openConversation(chat.id, chat.displayName, "entity", chat.entityType) }, onLongClick = onMenu)
            .tagged("record-row-${chat.id}"),
    ) {
        ChatListRow(item, names)
        ChatListDivider()
    }
}

/** The swipe colours iOS gives mute (`.gray`) and archive (`.orange`). */
private val SwipeGray = Color(0xFF6B7280)
private val SwipeOrange = Color(0xFFF59E0B)

// Actions: shown at once, undone when the server says no.

private fun toggleMute(store: ChatStore, dm: DmConversation) {
    val next = !dm.isMuted
    store.patchDm(dm.id, ConversationPatch(isMuted = next))
    store.env.scope.launch {
        try {
            store.updateMembership(dm.id, isMuted = next)
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            store.patchDm(dm.id, ConversationPatch(isMuted = !next))
        }
    }
}

private fun toggleMute(store: ChatStore, channel: ChatChannel) {
    val next = !channel.isMuted
    store.patchChannel(channel.id, ConversationPatch(isMuted = next))
    store.env.scope.launch {
        try {
            store.updateMembership(channel.id, isMuted = next)
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            store.patchChannel(channel.id, ConversationPatch(isMuted = !next))
        }
    }
}

private fun togglePin(store: ChatStore, dm: DmConversation) {
    val next = !dm.isPinned
    store.patchDm(dm.id, ConversationPatch(isPinned = next))
    store.env.scope.launch {
        try {
            store.repository.pinDm(dm.id, next)
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            store.patchDm(dm.id, ConversationPatch(isPinned = !next))
        }
    }
}

/** Archive or delete a DM: gone at once, back when the server says no. */
private fun drop(store: ChatStore, dm: DmConversation, request: suspend () -> Unit) {
    store.removeDm(dm.id)
    store.env.scope.launch {
        try {
            request()
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            store.loadDmList()
        }
    }
}

/** A menu change on Home, shown at once; an undo of a failed change reloads what the server has. */
private fun applyHomePatch(store: ChatStore, target: ConversationTarget, id: String, patch: ConversationPatch) {
    when (target) {
        is ConversationTarget.Channel -> {
            store.patchChannel(id, patch)
            if (patch.hasUnread == true) store.env.scope.launch { store.loadHome() }
        }
        is ConversationTarget.Dm -> {
            if (patch.archived == false) {
                store.env.scope.launch { store.loadDmList() }
            } else {
                store.patchDm(id, patch)
            }
        }
        is ConversationTarget.Record -> {
            // Undoing a failed unfollow or mark-read: load what the server has.
            if (patch.isFollowing == true || patch.hasUnread == true) {
                store.refreshRecordChats(RecordRefreshKind.ALL, immediate = true)
            } else {
                store.patchRecordChat(id, RecordChatPatch(isMuted = patch.isMuted, markRead = patch.hasUnread == false, unfollowed = patch.isFollowing == false))
            }
        }
    }
}
