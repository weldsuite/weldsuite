package com.weldsuite.weldagent.ui

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.viewModelScope
import androidx.lifecycle.viewmodel.compose.viewModel
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import org.weldsuite.core.LoadState

/**
 * What a screen loads, kept while the screen is in the back stack: loaded
 * once, again on pull to refresh, and quietly when the screen comes back
 * (from a pushed screen, or the app from the background).
 */
class LoadModel<T>(private val fetch: suspend () -> T) : ViewModel() {
    var state by mutableStateOf(LoadState<T>(loading = true))
        private set
    var refreshing by mutableStateOf(false)
        private set

    private var job: Job? = null
    private var resumedBefore = false

    init {
        load()
    }

    /** Load again; what is on screen stays until the answer comes. */
    fun load() {
        job?.cancel()
        job = viewModelScope.launch {
            state = state.copy(loading = true)
            state = try {
                LoadState(data = fetch(), loading = false, error = null)
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (error: Exception) {
                state.copy(loading = false, error = error)
            }
            refreshing = false
        }
    }

    fun refresh() {
        refreshing = true
        load()
    }

    /** The screen is on top again: load quietly, except right after the first load. */
    fun resumed() {
        if (resumedBefore) load()
        resumedBefore = true
    }

    /** Change what is loaded in place (after a save), without asking the server. */
    fun update(transform: (T) -> T) {
        val data = state.data ?: return
        state = state.copy(data = transform(data))
    }
}

/** The [LoadModel] for [key], kept with the screen's back stack entry and reloaded when it comes back. */
@Composable
fun <T> rememberLoad(key: String, fetch: suspend () -> T): LoadModel<T> {
    val model: LoadModel<T> = viewModel(key = key) { LoadModel(fetch) }
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) { model.resumed() }
    return model
}
