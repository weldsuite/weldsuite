package com.weldsuite.weldcrm.ui

import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.CheckBox
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.VerticalDivider
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.weldsuite.weldcrm.CrmLogic
import com.weldsuite.weldcrm.CrmRepository
import com.weldsuite.weldcrm.CrmTask
import com.weldsuite.weldcrm.R
import com.weldsuite.weldcrm.TaskInput
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import org.weldsuite.ui.EmptyState
import org.weldsuite.ui.FloatingActionButton
import org.weldsuite.ui.Tokens
import org.weldsuite.ui.tagged

private const val TASKS_PAGE_SIZE = 100
private const val TASKS_SCOPE_MINE = "mine"
private const val TASKS_SCOPE_ALL = "all"

/**
 * The Tasks tab (the Expo app's `(tabs)/tasks`): my tasks or everyone's,
 * a search, the status filter with counts, and the tasks grouped by when
 * they're due (overdue, today, tomorrow, this week, later, no date,
 * completed). Ticking one marks it done at once and undoes that if the
 * server refuses. Home's "New task" (`TabRequests.createTask`) opens the
 * new-task sheet. Tags `tasks-search`, `scope-mine`, `scope-all`,
 * `status-<status>`, `task-row`, `task-toggle`, `task-add`.
 */
@Composable
fun TasksScreen(repository: CrmRepository, userId: String, requests: TabRequests, nav: CrmNav) {
    val scope = rememberCoroutineScope()
    var taskScope by rememberSaveable { mutableStateOf(TASKS_SCOPE_MINE) }
    var status by rememberSaveable { mutableStateOf<String?>(null) }
    var sheetOpen by remember { mutableStateOf(false) }
    var sheetTask by remember { mutableStateOf<CrmTask?>(null) }
    // Ticked tasks shown done before the server answers; dropped once a reload has the answer.
    var overrides by remember { mutableStateOf(mapOf<String, CrmTask>()) }
    var pending by remember { mutableStateOf(setOf<String>()) }

    val list = rememberPagedList(repository, taskScope, userId) { search, cursor ->
        repository.tasks(search, cursor, limit = TASKS_PAGE_SIZE, assigneeId = if (taskScope == TASKS_SCOPE_MINE) userId else null)
    }
    val state = list.state

    LaunchedEffect(state.items) { overrides = overrides.filterKeys { it in pending } }
    val loadFailed = stringResource(R.string.weldcrm_tasks_load_failed)
    LaunchedEffect(state.error) { if (state.error != null) nav.notify(loadFailed) }

    // Home's "New task" lands here with the request set.
    LaunchedEffect(requests.createTask) {
        if (requests.createTask) {
            requests.createTask = false
            sheetTask = null
            sheetOpen = true
        }
    }

    val tasks = state.items.map { overrides[it.id] ?: it }
    val filtered = tasks.filter { CrmLogic.matchesTaskFilters(it, list.searchText, status) }
    val groups = CrmLogic.groupTasks(filtered)

    val updateFailed = stringResource(R.string.weldcrm_tasks_update_failed)
    val toggle: (CrmTask) -> Unit = { task ->
        val next = if (task.completed) "todo" else "done"
        overrides = overrides + (task.id to task.copy(status = next, completed = next == "done"))
        pending = pending + task.id
        scope.launch {
            try {
                // The repository reloads the list after the write: a repeating task's next one shows up.
                val saved = repository.updateTask(task.id, TaskInput(status = next))
                overrides = overrides + (saved.id to saved)
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                overrides = overrides - task.id
                nav.notify(updateFailed)
            } finally {
                pending = pending - task.id
            }
        }
    }
    val openTask: (CrmTask?) -> Unit = { task ->
        sheetTask = task
        sheetOpen = true
    }

    val statusOptions = buildList<Triple<String?, String, Int>> {
        add(Triple(null, stringResource(R.string.weldcrm_tasks_filter_all), tasks.size))
        CrmLogic.TASK_STATUSES.forEach { key ->
            val count = tasks.count { it.status == key }
            if (count > 0 || key == status) add(Triple(key, taskStatusLabel(key), count))
        }
    }

    Page(
        title = stringResource(R.string.weldcrm_tasks_title_with_count, filtered.size),
        refreshing = state.refreshing,
        onRefresh = list::refresh,
        header = {
            SearchField(value = list.searchText, onChange = list::setSearch, placeholder = stringResource(R.string.weldcrm_tasks_search), tag = "tasks-search")
            Row(
                Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = Tokens.Spacing.l, vertical = Tokens.Spacing.xs),
                horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.s),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                FilterChip(
                    selected = taskScope == TASKS_SCOPE_MINE,
                    onClick = { taskScope = TASKS_SCOPE_MINE },
                    label = { Text(stringResource(R.string.weldcrm_tasks_scope_mine)) },
                    modifier = Modifier.tagged("scope-mine"),
                )
                FilterChip(
                    selected = taskScope == TASKS_SCOPE_ALL,
                    onClick = { taskScope = TASKS_SCOPE_ALL },
                    label = { Text(stringResource(R.string.weldcrm_tasks_scope_all)) },
                    modifier = Modifier.tagged("scope-all"),
                )
                VerticalDivider(Modifier.height(20.dp), color = MaterialTheme.colorScheme.outlineVariant)
                statusOptions.forEach { (key, label, count) ->
                    FilterChip(
                        selected = status == key,
                        onClick = { status = key },
                        label = { Text("$label $count") },
                        modifier = Modifier.tagged("status-${key ?: "all"}"),
                    )
                }
            }
        },
        floating = {
            FloatingActionButton(onClick = { openTask(null) }, modifier = Modifier.tagged("task-add")) {
                Icon(Icons.Outlined.Add, contentDescription = stringResource(R.string.weldcrm_tasks_add))
            }
        },
    ) {
        when {
            state.items.isEmpty() && state.loading -> loading()
            state.items.isEmpty() && state.error != null -> failed(state.error, list::retry)
            else -> {
                groups.forEach { (section, sectionTasks) ->
                    item("section-${section.name}") { SectionHeader(taskSectionLabel(section), sectionTasks.size) }
                    items(sectionTasks, key = { "task-${it.id}" }) { task ->
                        Box(Modifier.padding(horizontal = Tokens.Spacing.l)) {
                            TaskItem(task, onToggle = { toggle(task) }, onClick = { openTask(task) })
                        }
                    }
                }
                if (state.hasMore) {
                    item("more") {
                        // Reaching the end loads the next page, as the Expo list does on scroll.
                        LaunchedEffect(state.cursor) { list.loadMore() }
                        Box(Modifier.fillMaxWidth().padding(Tokens.Spacing.m), contentAlignment = Alignment.Center) {
                            if (state.loadingMore) {
                                CircularProgressIndicator(Modifier.size(24.dp))
                            } else {
                                TextButton(onClick = list::loadMore, modifier = Modifier.tagged("load-more")) { Text(stringResource(R.string.weldcrm_common_load_more)) }
                            }
                        }
                    }
                }
                if (filtered.isEmpty() && !state.loading) {
                    item("empty") {
                        EmptyState(
                            title = stringResource(R.string.weldcrm_tasks_empty_title),
                            description = stringResource(R.string.weldcrm_tasks_empty_text),
                            icon = { Icon(Icons.Outlined.CheckBox, contentDescription = null, tint = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.size(32.dp)) },
                        )
                    }
                }
            }
        }
    }

    if (sheetOpen) {
        TaskSheet(
            repository = repository,
            userId = userId,
            task = sheetTask,
            startEditing = false,
            defaultRecord = null,
            onDismiss = { sheetOpen = false },
            nav = nav,
        )
    }
}
