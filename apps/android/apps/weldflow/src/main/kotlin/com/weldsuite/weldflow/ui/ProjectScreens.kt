package com.weldsuite.weldflow.ui

import android.webkit.WebView
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.CheckBox
import androidx.compose.material.icons.outlined.CoPresent
import androidx.compose.material.icons.outlined.FitScreen
import androidx.compose.material.icons.outlined.Remove
import androidx.compose.material.icons.outlined.ViewWeek
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableDoubleStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import com.weldsuite.weldflow.Board
import com.weldsuite.weldflow.BoardImage
import com.weldsuite.weldflow.FlowLogic
import com.weldsuite.weldflow.FlowRepository
import com.weldsuite.weldflow.FlowRoute
import com.weldsuite.weldflow.Project
import com.weldsuite.weldflow.R
import com.weldsuite.weldflow.TaskItem
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import org.weldsuite.core.AppEnvironment
import org.weldsuite.core.LoadState
import org.weldsuite.ui.IconButton
import org.weldsuite.ui.OutlinedButton
import org.weldsuite.ui.RealtimeRefresh
import org.weldsuite.ui.Tokens
import org.weldsuite.ui.tagged

/** Something loaded once, reloaded on pull or after a write; a failed reload keeps what was there. */
class Loader<T>(private val scope: kotlinx.coroutines.CoroutineScope, private val fetch: suspend () -> T) {
    private val stateFlow = MutableStateFlow(LoadState<T>(loading = true))
    val state: StateFlow<LoadState<T>> = stateFlow.asStateFlow()
    private val refreshingFlow = MutableStateFlow(false)
    val refreshing: StateFlow<Boolean> = refreshingFlow.asStateFlow()
    private var generation = 0

    fun load() {
        val forGeneration = ++generation
        stateFlow.update { it.copy(loading = true) }
        scope.launch {
            val result = runCatching { fetch() }
            if (forGeneration != generation) return@launch
            refreshingFlow.value = false
            result
                .onSuccess { value -> stateFlow.value = LoadState(data = value) }
                .onFailure { error -> stateFlow.update { it.copy(loading = false, error = error) } }
        }
    }

    fun refresh() {
        refreshingFlow.value = true
        load()
    }
}

// ── a project ───────────────────────────────────────────────────────────────

class ProjectViewModel(private val repository: FlowRepository, private val projectId: String) : ViewModel() {
    val project = Loader(viewModelScope) { repository.project(projectId) }
    private val filterFlow = MutableStateFlow("all")
    val filter: StateFlow<String> = filterFlow.asStateFlow()

    /** Top-level tasks; the first page offset-paged, the next ones by cursor. */
    val tasks = PagedList(viewModelScope, TaskItem::id) { _, cursor ->
        repository.projectTasks(projectId, filterFlow.value.takeIf { it != "all" }, cursor)
    }

    init {
        reload()
        viewModelScope.launch { repository.changes.drop(1).collect { reload() } }
    }

    fun reload() {
        project.load()
        tasks.load(reset = false)
    }

    fun refresh() {
        project.load()
        tasks.refresh()
    }

    fun setFilter(value: String) {
        if (value == filterFlow.value) return
        filterFlow.value = value
        tasks.load(reset = true)
    }
}

