package com.weldsuite.weldflow.ui

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.KeyboardArrowLeft
import androidx.compose.material.icons.automirrored.outlined.KeyboardArrowRight
import androidx.compose.material.icons.outlined.Schedule
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import com.weldsuite.weldflow.FlowLogic
import com.weldsuite.weldflow.FlowRepository
import com.weldsuite.weldflow.FlowRoute
import com.weldsuite.weldflow.R
import com.weldsuite.weldflow.TimeEntry
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import org.weldsuite.core.LoadState
import org.weldsuite.core.AppEnvironment
import org.weldsuite.ui.RealtimeRefresh
import org.weldsuite.ui.Tokens
import org.weldsuite.ui.tagged
import java.time.LocalDate
import java.time.format.DateTimeFormatter

/** My time: the signed-in person's entries for one Monday-to-Sunday week. */
class TimeViewModel(private val repository: FlowRepository) : ViewModel() {
    val currentWeek: LocalDate = FlowLogic.weekOf(LocalDate.now()).start

    private val weekFlow = MutableStateFlow(currentWeek)
    val week: StateFlow<LocalDate> = weekFlow.asStateFlow()

    private val entriesFlow = MutableStateFlow(LoadState<List<TimeEntry>>(loading = true))
    val entries: StateFlow<LoadState<List<TimeEntry>>> = entriesFlow.asStateFlow()

    private val refreshingFlow = MutableStateFlow(false)
    val refreshing: StateFlow<Boolean> = refreshingFlow.asStateFlow()

    private var generation = 0

    init {
        load()
        viewModelScope.launch { repository.changes.drop(1).collect { load() } }
    }

    fun load() {
        val forGeneration = ++generation
        val from = weekFlow.value
        entriesFlow.update { it.copy(loading = true) }
        viewModelScope.launch {
            val result = runCatching { repository.timeEntries(from = from, to = from.plusDays(6)) }
            if (forGeneration != generation) return@launch
            refreshingFlow.value = false
            result
                .onSuccess { list -> entriesFlow.value = LoadState(data = list) }
                .onFailure { error -> entriesFlow.update { it.copy(loading = false, error = error) } }
        }
    }

    fun refresh() {
        refreshingFlow.value = true
        load()
    }

    /** Moves a week back or forward; never past the current week. */
    fun shift(weeks: Long) {
        val next = weekFlow.value.plusWeeks(weeks)
        if (next.isAfter(currentWeek)) return
        weekFlow.value = next
        entriesFlow.value = LoadState(loading = true)
        load()
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun TimeScreen(env: AppEnvironment, model: TimeViewModel, onBack: () -> Unit, open: (FlowRoute) -> Unit) {
    val week by model.week.collectAsStateWithLifecycle()
    val state by model.entries.collectAsStateWithLifecycle()
    val refreshing by model.refreshing.collectAsStateWithLifecycle()
    val locale = appLocale()
    val isCurrentWeek = week == model.currentWeek
    val days = FlowLogic.groupByDay(state.data.orEmpty())
    RealtimeRefresh(env, listOf("project_time_entry", "project_timesheet")) { model.load() }

    FlowScaffold(title = stringResource(R.string.weldflow_time_my_time), onBack = onBack) { padding ->
        Column(Modifier.padding(padding).fillMaxSize()) {
            Row(Modifier.fillMaxWidth().padding(horizontal = Tokens.Spacing.s, vertical = Tokens.Spacing.xs), verticalAlignment = Alignment.CenterVertically) {
                IconButton(onClick = { model.shift(-1) }, modifier = Modifier.tagged("week-previous")) {
                    Icon(Icons.AutoMirrored.Outlined.KeyboardArrowLeft, contentDescription = stringResource(R.string.weldflow_time_previous_week))
                }
                Column(Modifier.weight(1f), horizontalAlignment = Alignment.CenterHorizontally) {
                    Text(
                        if (isCurrentWeek) {
                            stringResource(R.string.weldflow_time_this_week)
                        } else {
                            stringResource(R.string.weldflow_time_week_of, shortDate(week, locale))
                        },
                        style = MaterialTheme.typography.titleMedium,
                        fontWeight = FontWeight.SemiBold,
                        modifier = Modifier.tagged("week-title"),
                    )
                    Text(
                        stringResource(R.string.weldflow_common_joined, stringResource(R.string.weldflow_time_week_total), minutesText(days.sumOf { it.minutes })),
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.tagged("week-total"),
                    )
                }
                IconButton(onClick = { model.shift(1) }, enabled = !isCurrentWeek, modifier = Modifier.tagged("week-next")) {
                    Icon(Icons.AutoMirrored.Outlined.KeyboardArrowRight, contentDescription = stringResource(R.string.weldflow_time_next_week))
                }
            }
            PullToRefreshBox(isRefreshing = refreshing, onRefresh = model::refresh, modifier = Modifier.fillMaxSize()) {
                when {
                    state.data == null && state.error == null -> FlowLoading(tag = "time-loading")
                    state.data == null -> FlowLoadError(stringResource(R.string.weldflow_time_load_error), state.error, onRetry = model::load)
                    days.isEmpty() -> Box(Modifier.fillMaxSize().verticalScroll(rememberScrollState())) {
                        FlowEmptyState(Icons.Outlined.Schedule, stringResource(R.string.weldflow_time_empty), stringResource(R.string.weldflow_time_empty_description), modifier = Modifier.tagged("time-empty"))
                    }
                    else -> Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(bottom = Tokens.Spacing.xl).tagged("time-list")) {
                        val dayFormat = DateTimeFormatter.ofPattern("EEEE d MMM", locale)
                        days.forEach { day ->
                            SectionCard(
                                title = day.date.format(dayFormat),
                                padded = false,
                                action = {
                                    Text(minutesText(day.minutes), style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.onSurfaceVariant)
                                },
                                modifier = Modifier.tagged("time-day"),
                            ) {
                                day.entries.forEach { entry -> EntryRow(entry, open) }
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun EntryRow(entry: TimeEntry, open: (FlowRoute) -> Unit) {
    val projectId = entry.projectId
    val taskId = entry.taskId
    val description = entry.description?.takeIf { it.isNotBlank() }
    RecordRow(
        title = entry.taskTitle ?: description ?: stringResource(R.string.weldflow_time_no_task),
        leading = { IconTile(Icons.Outlined.Schedule, tint = FlowColors.blue.current()) },
        subtitle = if (entry.taskTitle != null) description else null,
        meta = minutesText(entry.minutes),
        modifier = Modifier.tagged("time-entry-row"),
        onClick = if (projectId != null && taskId != null) ({ open(FlowRoute.Task(projectId, taskId)) }) else null,
    )
}
