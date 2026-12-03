package com.weldsuite.weldflow.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.weldsuite.weldflow.FlowLogic
import com.weldsuite.weldflow.Page
import com.weldsuite.weldflow.R
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import org.weldsuite.ui.Tokens
import org.weldsuite.ui.tagged

/** A paged list as a screen shows it. */
data class PagedState<T>(
    val items: List<T> = emptyList(),
    /** Nothing shown yet for these filters. */
    val loading: Boolean = true,
    val refreshing: Boolean = false,
    val loadingMore: Boolean = false,
    /** The next page didn't load; the list offers to try again. */
    val loadMoreFailed: Boolean = false,
    val error: Throwable? = null,
    val hasMore: Boolean = false,
)

/**
 * A list loaded a page at a time: from the first page again on a reset or a
 * refresh, the next one near the end. [fetch] gets the 1-based page number
 * (offset paging, `/api/my-tasks`) and the previous page's cursor (keyset
 * paging); an answer to an older load is dropped.
 */
class PagedList<T>(
    private val scope: CoroutineScope,
    private val id: (T) -> String,
    private val fetch: suspend (page: Int, cursor: String?) -> Page<T>,
) {
    private val stateFlow = MutableStateFlow(PagedState<T>())
    val state: StateFlow<PagedState<T>> = stateFlow.asStateFlow()

    private var generation = 0
    private var page = 0
    private var cursor: String? = null

    /** The first page; [reset] empties the list first (new filters), else it stays while loading. */
    fun load(reset: Boolean) {
        val forGeneration = ++generation
        if (reset) stateFlow.update { it.copy(items = emptyList(), loading = true, error = null, hasMore = false, loadMoreFailed = false) }
        scope.launch {
            val result = runCatching { fetch(1, null) }
            if (forGeneration != generation) return@launch
            result
                .onSuccess { first ->
                    page = 1
                    cursor = first.cursor
                    stateFlow.update {
                        it.copy(
                            items = FlowLogic.merge(emptyList(), first.items, id),
                            hasMore = first.hasMore,
                            loading = false,
                            refreshing = false,
                            loadingMore = false,
                            loadMoreFailed = false,
                            error = null,
                        )
                    }
                }
                .onFailure { error -> stateFlow.update { it.copy(loading = false, refreshing = false, loadingMore = false, error = error) } }
        }
    }

    /** Pull to refresh. */
    fun refresh() {
        stateFlow.update { it.copy(refreshing = true) }
        load(reset = false)
    }

    fun loadMore() {
        val current = stateFlow.value
        if (!current.hasMore || current.loadingMore || current.loading) return
        stateFlow.update { it.copy(loadingMore = true, loadMoreFailed = false) }
        val forGeneration = generation
        val next = page + 1
        val after = cursor
        scope.launch {
            val result = runCatching { fetch(next, after) }
            if (forGeneration != generation) return@launch
            result
                .onSuccess { more ->
                    page = next
                    cursor = more.cursor
                    stateFlow.update { it.copy(items = FlowLogic.merge(it.items, more.items, id), hasMore = more.hasMore, loadingMore = false) }
                }
                .onFailure { stateFlow.update { it.copy(loadingMore = false, loadMoreFailed = true) } }
        }
    }
}

/**
 * A pulled-to-refresh list that asks for the next page near its end, with
 * the footer spinner or "try again", and [empty] when there is nothing.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun <T> PagedColumn(
    state: PagedState<T>,
    onRefresh: () -> Unit,
    onLoadMore: () -> Unit,
    tag: String,
    empty: @Composable () -> Unit,
    modifier: Modifier = Modifier,
    header: (LazyListScope.() -> Unit)? = null,
    row: @Composable (T) -> Unit,
    key: (T) -> String,
) {
    val listState = rememberLazyListState()
    LaunchedEffect(listState, state.items.size) {
        snapshotFlow {
            val last = listState.layoutInfo.visibleItemsInfo.lastOrNull()?.index ?: 0
            last >= listState.layoutInfo.totalItemsCount - 5
        }
            .distinctUntilChanged()
            .collect { nearEnd -> if (nearEnd) onLoadMore() }
    }
    PullToRefreshBox(isRefreshing = state.refreshing, onRefresh = onRefresh, modifier = modifier.fillMaxSize()) {
        LazyColumn(Modifier.fillMaxSize().tagged(tag), state = listState) {
            header?.invoke(this)
            if (state.items.isEmpty()) {
                item("empty") { empty() }
            } else {
                state.items.forEach { item -> item(key(item)) { row(item) } }
            }
            if (state.loadMoreFailed) {
                item("load-more-failed") {
                    Text(
                        stringResource(R.string.weldflow_common_something_went_wrong) + " " + stringResource(R.string.weldflow_common_try_again),
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        textAlign = TextAlign.Center,
                        modifier = Modifier.fillMaxWidth().clickable(onClick = onLoadMore).padding(Tokens.Spacing.l).tagged("load-more-retry"),
                    )
                }
            }
            if (state.loadingMore) {
                item("loading-more") {
                    Box(Modifier.fillMaxWidth().padding(Tokens.Spacing.l), contentAlignment = Alignment.Center) {
                        CircularProgressIndicator(Modifier.size(20.dp), color = MaterialTheme.colorScheme.onSurfaceVariant, strokeWidth = 2.dp)
                    }
                }
            }
        }
    }
}
