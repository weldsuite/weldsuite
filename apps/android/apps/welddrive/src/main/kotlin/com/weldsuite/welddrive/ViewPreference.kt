package com.weldsuite.welddrive

import android.content.Context
import androidx.core.content.edit
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/** The lists' order and layout, the same in every folder, kept on this phone. */
class ViewPreference(context: Context) {
    private val preferences = context.getSharedPreferences("welddrive.view", Context.MODE_PRIVATE)
    private val flow = MutableStateFlow(
        ViewOptions(
            sort = SortBy.entries.firstOrNull { it.name == preferences.getString("sort", null) } ?: SortBy.NAME,
            grid = preferences.getBoolean("grid", false),
        ),
    )
    val value: StateFlow<ViewOptions> = flow.asStateFlow()

    fun set(options: ViewOptions) {
        flow.value = options
        preferences.edit { putString("sort", options.sort.name).putBoolean("grid", options.grid) }
    }
}
