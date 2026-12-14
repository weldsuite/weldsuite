package com.weldsuite.weldchat.ui.screens

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.outlined.BookmarkBorder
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
import com.weldsuite.weldchat.ChatBookmark
import com.weldsuite.weldchat.ChatListItem
import com.weldsuite.weldchat.ChatLogic
import com.weldsuite.weldchat.ChatStore
import com.weldsuite.weldchat.DmConversation
import com.weldsuite.weldchat.R
import com.weldsuite.weldchat.text
import com.weldsuite.weldchat.ui.BackButton
import com.weldsuite.weldchat.ui.ChatListDivider
import com.weldsuite.weldchat.ui.ChatNavigator
import com.weldsuite.weldchat.ui.EmptyIcon
import com.weldsuite.weldchat.ui.SavedListRow
import com.weldsuite.weldchat.ui.SwipeAction
import com.weldsuite.weldchat.ui.SwipeActions
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import org.weldsuite.core.LoadState
import org.weldsuite.ui.CenteredProgress
import org.weldsuite.ui.EmptyState
import org.weldsuite.ui.LoadErrorState
import org.weldsuite.ui.tagged

/**
 * Saved for later: the messages bookmarked from a conversation's actions,
 * in the chat list's rows. Tap to open the conversation, swipe to remove.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun SavedScreen(store: ChatStore, nav: ChatNavigator) {
    val scope = rememberCoroutineScope()
    var state by remember { mutableStateOf(LoadState<List<ChatBookmark>>()) }
    var refreshing by remember { mutableStateOf(false) }
    val names = store.memberNames
    val dms = store.dms

    suspend fun load() {
        state = state.copy(loading = true)
        state = try {
            LoadState(data = store.repository.listBookmarks(ChatLogic.SAVED_CAP))
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            LoadState(data = state.data, error = error)
        }
    }

    fun remove(bookmark: ChatBookmark) {
        state = state.copy(data = state.data?.filter { it.id != bookmark.id })
        store.env.scope.launch {
            try {
                store.repository.deleteBookmark(bookmark.id)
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
                title = { Text(stringResource(R.string.weldchat_saved_title)) },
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
            val bookmarks = state.data
            when {
                state.isFirstLoad -> CenteredProgress()
                bookmarks == null -> LoadErrorState(state.error, onRetry = { scope.launch { load() } })
                bookmarks.isEmpty() -> LazyColumn(Modifier.fillMaxSize()) { item { SavedEmptyState() } }
                else -> {
                    val known = DraftsLoader.known(store)
                    LazyColumn(Modifier.fillMaxSize().tagged("saved-list")) {
                        items(bookmarks, key = { it.id }) { bookmark ->
                            val name = SavedRules.bookmarkConversation(bookmark, dms).text()
                            SavedSwipeRow(
                                bookmark = bookmark,
                                conversation = known[bookmark.channelId],
                                names = names,
                                dms = dms,
                                onOpen = { nav.openConversation(bookmark.channelId, name, bookmark.channelType) },
                                onRemove = { remove(bookmark) },
                            )
                        }
                    }
                }
            }
        }
    }
}

/** A saved message in the chat list's row, under its line; swipe left to remove it. */
@Composable
fun SavedSwipeRow(
    bookmark: ChatBookmark,
    conversation: ChatListItem?,
    names: Map<String, String>,
    dms: List<DmConversation>,
    onOpen: () -> Unit,
    onRemove: () -> Unit,
) {
    SwipeActions(
        start = emptyList(),
        end = listOf(
            SwipeAction(
                stringResource(R.string.weldchat_saved_remove),
                Icons.Filled.Delete,
                MaterialTheme.colorScheme.error,
                "saved-remove-${bookmark.id}",
                onRemove,
            ),
        ),
    ) {
        Column(Modifier.clickable(onClick = onOpen).tagged("saved-row-${bookmark.id}")) {
            SavedListRow(bookmark, conversation, names, dms)
            ChatListDivider()
        }
    }
}

/** Nothing saved: how to save. */
@Composable
fun SavedEmptyState() {
    EmptyState(
        stringResource(R.string.weldchat_saved_empty_title),
        stringResource(R.string.weldchat_saved_empty_hint),
        icon = { EmptyIcon(Icons.Outlined.BookmarkBorder) },
    )
}
