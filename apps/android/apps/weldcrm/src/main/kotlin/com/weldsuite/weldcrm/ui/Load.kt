package com.weldsuite.weldcrm.ui

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import com.weldsuite.weldcrm.CrmLogic
import com.weldsuite.weldcrm.CrmRepository
import com.weldsuite.weldcrm.Page
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.launch
import org.weldsuite.core.LoadState

/**
 * One read a screen shows: what was last loaded and how loading went. It
 * loads when the screen opens, quietly again when the repository records a
 * change or the screen comes back on display, and on [refresh] (pull to
 * refresh) with the spinner.
 */
@Stable
class Loader<T>(private val scope: CoroutineScope, private val fetch: suspend () -> T) {
    var state by mutableStateOf(LoadState<T>(loading = true))
        private set
    var refreshing by mutableStateOf(false)
        private set
    private var job: Job? = null

    fun load(showSpinner: Boolean = false) {
        job?.cancel()
        if (showSpinner) refreshing = true
        state = state.copy(loading = true)
        job = scope.launch {
            try {
                state = LoadState(fetch())
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (error: Exception) {
                state = LoadState(state.data, error = error)
            } finally {
                refreshing = false
            }
        }
    }

    fun refresh() = load(showSpinner = true)

    /** After the first load failed: start over with a spinner. */
    fun retry() {
        state = LoadState(loading = true)
        load()
    }

    /** Shows a value without a call (after a write that answered with the record). */
    fun set(value: T) {
        state = LoadState(value)
    }
}

/** A [Loader] for [keys], reloading quietly on the repository's changes and when the screen is back on display. */
@Composable
fun <T> rememberLoader(repository: CrmRepository, vararg keys: Any?, fetch: suspend () -> T): Loader<T> {
    val scope = rememberCoroutineScope()
    val latest by rememberUpdatedState(fetch)
    val loader = remember(*keys) { Loader(scope) { latest() } }
    LaunchedEffect(loader) { loader.load() }
    ReloadOnChange(repository, loader) { loader.load() }
    return loader
}

/** Calls [reload] when the repository records a change and when the screen returns to display (not the first time). */
@Composable
fun ReloadOnChange(repository: CrmRepository, key: Any?, reload: () -> Unit) {
    val latest by rememberUpdatedState(reload)
    LaunchedEffect(key) {
        repository.changes.drop(1).collect { latest() }
    }
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    LaunchedEffect(key, lifecycle) {
        var first = true
        lifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) {
            if (!first) latest()
            first = false
        }
    }
}

/** A paged list's state. */
data class PagedState<T>(
    val items: List<T> = emptyList(),
    val totalCount: Int = 0,
    val loading: Boolean = true,
    val refreshing: Boolean = false,
    val loadingMore: Boolean = false,
    val error: Throwable? = null,
    val hasMore: Boolean = false,
    val cursor: String? = null,
)

/**
 * A cursor-paginated list with a debounced server-side search, pull to
 * refresh, "Load more" at the end and a quiet reload on changes (the Expo
 * app's `usePagedList`). Only the latest request writes the state.
 */
@Stable
class PagedList<T>(private val scope: CoroutineScope, private val fetch: suspend (search: String, cursor: String?) -> Page<T>) {
    var state by mutableStateOf(PagedState<T>())
        private set
    var searchText by mutableStateOf("")
        private set
    private var search = ""
    private var generation = 0
    private var debounce: Job? = null

    fun setSearch(text: String) {
        searchText = text
        debounce?.cancel()
        debounce = scope.launch {
            if (text.isNotEmpty()) delay(CrmLogic.SEARCH_DEBOUNCE_MS)
            if (text.trim() != search) {
                search = text.trim()
                load(Mode.INITIAL)
            }
        }
    }

    enum class Mode { INITIAL, REFRESH, SILENT }

    fun load(mode: Mode = Mode.INITIAL) {
        val current = ++generation
        state = when (mode) {
            Mode.INITIAL -> state.copy(loading = true, error = null, items = if (state.items.isEmpty()) emptyList() else state.items)
            Mode.REFRESH -> state.copy(refreshing = true)
            Mode.SILENT -> state
        }
        scope.launch {
            try {
                val page = fetch(search, null)
                if (current != generation) return@launch
                state = PagedState(page.items, page.totalCount, loading = false, hasMore = page.hasMore, cursor = page.cursor)
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (error: Exception) {
                if (current != generation) return@launch
                state = state.copy(loading = false, refreshing = false, error = if (mode == Mode.SILENT && state.items.isNotEmpty()) state.error else error)
            }
        }
    }

    fun refresh() = load(Mode.REFRESH)

    fun retry() = load(Mode.INITIAL)

    fun loadMore() {
        val current = state
        val cursor = current.cursor
        if (!current.hasMore || current.loadingMore || current.loading || cursor == null) return
        state = current.copy(loadingMore = true)
        val forGeneration = generation
        scope.launch {
            try {
                val page = fetch(search, cursor)
                if (forGeneration != generation) return@launch
                val known = state.items.toSet()
                state = state.copy(items = state.items + page.items.filter { it !in known }, hasMore = page.hasMore, cursor = page.cursor, loadingMore = false)
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                if (forGeneration == generation) state = state.copy(loadingMore = false)
            }
        }
    }

    /** Takes an item out right away (after a delete), before the reload. */
    fun remove(predicate: (T) -> Boolean) {
        state = state.copy(items = state.items.filterNot(predicate), totalCount = (state.totalCount - 1).coerceAtLeast(0))
    }
}

/**
 * A [PagedList] that loads again from the first page when [keys] (a filter)
 * change, keeping its search, and reloads quietly on the repository's changes.
 */
@Composable
fun <T> rememberPagedList(repository: CrmRepository, vararg keys: Any?, fetch: suspend (search: String, cursor: String?) -> Page<T>): PagedList<T> {
    val scope = rememberCoroutineScope()
    val latest by rememberUpdatedState(fetch)
    val list = remember { PagedList(scope) { search, cursor -> latest(search, cursor) } }
    LaunchedEffect(*keys) { list.load() }
    ReloadOnChange(repository, list) { list.load(PagedList.Mode.SILENT) }
    return list
}