/** A project: its status, description and counts, its tasks by status, and the way to its whiteboards and a new task. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun ProjectScreen(env: AppEnvironment, model: ProjectViewModel, projectId: String, onBack: () -> Unit, open: (FlowRoute) -> Unit) {
    val projectState by model.project.state.collectAsStateWithLifecycle()
    val tasks by model.tasks.state.collectAsStateWithLifecycle()
    val filter by model.filter.collectAsStateWithLifecycle()
    RealtimeRefresh(env, FLOW_TOPICS) { model.reload() }
    val project = projectState.data
    FlowScaffold(
        title = project?.name ?: stringResource(R.string.weldflow_projects_title),
        subtitle = project?.code,
        onBack = onBack,
        actions = {
            if (project != null) {
                IconButton(onClick = { open(FlowRoute.Boards(projectId)) }, modifier = Modifier.tagged("open-boards")) {
                    Icon(Icons.Outlined.CoPresent, contentDescription = stringResource(R.string.weldflow_boards_open))
                }
                IconButton(onClick = { open(FlowRoute.NewTask(projectId)) }, modifier = Modifier.tagged("project-new-task")) {
                    Icon(Icons.Outlined.Add, contentDescription = stringResource(R.string.weldflow_projects_new_task))
                }
            }
        },
    ) { padding ->
        Box(Modifier.padding(padding).fillMaxSize()) {
            when {
                project == null && projectState.error == null -> FlowLoading(tag = "project-loading")
                project == null -> FlowLoadError(stringResource(R.string.weldflow_projects_not_found), projectState.error, onRetry = model::reload)
                else -> Column(Modifier.fillMaxSize()) {
                    ProjectHeader(project, filter, model::setFilter) { open(FlowRoute.SprintBoard(projectId)) }
                    HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
                    when {
                        tasks.loading && tasks.items.isEmpty() -> FlowLoading(tag = "project-tasks-loading")
                        tasks.error != null && tasks.items.isEmpty() ->
                            FlowLoadError(stringResource(R.string.weldflow_task_load_error), tasks.error, onRetry = { model.tasks.load(reset = true) })
                        else -> PagedColumn(
                            state = tasks,
                            onRefresh = model::refresh,
                            onLoadMore = model.tasks::loadMore,
                            tag = "project-task-list",
                            empty = {
                                FlowEmptyState(Icons.Outlined.CheckBox, stringResource(R.string.weldflow_projects_no_tasks_title), stringResource(R.string.weldflow_projects_no_tasks_description))
                            },
                            row = { task -> TaskRow(task, showProject = false, modifier = Modifier.tagged("project-task-row"), delivery = project.delivery) { open(FlowRoute.Task(projectId, task.id)) } },
                            key = TaskItem::id,
                        )
                    }
                }
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ProjectHeader(project: Project, filter: String, onFilter: (String) -> Unit, onOpenSprint: () -> Unit) {
    Column(Modifier.padding(horizontal = Tokens.Spacing.l).padding(bottom = Tokens.Spacing.m), verticalArrangement = Arrangement.spacedBy(Tokens.Spacing.m)) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.s)) {
            Box(Modifier.size(10.dp).background(storedColor(project.color), CircleShape))
            ProjectStatusBadge(project.status)
        }
        if (project.description != null) {
            Text(project.description, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 3)
        }
        Row(horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.s)) {
            Stat(stringResource(R.string.weldflow_projects_total), project.totalTasks.toString(), "stat-total", Modifier.weight(1f))
            Stat(stringResource(R.string.weldflow_projects_open), project.openTasks.toString(), "stat-open", Modifier.weight(1f))
            Stat(stringResource(R.string.weldflow_projects_completed), project.completedTasks.toString(), "stat-done", Modifier.weight(1f))
            Stat(
                stringResource(R.string.weldflow_projects_progress),
                stringResource(R.string.weldflow_common_progress_pct, FlowLogic.percent(project.progress)),
                "stat-progress",
                Modifier.weight(1f),
            )
        }
        if (project.delivery.usesSprints) {
            OutlinedButton(onClick = onOpenSprint, modifier = Modifier.fillMaxWidth().tagged("open-sprint-board")) {
                Icon(Icons.Outlined.ViewWeek, contentDescription = null, modifier = Modifier.padding(end = Tokens.Spacing.s).size(18.dp))
                Text(stringResource(R.string.weldflow_sprint_open))
            }
        }
        FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            FlowLogic.PROJECT_TASK_FILTERS.forEach { key -> FlowChip(taskFilterLabel(key), filter == key, "project-task-filter-$key") { onFilter(key) } }
        }
    }
}

@Composable
private fun Stat(label: String, value: String, tag: String, modifier: Modifier) {
    Column(
        modifier.background(MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.5f), RoundedCornerShape(Tokens.Radius.large)).padding(vertical = 10.dp).tagged(tag),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Text(value, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
        Text(label, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1)
    }
}

// ── whiteboards ─────────────────────────────────────────────────────────────

class BoardsViewModel(private val repository: FlowRepository, private val projectId: String) : ViewModel() {
    val boards = Loader(viewModelScope) { repository.boards(projectId) }
    val project = Loader(viewModelScope) { repository.project(projectId) }

    init {
        boards.load()
        project.load()
    }
}

/** A project's whiteboards, read only on the phone. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun BoardsScreen(env: AppEnvironment, model: BoardsViewModel, onBack: () -> Unit, open: (FlowRoute) -> Unit) {
    val state by model.boards.state.collectAsStateWithLifecycle()
    val refreshing by model.boards.refreshing.collectAsStateWithLifecycle()
    val project by model.project.state.collectAsStateWithLifecycle()
    RealtimeRefresh(env, listOf("project_whiteboard", "board")) { model.boards.load() }
    val locale = appLocale()
    FlowScaffold(title = stringResource(R.string.weldflow_boards_title), subtitle = project.data?.name, onBack = onBack) { padding ->
        Box(Modifier.padding(padding).fillMaxSize()) {
            val boards = state.data
            when {
                boards == null && state.error == null -> FlowLoading(tag = "boards-loading")
                boards == null -> FlowLoadError(stringResource(R.string.weldflow_boards_load_error), state.error, onRetry = model.boards::load)
                else -> PullToRefreshBox(isRefreshing = refreshing, onRefresh = model.boards::refresh, modifier = Modifier.fillMaxSize()) {
                    LazyColumn(Modifier.fillMaxSize().tagged("board-list")) {
                        if (boards.isEmpty()) {
                            item("empty") {
                                FlowEmptyState(Icons.Outlined.CoPresent, stringResource(R.string.weldflow_boards_empty_title), stringResource(R.string.weldflow_boards_empty_description))
                            }
                        }
                        items(boards, key = Board::id) { board ->
                            RecordRow(
                                title = board.name,
                                leading = { IconTile(Icons.Outlined.CoPresent) },
                                meta = board.updatedAt?.let { at ->
                                    stringResource(R.string.weldflow_boards_updated, longDate(at.atZone(java.time.ZoneId.systemDefault()).toLocalDate(), locale))
                                },
                                onClick = { open(FlowRoute.Board(board.id, board.name, board.legacy)) },
                                modifier = Modifier.tagged("project-board-row"),
                            )
                        }
                    }
                }
            }
        }
    }
}

class BoardViewModel(private val repository: FlowRepository, private val boardId: String, private val legacy: Boolean) : ViewModel() {
    /** Converted once at most: after the first render the board is a board. */
    private var converted = false
    val image = Loader(viewModelScope) {
        val image = repository.boardImage(boardId, legacy && !converted)
        converted = true
        image
    }

    init {
        image.load()
    }
}

