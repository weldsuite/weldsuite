package com.weldsuite.weldflow.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.CheckBox
import androidx.compose.material.icons.outlined.Folder
import androidx.compose.material.icons.outlined.Search
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import com.weldsuite.weldflow.FlowLogic
import com.weldsuite.weldflow.FlowRepository
import com.weldsuite.weldflow.FlowRoute
import com.weldsuite.weldflow.MyTaskQuery
import com.weldsuite.weldflow.Project
import com.weldsuite.weldflow.ProjectQuery
import com.weldsuite.weldflow.R
import com.weldsuite.weldflow.TaskItem
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.launch
import org.weldsuite.core.AppEnvironment
import org.weldsuite.ui.ModalBottomSheet
import org.weldsuite.ui.RealtimeRefresh
import org.weldsuite.ui.Tokens
import org.weldsuite.ui.tagged

/** A search field's text and the search it has settled on, after a pause in typing. */
class Search(private val scope: kotlinx.coroutines.CoroutineScope, private val onSettled: () -> Unit) {
    private val textFlow = MutableStateFlow("")
    val text: StateFlow<String> = textFlow.asStateFlow()
    var settled: String = ""
        private set
    private var job: Job? = null

    fun type(value: String) {
        textFlow.value = value
        job?.cancel()
        job = scope.launch {
            delay(FlowLogic.SEARCH_DEBOUNCE_MS)
            val trimmed = value.trim()
            if (trimmed != settled) {
                settled = trimmed
                onSettled()
            }
        }
    }
}

// ── projects ────────────────────────────────────────────────────────────────

class ProjectsViewModel(private val repository: FlowRepository) : ViewModel() {
    private val filterFlow = MutableStateFlow("all")
    val filter: StateFlow<String> = filterFlow.asStateFlow()
    val search: Search = Search(viewModelScope) { list.load(reset = true) }
    val list: PagedList<Project> = PagedList(viewModelScope, Project::id) { _, cursor ->
        val status = filterFlow.value.takeIf { it != "all" }
        repository.projects(ProjectQuery(search = search.settled.ifEmpty { null }, status = status), FlowLogic.PROJECTS_PAGE, cursor)
    }

    init {
        list.load(reset = true)
        viewModelScope.launch { repository.changes.drop(1).collect { list.load(reset = false) } }
    }

    fun setFilter(value: String) {
        if (value == filterFlow.value) return
        filterFlow.value = value
        list.load(reset = true)
    }
}

