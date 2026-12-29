package com.weldsuite.weldflow.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.CheckBox
import androidx.compose.material.icons.outlined.Folder
import androidx.compose.material.icons.outlined.Settings
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import com.weldsuite.weldflow.Delivery
import com.weldsuite.weldflow.FlowLogic
import com.weldsuite.weldflow.FlowRepository
import com.weldsuite.weldflow.FlowRoute
import com.weldsuite.weldflow.MyTaskQuery
import com.weldsuite.weldflow.Project
import com.weldsuite.weldflow.ProjectQuery
import com.weldsuite.weldflow.R
import com.weldsuite.weldflow.TaskItem
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import org.weldsuite.core.AppEnvironment
import org.weldsuite.ui.RealtimeRefresh
import org.weldsuite.ui.Tokens
import org.weldsuite.ui.clickable
import org.weldsuite.ui.tagged

/** Home's numbers and short lists, all server totals (`pagination.totalCount`), so they stay right past one page. */
data class HomeData(
    val projects: List<Project>,
    val activeProjects: Int,
    val openTasks: List<TaskItem>,
    val openCount: Int,
    val assignedCount: Int,
    val overdueCount: Int,
    val doneCount: Int,
)

data class HomeUiState(val data: HomeData? = null, val loading: Boolean = true, val refreshing: Boolean = false, val error: Throwable? = null)

class HomeViewModel(private val repository: FlowRepository) : ViewModel() {
    private val stateFlow = MutableStateFlow(HomeUiState())
    val state: StateFlow<HomeUiState> = stateFlow.asStateFlow()
    private var generation = 0

    init {
        load()
        viewModelScope.launch { repository.changes.drop(1).collect { load() } }
    }

    fun refresh() {
        stateFlow.update { it.copy(refreshing = true) }
        load()
    }

    fun load() {
        val forGeneration = ++generation
        viewModelScope.launch {
            val result = runCatching {
                coroutineScope {
                    val open = MyTaskQuery(excludeStatus = FlowLogic.OPEN_EXCLUDED)
                    val projects = async { repository.projects(ProjectQuery(isActive = true), limit = 6, cursor = null) }
                    val tasks = async { repository.myTasks(open, page = 1, pageSize = 8) }
                    val all = async { repository.myTasks(MyTaskQuery(), page = 1, pageSize = 1) }
                    val overdue = async { repository.myTasks(open.copy(dueDateBucket = "overdue"), page = 1, pageSize = 1) }
                    val done = async { repository.myTasks(MyTaskQuery(status = "done"), page = 1, pageSize = 1) }
                    HomeData(
                        projects = projects.await().items,
                        activeProjects = projects.await().totalCount,
                        openTasks = tasks.await().items,
                        openCount = tasks.await().totalCount,
                        assignedCount = all.await().totalCount,
                        overdueCount = overdue.await().totalCount,
                        doneCount = done.await().totalCount,
                    )
                }
            }
            if (forGeneration != generation) return@launch
            result
                .onSuccess { data -> stateFlow.value = HomeUiState(data = data, loading = false) }
                .onFailure { error -> stateFlow.update { it.copy(loading = false, refreshing = false, error = error) } }
        }
    }
}

