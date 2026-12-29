package com.weldsuite.welddrive.ui

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.weldsuite.welddrive.DriveLogic
import com.weldsuite.welddrive.DriveRepository
import com.weldsuite.welddrive.DriveSource
import com.weldsuite.welddrive.Listing
import com.weldsuite.welddrive.SearchFilter
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

data class DriveListState(
    val listing: Listing? = null,
    val loading: Boolean = true,
    val refreshing: Boolean = false,
    val error: Throwable? = null,
)

/** One list: a folder, a tab or the trash. Loads again after every change this app makes; the screen adds what others change. */
class DriveListModel(private val repository: DriveRepository, private val source: DriveSource) : ViewModel() {
    private val flow = MutableStateFlow(DriveListState())
    val state: StateFlow<DriveListState> = flow.asStateFlow()
    private var job: Job? = null

    init {
        load()
        viewModelScope.launch { repository.changes.drop(1).collect { load() } }
    }

    fun refresh() {
        flow.update { it.copy(refreshing = true) }
        load()
    }

    fun load() {
        job?.cancel()
        flow.update { it.copy(loading = true) }
        job = viewModelScope.launch {
            try {
                val listing = repository.load(source)
                repository.loadOwners(listing)
                flow.value = DriveListState(listing = listing, loading = false)
            } catch (exception: CancellationException) {
                throw exception
            } catch (exception: Exception) {
                flow.update { it.copy(loading = false, refreshing = false, error = exception) }
            }
        }
    }
}

/** What the search field finds, a moment after the last key. */
class SearchModel(private val repository: DriveRepository) : ViewModel() {
    private val queryFlow = MutableStateFlow("")
    val query: StateFlow<String> = queryFlow.asStateFlow()
    private val filterFlow = MutableStateFlow<SearchFilter>(SearchFilter.All)
    val filter: StateFlow<SearchFilter> = filterFlow.asStateFlow()
    private val flow = MutableStateFlow(DriveListState(loading = false))
    val state: StateFlow<DriveListState> = flow.asStateFlow()
    private var job: Job? = null

    init {
        viewModelScope.launch { repository.changes.drop(1).collect { search(wait = false) } }
    }

    fun setQuery(text: String) {
        queryFlow.value = text
        search(wait = true)
    }

    fun setFilter(filter: SearchFilter) {
        filterFlow.value = filter
        search(wait = false)
    }

    fun retry() = search(wait = false)

    private fun search(wait: Boolean) {
        job?.cancel()
        val text = queryFlow.value.trim()
        val filter = filterFlow.value
        // Nothing to look for until there are words or a filter.
        if (text.isEmpty() && filter == SearchFilter.All) {
            flow.value = DriveListState(loading = false)
            return
        }
        flow.update { it.copy(loading = true, error = null) }
        job = viewModelScope.launch {
            if (wait) delay(DriveLogic.SEARCH_DEBOUNCE_MS)
            try {
                val listing = repository.load(DriveSource.Search(text, filter))
                repository.loadOwners(listing)
                flow.value = DriveListState(listing = listing, loading = false)
            } catch (exception: CancellationException) {
                throw exception
            } catch (exception: Exception) {
                flow.value = DriveListState(loading = false, error = exception)
            }
        }
    }
}
