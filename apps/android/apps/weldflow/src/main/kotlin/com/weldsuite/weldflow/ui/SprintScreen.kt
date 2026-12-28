package com.weldsuite.weldflow.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.snapping.rememberSnapFlingBehavior
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.SwapHoriz
import androidx.compose.material.icons.outlined.ViewWeek
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import com.weldsuite.weldflow.BoardColumn
import com.weldsuite.weldflow.FlowLogic
import com.weldsuite.weldflow.FlowRepository
import com.weldsuite.weldflow.FlowRoute
import com.weldsuite.weldflow.R
import com.weldsuite.weldflow.Sprint
import com.weldsuite.weldflow.SprintBoard
import com.weldsuite.weldflow.Stage
import com.weldsuite.weldflow.TaskItem
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.launch
import org.weldsuite.core.AppEnvironment
import org.weldsuite.ui.IconButton
import org.weldsuite.ui.ModalBottomSheet
import org.weldsuite.ui.RealtimeRefresh
import org.weldsuite.ui.Tokens
import org.weldsuite.ui.clickable
import org.weldsuite.ui.tagged

class SprintViewModel(private val repository: FlowRepository, projectId: String) : ViewModel() {
    val board = Loader(viewModelScope) { repository.sprintBoard(projectId) }

    private val movingFlow = MutableStateFlow<String?>(null)

    /** The item being moved to another column. */
    val moving: StateFlow<String?> = movingFlow.asStateFlow()

    init {
        board.load()
        viewModelScope.launch { repository.changes.drop(1).collect { board.load() } }
    }

    fun move(taskId: String, stageId: String, onError: (Throwable) -> Unit) {
        if (movingFlow.value != null) return
        movingFlow.value = taskId
        viewModelScope.launch {
            runCatching { repository.moveTask(taskId, stageId) }.onFailure(onError)
            movingFlow.value = null
        }
    }
}