/** WeldFlow's home: the workspace's name, four counters, shortcuts, then recent projects and open tasks. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun HomeScreen(env: AppEnvironment, model: HomeViewModel, workspaceName: String?, open: (FlowRoute) -> Unit) {
    val state by model.state.collectAsStateWithLifecycle()
    RealtimeRefresh(env, FLOW_TOPICS) { model.load() }
    FlowScaffold(title = workspaceName ?: stringResource(R.string.weldflow_dashboard_title)) { padding ->
        Box(Modifier.padding(padding).fillMaxSize()) {
            val data = state.data
            when {
                data == null && state.loading -> FlowLoading(tag = "home-loading")
                data == null -> FlowLoadError(stringResource(R.string.weldflow_dashboard_load_error), state.error, onRetry = model::load)
                else -> PullToRefreshBox(isRefreshing = state.refreshing, onRefresh = model::refresh, modifier = Modifier.fillMaxSize()) {
                    LazyColumn(Modifier.fillMaxSize().tagged("home")) {
                        item("kpis") { Kpis(data, open) }
                        item("actions") { QuickActions(open) }
                        item("recent-projects") { GroupTitle(stringResource(R.string.weldflow_dashboard_recent_projects)) }
                        if (data.projects.isEmpty()) {
                            item("no-projects") {
                                FlowEmptyState(Icons.Outlined.Folder, stringResource(R.string.weldflow_dashboard_no_projects_title), stringResource(R.string.weldflow_dashboard_no_projects_description))
                            }
                        } else {
                            data.projects.forEach { project ->
                                item("p-${project.id}") { ProjectRow(project, Modifier.tagged("home-project-row")) { open(FlowRoute.Project(project.id)) } }
                            }
                        }
                        item("recent-tasks") { GroupTitle(stringResource(R.string.weldflow_dashboard_recent_tasks)) }
                        if (data.openTasks.isEmpty()) {
                            item("no-tasks") {
                                FlowEmptyState(Icons.Outlined.CheckBox, stringResource(R.string.weldflow_dashboard_no_tasks_title), stringResource(R.string.weldflow_dashboard_no_tasks_description))
                            }
                        } else {
                            data.openTasks.forEach { task ->
                                item("t-${task.id}") {
                                    TaskRow(task, showProject = true, modifier = Modifier.tagged("home-task-row")) {
                                        task.projectId?.let { open(FlowRoute.Task(it, task.id)) }
                                    }
                                }
                            }
                        }
                        item("bottom") { Box(Modifier.height(Tokens.Spacing.xl)) }
                    }
                }
            }
        }
    }
}

@Composable
private fun Kpis(data: HomeData, open: (FlowRoute) -> Unit) {
    Column(Modifier.padding(horizontal = Tokens.Spacing.l, vertical = Tokens.Spacing.s), verticalArrangement = Arrangement.spacedBy(Tokens.Spacing.s)) {
        Row(horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.s)) {
            KpiCard(
                stringResource(R.string.weldflow_dashboard_active_projects),
                data.activeProjects,
                pluralStringResource(R.plurals.weldflow_dashboard_project_count, data.activeProjects, data.activeProjects),
                tag = "kpi-active",
                modifier = Modifier.weight(1f),
            ) { open(FlowRoute.Projects) }
            KpiCard(
                stringResource(R.string.weldflow_dashboard_open_tasks),
                data.openCount,
                pluralStringResource(R.plurals.weldflow_dashboard_assigned_count, data.assignedCount, data.assignedCount),
                tag = "kpi-open",
                modifier = Modifier.weight(1f),
            ) { open(FlowRoute.MyTasks) }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.s)) {
            KpiCard(
                stringResource(R.string.weldflow_dashboard_overdue),
                data.overdueCount,
                pluralStringResource(R.plurals.weldflow_dashboard_task_count, data.overdueCount, data.overdueCount),
                tag = "kpi-overdue",
                warn = data.overdueCount > 0,
                modifier = Modifier.weight(1f),
            ) { open(FlowRoute.MyTasks) }
            KpiCard(
                stringResource(R.string.weldflow_dashboard_done),
                data.doneCount,
                pluralStringResource(R.plurals.weldflow_dashboard_task_count, data.doneCount, data.doneCount),
                tag = "kpi-done",
                modifier = Modifier.weight(1f),
                onClick = null,
            )
        }
    }
}

@Composable
private fun KpiCard(label: String, value: Int, sub: String, tag: String, modifier: Modifier = Modifier, warn: Boolean = false, onClick: (() -> Unit)?) {
    val content: @Composable () -> Unit = {
        Column(Modifier.padding(Tokens.Spacing.m), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(label, style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1)
            Text(
                value.toString(),
                style = MaterialTheme.typography.headlineSmall,
                fontWeight = FontWeight.Bold,
                color = if (warn) Tokens.Status.danger.current() else MaterialTheme.colorScheme.onSurface,
            )
            Text(sub, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
    }
    if (onClick != null) {
        org.weldsuite.ui.Card(onClick = onClick, modifier = modifier.tagged(tag)) { content() }
    } else {
        org.weldsuite.ui.Card(modifier = modifier.tagged(tag)) { content() }
    }
}

@Composable
private fun QuickActions(open: (FlowRoute) -> Unit) {
    Row(Modifier.fillMaxWidth().padding(horizontal = Tokens.Spacing.s, vertical = Tokens.Spacing.m)) {
        QuickAction(stringResource(R.string.weldflow_dashboard_projects), Icons.Outlined.Folder, "action-projects", Modifier.weight(1f)) { open(FlowRoute.Projects) }
        QuickAction(stringResource(R.string.weldflow_dashboard_my_tasks), Icons.Outlined.CheckBox, "action-my-tasks", Modifier.weight(1f)) { open(FlowRoute.MyTasks) }
        // My tasks with its project picker up: the first step of a new task.
        QuickAction(stringResource(R.string.weldflow_dashboard_new_task), Icons.Outlined.Add, "action-new-task", Modifier.weight(1f)) { open(FlowRoute.PickProjectForTask) }
        QuickAction(stringResource(R.string.weldflow_dashboard_settings), Icons.Outlined.Settings, "action-settings", Modifier.weight(1f)) { open(FlowRoute.Settings) }
    }
}


@Composable
private fun QuickAction(label: String, icon: ImageVector, tag: String, modifier: Modifier, onClick: () -> Unit) {
    Column(
        modifier.clickable(role = Role.Button, onClickLabel = label, onClick = onClick).padding(vertical = Tokens.Spacing.xs).tagged(tag),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(Tokens.Spacing.s),
    ) {
        Box(Modifier.size(52.dp).background(MaterialTheme.colorScheme.surfaceVariant, RoundedCornerShape(16.dp)), contentAlignment = Alignment.Center) {
            Icon(icon, contentDescription = null, tint = MaterialTheme.colorScheme.onSurface, modifier = Modifier.size(22.dp))
        }
        Text(label, style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

/** A section's title in a list. */
@Composable
fun GroupTitle(text: String) {
    Text(
        text,
        style = MaterialTheme.typography.titleSmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        modifier = Modifier.padding(start = Tokens.Spacing.l, end = Tokens.Spacing.l, top = Tokens.Spacing.l, bottom = Tokens.Spacing.xs),
    )
}