/**
 * A whiteboard, read only: the board as it is now, drawn by the server as
 * one SVG, in a web view that scrolls both ways, with zoom buttons (and
 * pinch). Editing stays on the web.
 */
@Composable
fun BoardScreen(model: BoardViewModel, name: String?, onBack: () -> Unit) {
    val state by model.image.state.collectAsStateWithLifecycle()
    var zoom by rememberSaveable { mutableDoubleStateOf(1.0) }
    val title = name ?: stringResource(R.string.weldflow_boards_title)
    FlowScaffold(
        title = title,
        onBack = onBack,
        actions = {
            IconButton(onClick = { zoom = FlowLogic.nextZoom(zoom, up = false) }, modifier = Modifier.tagged("zoom-out")) {
                Icon(Icons.Outlined.Remove, contentDescription = stringResource(R.string.weldflow_boards_zoom_out))
            }
            IconButton(onClick = { zoom = 1.0 }, modifier = Modifier.tagged("zoom-fit")) {
                Icon(Icons.Outlined.FitScreen, contentDescription = stringResource(R.string.weldflow_boards_fit))
            }
            IconButton(onClick = { zoom = FlowLogic.nextZoom(zoom, up = true) }, modifier = Modifier.tagged("zoom-in")) {
                Icon(Icons.Outlined.Add, contentDescription = stringResource(R.string.weldflow_boards_zoom_in))
            }
        },
    ) { padding ->
        Box(Modifier.padding(padding).fillMaxSize()) {
            val image = state.data
            when {
                image == null && state.error == null -> FlowLoading(tag = "board-loading")
                image == null || FlowLogic.svgSize(image.svg) == null ->
                    FlowLoadError(stringResource(R.string.weldflow_boards_board_error), state.error, onRetry = model.image::load)
                else -> Column(Modifier.fillMaxSize()) {
                    BoardNote(image)
                    BoardView(image.svg, zoom, title, Modifier.fillMaxSize().tagged("board-image"))
                }
            }
        }
    }
}

@Composable
private fun BoardNote(image: BoardImage) {
    val viewOnly = stringResource(R.string.weldflow_boards_view_only)
    val text = if (image.drawn < image.elements) {
        stringResource(R.string.weldflow_common_joined, viewOnly, stringResource(R.string.weldflow_boards_partial, image.drawn.toString(), image.elements.toString()))
    } else {
        viewOnly
    }
    Text(
        text,
        style = MaterialTheme.typography.bodySmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        modifier = Modifier.fillMaxWidth().padding(horizontal = Tokens.Spacing.l, vertical = Tokens.Spacing.s).tagged("board-note"),
    )
}

/** The SVG in a web view: no script, no network, no files; only the image. */
@Composable
private fun BoardView(svg: String, zoom: Double, label: String, modifier: Modifier) {
    val background = MaterialTheme.colorScheme.surface
    val css = String.format("#%06X", 0xFFFFFF and background.toArgb())
    AndroidView(
        factory = { context ->
            WebView(context).apply {
                settings.javaScriptEnabled = false
                settings.allowFileAccess = false
                settings.allowContentAccess = false
                settings.blockNetworkLoads = true
                settings.builtInZoomControls = true
                settings.displayZoomControls = false
                settings.setSupportZoom(true)
                setBackgroundColor(background.toArgb())
            }
        },
        update = { view ->
            view.contentDescription = label
            val page = FlowLogic.boardPage(svg, zoom, css)
            if (view.tag != page.hashCode()) {
                view.tag = page.hashCode()
                view.loadDataWithBaseURL(null, page, "text/html", "UTF-8", null)
            }
        },
        modifier = modifier.semantics { contentDescription = label },
    )
}
