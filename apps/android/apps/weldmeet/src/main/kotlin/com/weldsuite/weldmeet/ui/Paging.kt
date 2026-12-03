package com.weldsuite.weldmeet.ui

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import com.weldsuite.weldmeet.R
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.launch
import org.weldsuite.ui.CenteredProgress
import org.weldsuite.ui.LoadErrorState
import org.weldsuite.ui.Tokens
import org.weldsuite.ui.tagged

/** One page of a list: what it holds, whether there is more, and where the next page starts. */
data class Page<T>(val items: List<T>, val hasMore: Boolean, val cursor: String?)

/** A list loaded a page at a time, as the screens show it. A failed reload keeps what was loaded. */
class Paged<T>(private val scope: CoroutineScope, private val load: suspend (cursor: String?) -> Page<T>) {
    var items by mutableStateOf<List<T>?>(null)
        private set
    var error by mutableStateOf<Throwable?>(null)
        private set
    var refreshing by mutableStateOf(false)
        private set
    var loadMoreFailed by mutableStateOf(false)
        private set
    private var hasMore = false
    private var cursor: String? = null
    private var job: Job? = null
    private var moreJob: Job? = null

    fun refresh() {
        job?.cancel()
        moreJob?.cancel()
        refreshing = items != null
        job = scope.launch {
            try {
                val page = load(null)
                items = page.items
                hasMore = page.hasMore
                cursor = page.cursor
                error = null
                loadMoreFailed = false
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (failure: Exception) {
                error = failure
            } finally {
                refreshing = false
            }
        }
    }

    fun loadMore() {
        val current = items ?: return
        if (!hasMore || moreJob?.isActive == true || job?.isActive == true) return
        moreJob = scope.launch {
            try {
                val page = load(cursor)
                items = current + page.items
                hasMore = page.hasMore
                cursor = page.cursor
                loadMoreFailed = false
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                loadMoreFailed = true
            }
        }
    }

    /** Swap one item for its new version (or drop it with null). */
    fun replace(match: (T) -> Boolean, with: T?) {
        val current = items ?: return
        items = current.mapNotNull { if (match(it)) with else it }
    }
}

/**
 * A [Paged] list: a spinner first, the error with a retry, pull to refresh,
 * the next page near the end. [empty] shows when there's nothing.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun <T> PagedList(
    paged: Paged<T>,
    tag: String,
    empty: @Composable () -> Unit,
    modifier: Modifier = Modifier,
    header: (LazyListScope.() -> Unit)? = null,
    content: LazyListScope.(List<T>) -> Unit,
) {
    val items = paged.items
    if (items == null) {
        if (paged.error != null) LoadErrorState(paged.error, onRetry = paged::refresh) else CenteredProgress()
        return
    }
    val listState = rememberLazyListState()
    LaunchedEffect(listState, items.size) {
        snapshotFlow {
            val last = listState.layoutInfo.visibleItemsInfo.lastOrNull()?.index ?: 0
            last >= listState.layoutInfo.totalItemsCount - 5
        }
            .distinctUntilChanged()
            .collect { nearEnd -> if (nearEnd) paged.loadMore() }
    }
    PullToRefreshBox(isRefreshing = paged.refreshing, onRefresh = paged::refresh, modifier = modifier.fillMaxSize()) {
        LazyColumn(Modifier.fillMaxSize().tagged(tag), state = listState) {
            header?.invoke(this)
            if (items.isEmpty()) {
                item("empty") { empty() }
            } else {
                content(items)
            }
            if (paged.loadMoreFailed) {
                item("load-more") {
                    Box(Modifier.fillMaxWidth().padding(Tokens.Spacing.l), contentAlignment = Alignment.Center) {
                        TextButton(onClick = paged::loadMore) { Text(stringResource(R.string.weldmeet_list_load_more_error)) }
                    }
                }
            }
        }
    }
}

/** A small spinner where a button or a section loads. */
@Composable
fun InlineProgress(modifier: Modifier = Modifier) {
    Box(modifier.fillMaxWidth().padding(Tokens.Spacing.l), contentAlignment = Alignment.Center) {
        CircularProgressIndicator()
    }
}

/** Fills the space and puts [content] in the middle. */
@Composable
fun Centered(content: @Composable () -> Unit) {
    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) { content() }
}