/** A project in a list: its colour, name and code, its tasks or end date, progress and status. */
@Composable
fun ProjectRow(project: Project, modifier: Modifier = Modifier, showEndDate: Boolean = false, onClick: () -> Unit) {
    val locale = appLocale()
    val end = FlowLogic.day(project.endDate)
    RecordRow(
        title = project.name,
        leading = { ColorSwatch(storedColor(project.color)) },
        subtitle = project.code,
        meta = if (showEndDate && end != null) {
            stringResource(R.string.weldflow_common_due_on, longDate(end, locale))
        } else {
            stringResource(R.string.weldflow_common_tasks_done, project.completedTasks.toString(), project.totalTasks.toString())
        },
        amount = stringResource(R.string.weldflow_common_progress_pct, FlowLogic.percent(project.progress)),
        badge = { ProjectStatusBadge(project.status) },
        onClick = onClick,
        modifier = modifier,
    )
}

/** A task in a list: its number with the project or subtask progress, its due date (red once overdue) and status. */
@Composable
fun TaskRow(task: TaskItem, showProject: Boolean, modifier: Modifier = Modifier, delivery: Delivery? = null, onClick: () -> Unit) {
    val agile = delivery?.takeIf { it.usesItemTypes }
    val points = if (agile == null) null else task.storyPoints?.let { pluralStringResource(R.plurals.weldflow_sprint_points, it, it) }
    val overdue = FlowLogic.isOverdue(task.dueDate, task.status)
    val second = if (showProject) {
        task.projectName
    } else if (task.subtaskCount > 0) {
        stringResource(R.string.weldflow_task_subtask_progress, task.completedSubtaskCount.toString(), task.subtaskCount.toString())
    } else {
        null
    }
    RecordRow(
        title = task.title,
        leading = {
            if (agile == null) {
                IconTile(Icons.Outlined.CheckBox, tint = FlowColors.blue.current())
            } else {
                ItemTypeBadge(FlowLogic.itemType(task, agile), agile, size = 36.dp)
            }
        },
        subtitle = FlowLogic.joinSubtitle(FlowLogic.taskNumber(task.number), points, second),
        meta = dueText(task.dueDate),
        metaColor = if (overdue) Tokens.Status.danger.current() else null,
        badge = { TaskStatusBadge(task.status) },
        onClick = onClick,
        modifier = modifier,
    )
}

