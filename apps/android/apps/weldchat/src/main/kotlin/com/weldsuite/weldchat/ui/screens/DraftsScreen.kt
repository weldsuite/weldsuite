package com.weldsuite.weldchat.ui.screens

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.EditNote
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import com.weldsuite.weldchat.ChatListItem
import com.weldsuite.weldchat.ChatStore
import com.weldsuite.weldchat.R
import com.weldsuite.weldchat.ui.BackButton
import com.weldsuite.weldchat.ui.ChatListDivider
import com.weldsuite.weldchat.ui.ChatNavigator
import com.weldsuite.weldchat.ui.DraftListRow
import com.weldsuite.weldchat.ui.EmptyIcon
import com.weldsuite.weldchat.ui.SwipeAction
import com.weldsuite.weldchat.ui.SwipeActions
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import org.weldsuite.core.LoadState
import org.weldsuite.ui.CenteredProgress
import org.weldsuite.ui.EmptyState
import org.weldsuite.ui.LoadErrorState
import org.weldsuite.ui.tagged
import org.weldsuite.core.R as CoreR

/**
 * Drafts: the messages started and not sent, newest first, in the chat
 * list's rows. Tap to pick up where you left off (the conversation restores
 * its draft), swipe to delete.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun DraftsScreen(store: ChatStore, nav: ChatNavigator) {
    val scope = rememberCoroutineScope()
    var state by remember { mutableStateOf(LoadState<List<DraftItem>>()) }
    var refreshing by remember { mutableStateOf(false) }
    val names = store.memberNames

    suspend fun load() {
        state = state.copy(loading = true)
        state = try {
            LoadState(data = DraftsLoader.items(store, DraftsLoader.known(store)))
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            LoadState(data = state.data, error = error)
        }
    }

    fun delete(draft: DraftItem) {
        state = state.copy(data = state.data?.filter { it.id != draft.id })
        store.env.scope.launch {
            try {
                store.repository.deleteDraft(draft.id)
                store.loadCounts()
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                load()
            }
        }
    }

    LaunchedEffect(Unit) { load() }

    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text(stringResource(R.string.weldchat_drafts_title)) },
                navigationIcon = { BackButton(onClick = { nav.back() }) },
            )
        },
    ) { padding ->
        PullToRefreshBox(
            isRefreshing = refreshing,
            onRefresh = {
                scope.launch {
                    refreshing = true
                    load()
                    refreshing = false
                }
            },
            modifier = Modifier.padding(padding).fillMaxSize(),
        ) {
            val drafts = state.data
            when {
                state.isFirstLoad -> CenteredProgress()
                drafts == null -> LoadErrorState(state.error, onRetry = { scope.launch { load() } })
                drafts.isEmpty() -> LazyColumn(Modifier.fillMaxSize()) { item { DraftsEmptyState() } }
                else -> LazyColumn(Modifier.fillMaxSize().tagged("drafts-list")) {
                    items(drafts, key = { it.id }) { draft ->
                        DraftSwipeRow(
                            draft = draft,
                            names = names,
                            onOpen = { nav.openConversation(draft.channelId, draft.channelName, if (draft.isDm) "dm" else null) },
                            onDelete = { delete(draft) },
                        )
                    }
                }
            }
        }
    }
}

/** A draft in the chat list's row, under its line; swipe left to delete it. */
@Composable
fun DraftSwipeRow(draft: DraftItem, names: Map<String, String>, onOpen: () -> Unit, onDelete: () -> Unit) {
    SwipeActions(
        start = emptyList(),
        end = listOf(
            SwipeAction(
                stringResource(CoreR.string.core_common_delete),
                Icons.Filled.Delete,
                MaterialTheme.colorScheme.error,
                "draft-delete-${draft.id}",
                onDelete,
            ),
        ),
    ) {
        Column(Modifier.clickable(onClick = onOpen).tagged("draft-row-${draft.id}")) {
            DraftListRow(draft, names)
            ChatListDivider()
        }
    }
}

/** No drafts: what they are for. */
@Composable
fun DraftsEmptyState() {
    EmptyState(
        stringResource(R.string.weldchat_drafts_empty_title),
        stringResource(R.string.weldchat_drafts_empty_hint),
        icon = { EmptyIcon(Icons.Filled.EditNote) },
    )
}

/** The drafts as the chat list shows them, for Home's Drafts tab and the Drafts screen. */
object DraftsLoader {
    /** The DMs and channels the app has, by id, as chat list rows. */
    fun known(store: ChatStore): Map<String, ChatListItem> {
        val known = linkedMapOf<String, ChatListItem>()
        store.dms.forEach { known[it.id] = ChatListItem.Dm(it) }
        store.channels.forEach { if (it.id !in known) known[it.id] = ChatListItem.Channel(it, isPinned = false) }
        return known
    }

    /**
     * The drafts, newest first, each with its conversation: from what the
     * app already has ([known], by id), else from the channel itself.
     */
    suspend fun items(store: ChatStore, known: Map<String, ChatListItem>): List<DraftItem> {
        val raw = store.repository.listDrafts(null)
        val items = coroutineScope {
            raw.mapNotNull { draft ->
                val channelId = draft.channelId ?: return@mapNotNull null
                async {
                    known[channelId]?.let { item ->
                        val isDm = when (item) {
                            is ChatListItem.Dm -> true
                            is ChatListItem.Channel -> item.channel.isDm
                            is ChatListItem.Record -> false
                        }
                        return@async DraftItem(draft.id, channelId, item.name, isDm, draft.content, draft.updatedAt, item)
                    }
                    val channel = try {
                        store.repository.channel(channelId)
                    } catch (cancelled: CancellationException) {
                        throw cancelled
                    } catch (_: Exception) {
                        null
                    }
                    DraftItem(
                        draft.id,
                        channelId,
                        channel?.name ?: channelId,
                        channel?.isDm ?: false,
                        draft.content,
                        draft.updatedAt,
                        channel?.let { ChatListItem.Channel(it, isPinned = false) },
                    )
                }
            }.awaitAll()
        }
        return SavedRules.sortedDrafts(items)
    }
}