/**
 * A project's active sprint: its dates, goal and progress, then the board's
 * columns side by side. A card opens its task; its button moves it to another
 * column. Planning and starting a sprint stay on the web.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun SprintScreen(
    env: AppEnvironment,
    model: SprintViewModel,
    projectId: String,
    userId: String,
    notify: (String) -> Unit,
    onBack: () -> Unit,
    open: (FlowRoute) -> Unit,
) {
    val state by model.board.state.collectAsStateWithLifecycle()
    val refreshing by model.board.refreshing.collectAsStateWithLifecycle()
    val moving by model.moving.collectAsStateWithLifecycle()
    var mine by rememberSaveable { mutableStateOf(false) }
    var movingFrom by rememberSaveable { mutableStateOf<String?>(null) }
    RealtimeRefresh(env, FLOW_TOPICS) { model.board.load() }
    val board = state.data
    val sprint = board?.sprint
    val moveFailed = stringResource(R.string.weldflow_sprint_move_failed)
    FlowScaffold(title = sprint?.name ?: stringResource(R.string.weldflow_sprint_title), onBack = onBack) { padding ->
        Box(Modifier.padding(padding).fillMaxSize()) {
            when {
                board == null && state.error == null -> FlowLoading(tag = "sprint-loading")
                board == null -> FlowLoadError(stringResource(R.string.weldflow_sprint_load_error), state.error, onRetry = model.board::load)
                else -> PullToRefreshBox(isRefreshing = refreshing, onRefresh = model.board::refresh, modifier = Modifier.fillMaxSize()) {
                    if (sprint == null) {
                        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).tagged("sprint-none")) {
                            FlowEmptyState(Icons.Outlined.ViewWeek, stringResource(R.string.weldflow_sprint_none), stringResource(R.string.weldflow_sprint_none_description))
                        }
                    } else {
                        Column(Modifier.fillMaxSize()) {
                            SprintHeader(sprint, board.items, mine) { mine = it }
                            HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
                            Columns(
                                board,
                                FlowLogic.boardColumns(board, userId.takeIf { mine }),
                                moving,
                                onOpen = { open(FlowRoute.Task(projectId, it.id)) },
                                onMove = { movingFrom = it.id },
                            )
                        }
                    }
                }
            }
        }
    }

    val item = board?.items?.firstOrNull { it.id == movingFrom }
    if (item != null) {
        MoveSheet(item, board, onDismiss = { movingFrom = null }) { stage ->
            movingFrom = null
            model.move(item.id, stage.id) { notify(errorText(it, moveFailed)) }
        }
    }
}

@Composable
private fun SprintHeader(sprint: Sprint, items: List<TaskItem>, mine: Boolean, onMine: (Boolean) -> Unit) {
    val locale = appLocale()
    val start = FlowLogic.day(sprint.startDate)
    val end = FlowLogic.day(sprint.endDate)
    val dates = if (start != null && end != null) stringResource(R.string.weldflow_sprint_dates, shortDate(start, locale), shortDate(end, locale)) else null
    val day = FlowLogic.sprintDay(sprint)?.let { (day, total) -> stringResource(R.string.weldflow_sprint_day, day.toString(), total.toString()) }
    val progress = FlowLogic.sprintProgress(items)
    Column(
        Modifier.fillMaxWidth().padding(horizontal = Tokens.Spacing.l).padding(bottom = Tokens.Spacing.m),
        verticalArrangement = Arrangement.spacedBy(Tokens.Spacing.s),
    ) {
        FlowLogic.joinSubtitle(dates, day)?.let {
            Text(it, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.tagged("sprint-dates"))
        }
        if (sprint.goal != null) {
            Text(
                stringResource(R.string.weldflow_sprint_goal, sprint.goal),
                style = MaterialTheme.typography.bodyMedium,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.tagged("sprint-goal"),
            )
        }
        if (progress.total > 0) {
            LinearProgressIndicator(
                progress = { progress.done.toFloat() / progress.total },
                modifier = Modifier.fillMaxWidth(),
                color = FlowColors.emerald.current(),
                trackColor = MaterialTheme.colorScheme.surfaceVariant,
                drawStopIndicator = {},
            )
            Text(
                stringResource(
                    if (progress.inPoints) R.string.weldflow_sprint_points_done else R.string.weldflow_sprint_items_done,
                    progress.done.toString(),
                    progress.total.toString(),
                ),
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.tagged("sprint-progress"),
            )
        }
        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            FlowChip(stringResource(R.string.weldflow_sprint_everyone), !mine, "sprint-everyone") { onMine(false) }
            FlowChip(stringResource(R.string.weldflow_sprint_mine), mine, "sprint-mine") { onMine(true) }
        }
    }
}

/** The columns side by side, each a list of its own; a swipe settles on a column, with the next one's edge in view. */
@Composable
private fun Columns(board: SprintBoard, columns: List<BoardColumn>, moving: String?, onOpen: (TaskItem) -> Unit, onMove: (TaskItem) -> Unit) {
    val state = rememberLazyListState()
    LazyRow(
        Modifier.fillMaxSize().tagged("sprint-board"),
        state = state,
        flingBehavior = rememberSnapFlingBehavior(state),
        contentPadding = PaddingValues(horizontal = Tokens.Spacing.l, vertical = Tokens.Spacing.m),
        horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.m),
    ) {
        items(columns, key = { it.stage.id }) { column ->
            Column(
                Modifier
                    .fillParentMaxWidth(0.86f)
                    .fillMaxHeight()
                    .background(MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.4f), RoundedCornerShape(Tokens.Radius.large)),
            ) {
                ColumnHeader(column)
                LazyColumn(
                    Modifier.fillMaxSize().tagged("sprint-column-${column.stage.status}"),
                    contentPadding = PaddingValues(start = Tokens.Spacing.s, end = Tokens.Spacing.s, bottom = Tokens.Spacing.m),
                    verticalArrangement = Arrangement.spacedBy(Tokens.Spacing.s),
                ) {
                    if (column.items.isEmpty()) {
                        item("empty") {
                            Text(
                                stringResource(R.string.weldflow_sprint_column_empty),
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                                modifier = Modifier.padding(horizontal = Tokens.Spacing.s, vertical = Tokens.Spacing.m),
                            )
                        }
                    }
                    items(column.items, key = TaskItem::id) { item ->
                        SprintCard(item, board, moving = moving == item.id, canMove = moving == null, onOpen = { onOpen(item) }, onMove = { onMove(item) })
                    }
                }
            }
        }
    }
}