/** Projects: search, the status filter, and the pages. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun ProjectsScreen(env: AppEnvironment, model: ProjectsViewModel, open: (FlowRoute) -> Unit) {
    val state by model.list.state.collectAsStateWithLifecycle()
    val filter by model.filter.collectAsStateWithLifecycle()
    val text by model.search.text.collectAsStateWithLifecycle()
    RealtimeRefresh(env, FLOW_TOPICS) { model.list.load(reset = false) }
    FlowScaffold(title = stringResource(R.string.weldflow_projects_title)) { padding ->
        Column(Modifier.padding(padding).fillMaxSize()) {
            Column(Modifier.padding(horizontal = Tokens.Spacing.l).padding(bottom = Tokens.Spacing.m), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                FlowSearchField(text, model.search::type, stringResource(R.string.weldflow_projects_search_placeholder), tag = "projects-search")
                FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    FlowLogic.PROJECT_FILTERS.forEach { key ->
                        FlowChip(projectFilterLabel(key), filter == key, "project-filter-$key") { model.setFilter(key) }
                    }
                }
            }
            HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
            when {
                state.loading && state.items.isEmpty() -> FlowLoading(tag = "projects-loading")
                state.error != null && state.items.isEmpty() ->
                    FlowLoadError(stringResource(R.string.weldflow_projects_load_error), state.error, onRetry = { model.list.load(reset = true) })
                else -> PagedColumn(
                    state = state,
                    onRefresh = model.list::refresh,
                    onLoadMore = model.list::loadMore,
                    tag = "project-list",
                    empty = {
                        val query = model.search.settled
                        val (title, description) = when {
                            query.isNotEmpty() -> stringResource(R.string.weldflow_projects_no_search_results, query) to stringResource(R.string.weldflow_projects_no_results_description)
                            filter != "all" -> stringResource(R.string.weldflow_projects_no_filter_results) to stringResource(R.string.weldflow_projects_no_results_description)
                            else -> stringResource(R.string.weldflow_projects_empty_title) to stringResource(R.string.weldflow_projects_empty_description)
                        }
                        FlowEmptyState(if (query.isNotEmpty()) Icons.Outlined.Search else Icons.Outlined.Folder, title, description)
                    },
                    row = { project -> ProjectRow(project, Modifier.tagged("project-row"), showEndDate = true) { open(FlowRoute.Project(project.id)) } },
                    key = Project::id,
                )
            }
        }
    }
}

@Composable
private fun projectFilterLabel(key: String): String = when (key) {
    "Planning" -> stringResource(R.string.weldflow_projects_filter_planning)
    "Active" -> stringResource(R.string.weldflow_projects_filter_active)
    "OnHold" -> stringResource(R.string.weldflow_projects_filter_on_hold)
    "Completed" -> stringResource(R.string.weldflow_projects_filter_completed)
    else -> stringResource(R.string.weldflow_projects_filter_all)
}

// ── my tasks ────────────────────────────────────────────────────────────────

class MyTasksViewModel(private val repository: FlowRepository) : ViewModel() {
    private val filterFlow = MutableStateFlow("open")
    val filter: StateFlow<String> = filterFlow.asStateFlow()
    val search: Search = Search(viewModelScope) { list.load(reset = true) }

    /** "Open" is filtered on the server (`excludeStatus`), so the pages and counts agree. */
    val list: PagedList<TaskItem> = PagedList(viewModelScope, TaskItem::id) { page, _ ->
        val (status, exclude) = FlowLogic.myTaskStatus(filterFlow.value)
        repository.myTasks(MyTaskQuery(search = search.settled.ifEmpty { null }, status = status, excludeStatus = exclude), page, FlowLogic.TASKS_PAGE)
    }

    /** The active projects the "New task" picker offers. */
    val pickerProjects = PagedList(viewModelScope, Project::id) { _, cursor ->
        repository.projects(ProjectQuery(isActive = true), FlowLogic.PICKER_PAGE, cursor)
    }
    private var pickerLoaded = false

    init {
        list.load(reset = true)
        viewModelScope.launch { repository.changes.drop(1).collect { list.load(reset = false) } }
    }

    fun setFilter(value: String) {
        if (value == filterFlow.value) return
        filterFlow.value = value
        list.load(reset = true)
    }

    fun openPicker() {
        if (!pickerLoaded) {
            pickerLoaded = true
            pickerProjects.load(reset = true)
        }
    }
}