@Composable
private fun ColumnHeader(column: BoardColumn) {
    Row(
        Modifier.fillMaxWidth().padding(horizontal = Tokens.Spacing.m, vertical = Tokens.Spacing.m),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.s),
    ) {
        Row(Modifier.weight(1f), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.s)) {
            StageDot(column.stage)
            Text(
                stageName(column.stage),
                style = MaterialTheme.typography.titleSmall,
                fontWeight = FontWeight.SemiBold,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f, fill = false),
            )
            Text(column.items.size.toString(), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        if (column.points > 0) {
            Text(
                pluralStringResource(R.plurals.weldflow_sprint_points, column.points, column.points),
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
    }
}

/** An item on the board: its type, title, epic, points, who it is assigned to and its priority. */
@Composable
private fun SprintCard(item: TaskItem, board: SprintBoard, moving: Boolean, canMove: Boolean, onOpen: () -> Unit, onMove: () -> Unit) {
    org.weldsuite.ui.Card(Modifier.fillMaxWidth()) {
        Row(
            Modifier.fillMaxWidth().clickable(onClick = onOpen).padding(start = Tokens.Spacing.m, top = Tokens.Spacing.s, bottom = Tokens.Spacing.m).tagged("sprint-card"),
            horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.s),
        ) {
            ItemTypeBadge(FlowLogic.itemType(item, board.delivery), board.delivery, Modifier.padding(top = Tokens.Spacing.s))
            Column(Modifier.weight(1f).padding(top = Tokens.Spacing.s), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text(item.title, style = MaterialTheme.typography.titleSmall, maxLines = 3, overflow = TextOverflow.Ellipsis)
                val points = item.storyPoints?.let { pluralStringResource(R.plurals.weldflow_sprint_points, it, it) }
                FlowLogic.joinSubtitle(FlowLogic.taskNumber(item.number), points)?.let { Detail(it) }
                item.epicId?.let(board.epics::get)?.let { Detail(it, FlowColors.violet.current()) }
                FlowLogic.assigneeDisplay(item, emptyList())?.let { Detail(it) }
                if (item.priority != "none") PriorityIndicator(item.priority, showLabel = true)
            }
            val label = stringResource(R.string.weldflow_sprint_move_item, item.title)
            IconButton(onClick = onMove, enabled = canMove, modifier = Modifier.tagged("sprint-move")) {
                if (moving) {
                    org.weldsuite.ui.CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp)
                } else {
                    Icon(Icons.Outlined.SwapHoriz, contentDescription = label, tint = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.size(20.dp))
                }
            }
        }
    }
}

@Composable
private fun Detail(text: String, color: Color = MaterialTheme.colorScheme.onSurfaceVariant) {
    Text(text, style = MaterialTheme.typography.bodySmall, color = color, maxLines = 1, overflow = TextOverflow.Ellipsis)
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun MoveSheet(item: TaskItem, board: SprintBoard, onDismiss: () -> Unit, onPick: (Stage) -> Unit) {
    val current = FlowLogic.stageOf(item, board.stages)
    ModalBottomSheet(onDismissRequest = onDismiss, modifier = Modifier.tagged("move-sheet")) {
        SheetHeader(stringResource(R.string.weldflow_sprint_move_to))
        Column(Modifier.verticalScroll(rememberScrollState())) {
            board.stages.forEach { stage ->
                SheetOption(
                    selected = stage.id == current?.id,
                    tag = "move-option-${stage.status}",
                    onClick = { if (stage.id == current?.id) onDismiss() else onPick(stage) },
                ) {
                    StageDot(stage)
                    Text(stageName(stage), style = MaterialTheme.typography.bodyLarge)
                }
            }
            Spacer(Modifier.height(Tokens.Spacing.l))
        }
    }
}

@Composable
private fun StageDot(stage: Stage) {
    Box(Modifier.size(10.dp).background(storedColor(stage.color, FlowLogic.STAGE_RGB), CircleShape))
}

/** A column's name: one the project never renamed in the app's language, any other as typed. */
@Composable
private fun stageName(stage: Stage): String =
    if (FlowLogic.isDefaultStage(stage)) taskStatusName(FlowLogic.taskStatusKey(stage.status)) else stage.name