/** My tasks: search, the status filter, the pages, and "New task" by way of a project. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun MyTasksScreen(env: AppEnvironment, model: MyTasksViewModel, pickProject: Boolean, onPickedHandled: () -> Unit, open: (FlowRoute) -> Unit) {
    val state by model.list.state.collectAsStateWithLifecycle()
    val filter by model.filter.collectAsStateWithLifecycle()
    val text by model.search.text.collectAsStateWithLifecycle()
    var picking by rememberSaveable { mutableStateOf(false) }
    RealtimeRefresh(env, FLOW_TOPICS) { model.list.load(reset = false) }
    // Home's "New task" lands here with the picker up.
    LaunchedEffect(pickProject) {
        if (pickProject) {
            picking = true
            onPickedHandled()
        }
    }
    LaunchedEffect(picking) { if (picking) model.openPicker() }

    FlowScaffold(
        title = stringResource(R.string.weldflow_my_tasks_title),
        actions = {
            IconButton(onClick = { picking = true }, modifier = Modifier.tagged("new-task")) {
                Icon(Icons.Outlined.Add, contentDescription = stringResource(R.string.weldflow_my_tasks_new_task))
            }
        },
    ) { padding ->
        Column(Modifier.padding(padding).fillMaxSize()) {
            Column(Modifier.padding(horizontal = Tokens.Spacing.l).padding(bottom = Tokens.Spacing.m), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                FlowSearchField(text, model.search::type, stringResource(R.string.weldflow_my_tasks_search_placeholder), tag = "my-tasks-search")
                FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    FlowLogic.MY_TASK_FILTERS.forEach { key ->
                        FlowChip(taskFilterLabel(key), filter == key, "task-filter-$key") { model.setFilter(key) }
                    }
                }
            }
            HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
            when {
                state.loading && state.items.isEmpty() -> FlowLoading(tag = "my-tasks-loading")
                state.error != null && state.items.isEmpty() ->
                    FlowLoadError(stringResource(R.string.weldflow_my_tasks_load_error), state.error, onRetry = { model.list.load(reset = true) })
                else -> PagedColumn(
                    state = state,
                    onRefresh = model.list::refresh,
                    onLoadMore = model.list::loadMore,
                    tag = "my-task-list",
                    empty = {
                        val query = model.search.settled
                        val (title, description) = when {
                            query.isNotEmpty() -> stringResource(R.string.weldflow_my_tasks_no_search_results, query) to stringResource(R.string.weldflow_my_tasks_no_results_description)
                            filter != "open" -> stringResource(R.string.weldflow_my_tasks_no_filter_results) to stringResource(R.string.weldflow_my_tasks_no_results_description)
                            else -> stringResource(R.string.weldflow_my_tasks_empty_title) to stringResource(R.string.weldflow_my_tasks_empty_description)
                        }
                        FlowEmptyState(if (query.isNotEmpty()) Icons.Outlined.Search else Icons.Outlined.CheckBox, title, description)
                    },
                    row = { task ->
                        TaskRow(task, showProject = true, modifier = Modifier.tagged("my-task-row")) {
                            task.projectId?.let { open(FlowRoute.Task(it, task.id)) }
                        }
                    },
                    key = TaskItem::id,
                )
            }
        }
    }

    if (picking) {
        ProjectPickerSheet(model, onDismiss = { picking = false }) { project ->
            picking = false
            open(FlowRoute.NewTask(project.id))
        }
    }
}

/** A filter chip's label: the status filters My tasks and a project share. */
@Composable
fun taskFilterLabel(key: String): String = when (key) {
    "open" -> stringResource(R.string.weldflow_my_tasks_filter_open)
    "todo" -> stringResource(R.string.weldflow_my_tasks_filter_todo)
    "in_progress" -> stringResource(R.string.weldflow_my_tasks_filter_in_progress)
    "review" -> stringResource(R.string.weldflow_my_tasks_filter_in_review)
    "done" -> stringResource(R.string.weldflow_my_tasks_filter_done)
    else -> stringResource(R.string.weldflow_projects_filter_all)
}

/** "Pick a project": a new task lives in a project (`POST /api/tasks/projects/{projectId}`). */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun ProjectPickerSheet(model: MyTasksViewModel, onDismiss: () -> Unit, onPick: (Project) -> Unit) {
    val state by model.pickerProjects.state.collectAsStateWithLifecycle()
    ModalBottomSheet(onDismissRequest = onDismiss, modifier = Modifier.tagged("project-picker")) {
        SheetHeader(stringResource(R.string.weldflow_my_tasks_pick_project), stringResource(R.string.weldflow_common_cancel), "project-picker-cancel", onDismiss)
        Box(Modifier.fillMaxWidth().fillMaxHeight(0.7f)) {
            when {
                state.loading && state.items.isEmpty() -> FlowLoading()
                state.error != null && state.items.isEmpty() ->
                    FlowLoadError(stringResource(R.string.weldflow_projects_load_error), state.error, onRetry = { model.pickerProjects.load(reset = true) })
                else -> PagedColumn(
                    state = state,
                    onRefresh = model.pickerProjects::refresh,
                    onLoadMore = model.pickerProjects::loadMore,
                    tag = "picker-list",
                    empty = {
                        Text(
                            stringResource(R.string.weldflow_my_tasks_no_projects),
                            style = MaterialTheme.typography.bodyMedium,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            textAlign = TextAlign.Center,
                            modifier = Modifier.fillMaxWidth().padding(Tokens.Spacing.xl),
                        )
                    },
                    row = { project ->
                        RecordRow(
                            title = project.name,
                            leading = { ColorSwatch(storedColor(project.color), size = 32.dp) },
                            subtitle = project.code,
                            badge = { ProjectStatusBadge(project.status) },
                            onClick = { onPick(project) },
                            modifier = Modifier.tagged("picker-project-row"),
                        )
                    },
                    key = Project::id,
                )
            }
        }
    }
}
