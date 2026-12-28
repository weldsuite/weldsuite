package com.weldsuite.weldflow.ui

import org.weldsuite.ui.ink
import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.CheckBox
import androidx.compose.material.icons.outlined.Delete
import androidx.compose.material.icons.outlined.Edit
import androidx.compose.material.icons.outlined.PlayArrow
import androidx.compose.material.icons.outlined.Stop
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import com.weldsuite.weldflow.Delivery
import com.weldsuite.weldflow.FlowLogic
import com.weldsuite.weldflow.FlowRepository
import com.weldsuite.weldflow.FlowRoute
import com.weldsuite.weldflow.R
import com.weldsuite.weldflow.TaskItem
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import org.weldsuite.core.AppEnvironment
import org.weldsuite.core.api.ApiException
import org.weldsuite.ui.Button
import org.weldsuite.ui.CircularProgressIndicator
import org.weldsuite.ui.IconButton
import org.weldsuite.ui.ModalBottomSheet
import org.weldsuite.ui.OutlinedButton
import org.weldsuite.ui.OutlinedTextField
import org.weldsuite.ui.RealtimeRefresh
import org.weldsuite.ui.TextButton
import org.weldsuite.ui.Tokens
import org.weldsuite.ui.clickable
import org.weldsuite.ui.tagged

/** The server's own message for a refused write (a 4xx with a code), else [fallback]. */
fun errorText(error: Throwable, fallback: String): String {
    val api = error as? ApiException ?: return fallback
    val status = api.status ?: return fallback
    val message = api.message
    return if (api.code != null && status in 400..499 && !message.isNullOrBlank()) message else fallback
}

class TaskViewModel(private val repository: FlowRepository, private val projectId: String, private val taskId: String) : ViewModel() {
    val task = Loader(viewModelScope) { repository.task(taskId) }
    val members = Loader(viewModelScope) { repository.members(projectId) }
    val subtasks = Loader(viewModelScope) { repository.subtasks(taskId) }

    /** The project, for its delivery setting: whether tasks have a type, an epic and points. */
    val project = Loader(viewModelScope) { repository.project(projectId) }

    private val epicTitleFlow = MutableStateFlow<String?>(null)

    /** The title of the epic or feature that holds the task. */
    val epicTitle: StateFlow<String?> = epicTitleFlow.asStateFlow()

    /** The signed-in person's entries on this task, for "You logged …". */
    val entries = Loader(viewModelScope) { repository.timeEntries(taskId = taskId) }
    val timer = repository.timer

    private val busyFlow = MutableStateFlow(false)
    val busy: StateFlow<Boolean> = busyFlow.asStateFlow()

    init {
        reload()
        members.load()
        project.load()
        viewModelScope.launch {
            task.state.map { it.data?.epicId }.distinctUntilChanged().collectLatest { id ->
                epicTitleFlow.value = null
                epicTitleFlow.value = id?.let { runCatching { repository.task(it).title }.getOrNull() }
            }
        }
        viewModelScope.launch { runCatching { repository.refreshTimer() } }
        viewModelScope.launch { repository.changes.drop(1).collect { reload() } }
    }

    fun reload() {
        task.load()
        subtasks.load()
        entries.load()
    }

    fun refresh() {
        task.refresh()
        subtasks.load()
        entries.load()
        viewModelScope.launch { runCatching { repository.refreshTimer(force = true) } }
    }

    private fun run(onError: (Throwable) -> Unit, block: suspend () -> Unit) {
        if (busyFlow.value) return
        busyFlow.value = true
        viewModelScope.launch {
            runCatching { block() }.onFailure(onError)
            busyFlow.value = false
        }
    }

    fun setStatus(status: String, onError: (Throwable) -> Unit) = run(onError) { repository.setStatus(taskId, status) }

    fun start(onError: (Throwable) -> Unit) = run(onError) { repository.startTimer(projectId, taskId) }

    fun stop(onStopped: (Double) -> Unit, onError: (Throwable) -> Unit) = run(onError) { onStopped(repository.stopTimer()) }

    /** Stops the timer running on another task (it is saved), then starts one here. */
    fun switchHere(onStopped: (Double) -> Unit, onError: (Throwable) -> Unit) = run(onError) {
        onStopped(repository.stopTimer())
        repository.startTimer(projectId, taskId)
    }

    fun discard(onError: (Throwable) -> Unit) = run(onError) { repository.discardTimer() }

    fun logTime(day: LocalDate, minutes: Int, note: String, onDone: () -> Unit, onError: (Throwable) -> Unit) = run(onError) {
        repository.logTime(projectId, taskId, day, minutes, note)
        onDone()
    }
}

/** A task: its status and priority, description, details, time, subtasks and tags. */
@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
fun TaskScreen(
    env: AppEnvironment,
    model: TaskViewModel,
    projectId: String,
    notify: (String) -> Unit,
    onBack: () -> Unit,
    open: (FlowRoute) -> Unit,
) {
    val state by model.task.state.collectAsStateWithLifecycle()
    val refreshing by model.task.refreshing.collectAsStateWithLifecycle()
    val members by model.members.state.collectAsStateWithLifecycle()
    val project by model.project.state.collectAsStateWithLifecycle()
    val epicTitle by model.epicTitle.collectAsStateWithLifecycle()
    var statusSheet by rememberSaveable { mutableStateOf(false) }
    RealtimeRefresh(env, FLOW_TOPICS) { model.reload() }
    val task = state.data
    val updateFailed = stringResource(R.string.weldflow_task_update_failed)
    FlowScaffold(
        title = task?.title ?: stringResource(R.string.weldflow_app_name),
        subtitle = task?.let { FlowLogic.taskNumber(it.number) },
        onBack = onBack,
        actions = {
            if (task != null) {
                IconButton(onClick = { open(FlowRoute.EditTask(projectId, task.id)) }, modifier = Modifier.tagged("edit-task")) {
                    Icon(Icons.Outlined.Edit, contentDescription = stringResource(R.string.weldflow_task_edit))
                }
            }
        },
    ) { padding ->
        Box(Modifier.padding(padding).fillMaxSize()) {
            when {
                task == null && state.error == null -> FlowLoading(tag = "task-loading")
                task == null -> FlowLoadError(stringResource(R.string.weldflow_task_not_found), state.error, onRetry = model::reload)
                else -> PullToRefreshBox(isRefreshing = refreshing, onRefresh = model::refresh, modifier = Modifier.fillMaxSize()) {
                    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(bottom = Tokens.Spacing.xl).tagged("task-detail")) {
                        Row(
                            Modifier.padding(horizontal = Tokens.Spacing.l, vertical = Tokens.Spacing.s),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.m),
                        ) {
                            val changeStatus = stringResource(R.string.weldflow_task_change_status)
                            Box(
                                Modifier
                                    .clickable(onClickLabel = changeStatus) { statusSheet = true }
                                    .semantics { contentDescription = changeStatus }
                                    .tagged("task-status"),
                            ) { TaskStatusBadge(task.status) }
                            PriorityIndicator(task.priority, showLabel = true)
                        }
                        if (task.description != null) {
                            SectionCard(stringResource(R.string.weldflow_task_description)) {
                                Text(task.description, style = MaterialTheme.typography.bodyLarge, modifier = Modifier.tagged("task-description"))
                            }
                        }
                        Details(task, members.data.orEmpty(), project.data?.delivery, epicTitle) { open(FlowRoute.Task(projectId, it)) }
                        TimeCard(model, task, notify)
                        if (task.subtaskCount > 0) Subtasks(model, projectId, project.data?.delivery, open)
                        if (task.tags.isNotEmpty()) {
                            SectionCard(stringResource(R.string.weldflow_task_tags)) {
                                FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                    task.tags.forEach { tag ->
                                        Text(
                                            tag,
                                            style = MaterialTheme.typography.labelMedium,
                                            modifier = Modifier.background(MaterialTheme.colorScheme.surfaceVariant, RoundedCornerShape(12.dp)).padding(horizontal = 10.dp, vertical = 4.dp),
                                        )
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    if (statusSheet && task != null) {
        ModalBottomSheet(onDismissRequest = { statusSheet = false }, modifier = Modifier.tagged("status-sheet")) {
            SheetHeader(stringResource(R.string.weldflow_task_change_status))
            FlowLogic.TASK_STATUSES.forEach { status ->
                SheetOption(selected = status == task.status, tag = "status-option-$status", onClick = {
                    statusSheet = false
                    if (status != task.status) model.setStatus(status) { notify(errorText(it, updateFailed)) }
                }) { Text(taskStatusName(status), style = MaterialTheme.typography.bodyLarge) }
            }
            Spacer(Modifier.height(Tokens.Spacing.l))
        }
    }
}

@Composable
private fun Details(
    task: TaskItem,
    members: List<com.weldsuite.weldflow.ProjectMember>,
    delivery: Delivery?,
    epicTitle: String?,
    onOpenEpic: (String) -> Unit,
) {
    val locale = appLocale()
    SectionCard(stringResource(R.string.weldflow_task_details)) {
        if (delivery?.usesItemTypes == true) AgileDetails(task, delivery, epicTitle, onOpenEpic)
        FlowLogic.assigneeDisplay(task, members)?.let { DetailRow(stringResource(R.string.weldflow_task_assignee), it, Modifier.tagged("task-assignee")) }
        FlowLogic.day(task.dueDate)?.let { DetailRow(stringResource(R.string.weldflow_task_due_date), longDate(it, locale), Modifier.tagged("task-due")) }
        DetailRow(stringResource(R.string.weldflow_task_priority), priorityName(task.priority))
        task.estimatedHours?.let { hours ->
            val shown = hours.toDoubleOrNull()?.let(FlowLogic::trimNumber) ?: hours
            DetailRow(stringResource(R.string.weldflow_task_estimate), stringResource(R.string.weldflow_task_estimate_hours, shown))
        }
    }
}

/** What an item has in a project with item types: its type, its epic (a tap opens it) and its story points. */
@Composable
private fun AgileDetails(task: TaskItem, delivery: Delivery, epicTitle: String?, onOpenEpic: (String) -> Unit) {
    val type = FlowLogic.itemType(task, delivery)
    Row(
        Modifier.fillMaxWidth().padding(vertical = 6.dp).semantics(mergeDescendants = true) {}.tagged("task-type"),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.s),
    ) {
        Text(
            stringResource(R.string.weldflow_task_type),
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.weight(1f),
        )
        ItemTypeBadge(type, delivery, Modifier.clearAndSetSemantics {})
        Text(itemTypeName(type, delivery), style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Medium)
    }
    if (task.epicId != null && epicTitle != null) {
        DetailRow(
            stringResource(R.string.weldflow_task_epic),
            epicTitle,
            Modifier.clickable(role = Role.Button) { onOpenEpic(task.epicId) }.tagged("task-epic"),
        )
    }
    task.storyPoints?.let { DetailRow(stringResource(R.string.weldflow_task_points), it.toString(), Modifier.tagged("task-points")) }
}

@Composable
private fun Subtasks(model: TaskViewModel, projectId: String, delivery: Delivery?, open: (FlowRoute) -> Unit) {
    val state by model.subtasks.state.collectAsStateWithLifecycle()
    SectionCard(stringResource(R.string.weldflow_task_subtasks), padded = false) {
        val list = state.data
        when {
            list == null && state.error == null -> Box(Modifier.fillMaxWidth().padding(Tokens.Spacing.l), contentAlignment = Alignment.Center) {
                CircularProgressIndicator(Modifier.size(20.dp), strokeWidth = 2.dp)
            }
            list == null -> Text(
                stringResource(R.string.weldflow_common_something_went_wrong) + " " + stringResource(R.string.weldflow_common_try_again),
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                textAlign = TextAlign.Center,
                modifier = Modifier.fillMaxWidth().clickable(onClick = model.subtasks::load).padding(Tokens.Spacing.l).tagged("subtasks-retry"),
            )
            else -> list.forEach { child ->
                TaskRow(child, showProject = false, modifier = Modifier.tagged("subtask-row"), delivery = delivery) { open(FlowRoute.Task(projectId, child.id)) }
            }
        }
    }
}

/** The task's Time card: the timer here (start, stop, discard), "Log time", and what the person logged on it. */
@Composable
private fun TimeCard(model: TaskViewModel, task: TaskItem, notify: (String) -> Unit) {
    val timerState by model.timer.collectAsStateWithLifecycle()
    val busy by model.busy.collectAsStateWithLifecycle()
    val entries by model.entries.state.collectAsStateWithLifecycle()
    val timer = (timerState as? FlowRepository.TimerState.Known)?.timer
    val runningHere = timer?.taskId == task.id
    val runningElsewhere = timer != null && !runningHere
    var confirmSwitch by rememberSaveable { mutableStateOf(false) }
    var confirmDiscard by rememberSaveable { mutableStateOf(false) }
    var logging by rememberSaveable { mutableStateOf(false) }
    val now = rememberNow(active = runningHere)
    val startFailed = stringResource(R.string.weldflow_time_start_failed)
    val stopFailed = stringResource(R.string.weldflow_time_stop_failed)
    val discardFailed = stringResource(R.string.weldflow_time_discard_failed)
    val resources = LocalContext.current.resources
    val onStopped: (Double) -> Unit = { minutes ->
        notify(resources.getString(R.string.weldflow_time_stopped, minutesText(resources, minutes)))
    }

    SectionCard(stringResource(R.string.weldflow_time_title), modifier = Modifier.tagged("time-card")) {
        if (runningHere) {
            val running = stringResource(R.string.weldflow_time_running)
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Box(Modifier.size(10.dp).background(Tokens.Status.danger.current(), CircleShape))
                Text(
                    FlowLogic.elapsed(timer.startedAt, now),
                    fontSize = 32.sp,
                    fontWeight = FontWeight.Bold,
                    modifier = Modifier.semantics { contentDescription = running }.tagged("timer-elapsed"),
                )
            }
        } else {
            val logged = entries.data?.sumOf { it.minutes } ?: 0.0
            Text(
                if (logged > 0) stringResource(R.string.weldflow_time_logged_on_task, minutesText(logged)) else stringResource(R.string.weldflow_time_no_time_on_task),
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.tagged("time-summary"),
            )
        }
        if (runningElsewhere) {
            Text(
                stringResource(R.string.weldflow_time_running_elsewhere),
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.padding(top = 6.dp).tagged("timer-elsewhere"),
            )
        }
        // On its own line: next to the two others its text doesn't fit on a phone.
        if (runningHere) {
            Button(
                onClick = { model.stop(onStopped) { notify(errorText(it, stopFailed)) } },
                enabled = !busy,
                modifier = Modifier.fillMaxWidth().padding(top = 14.dp).tagged("timer-stop"),
            ) {
                Icon(Icons.Outlined.Stop, contentDescription = null, modifier = Modifier.size(16.dp))
                Text(stringResource(R.string.weldflow_time_stop), modifier = Modifier.padding(start = 6.dp))
            }
        }
        Row(
            Modifier.fillMaxWidth().padding(top = if (runningHere) Tokens.Spacing.s else 14.dp),
            horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.s),
        ) {
            if (runningHere) {
                OutlinedButton(onClick = { confirmDiscard = true }, enabled = !busy, modifier = Modifier.tagged("timer-discard")) {
                    Icon(Icons.Outlined.Delete, contentDescription = null, tint = Tokens.Status.danger.current(), modifier = Modifier.size(16.dp))
                    Text(stringResource(R.string.weldflow_time_discard), modifier = Modifier.padding(start = 6.dp))
                }
            } else {
                Button(
                    onClick = { if (runningElsewhere) confirmSwitch = true else model.start { notify(errorText(it, startFailed)) } },
                    enabled = !busy && timerState is FlowRepository.TimerState.Known,
                    modifier = Modifier.weight(1f).tagged("timer-start"),
                ) {
                    Icon(Icons.Outlined.PlayArrow, contentDescription = null, modifier = Modifier.size(16.dp))
                    Text(stringResource(R.string.weldflow_time_start), modifier = Modifier.padding(start = 6.dp))
                }
            }
            OutlinedButton(onClick = { logging = true }, modifier = Modifier.tagged("log-time")) {
                Icon(Icons.Outlined.Add, contentDescription = null, modifier = Modifier.size(16.dp))
                Text(stringResource(R.string.weldflow_time_log_time), modifier = Modifier.padding(start = 6.dp))
            }
        }
    }

    if (confirmSwitch) {
        ConfirmDialog(
            title = stringResource(R.string.weldflow_time_switch_title),
            message = stringResource(R.string.weldflow_time_switch_message),
            confirm = stringResource(R.string.weldflow_time_switch_confirm),
            destructive = false,
            onDismiss = { confirmSwitch = false },
            onConfirm = {
                confirmSwitch = false
                model.switchHere(onStopped) { notify(errorText(it, startFailed)) }
            },
        )
    }
    if (confirmDiscard) {
        ConfirmDialog(
            title = stringResource(R.string.weldflow_time_discard_title),
            message = stringResource(R.string.weldflow_time_discard_message),
            confirm = stringResource(R.string.weldflow_time_discard),
            destructive = true,
            onDismiss = { confirmDiscard = false },
            onConfirm = {
                confirmDiscard = false
                model.discard { notify(errorText(it, discardFailed)) }
            },
        )
    }
    if (logging) LogTimeSheet(model, notify, onClose = { logging = false })
}

@Composable
fun ConfirmDialog(title: String, message: String, confirm: String, destructive: Boolean, onDismiss: () -> Unit, onConfirm: () -> Unit) {
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(title) },
        text = { Text(message) },
        confirmButton = {
            TextButton(onClick = onConfirm, modifier = Modifier.tagged("confirm")) {
                Text(confirm, color = if (destructive) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.ink)
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss, modifier = Modifier.tagged("cancel")) { Text(stringResource(R.string.weldflow_common_cancel)) }
        },
    )
}

/** "Log time": hours and minutes, the day (today and the six before), a note. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun LogTimeSheet(model: TaskViewModel, notify: (String) -> Unit, onClose: () -> Unit) {
    val busy by model.busy.collectAsStateWithLifecycle()
    var hours by rememberSaveable { mutableStateOf("") }
    var minutes by rememberSaveable { mutableStateOf("") }
    var note by rememberSaveable { mutableStateOf("") }
    var error by remember { mutableStateOf<String?>(null) }
    val today = remember { LocalDate.now() }
    var day by rememberSaveable { mutableStateOf(today.toString()) }
    val invalid = stringResource(R.string.weldflow_time_invalid_duration)
    val logFailed = stringResource(R.string.weldflow_time_log_failed)
    val resources = LocalContext.current.resources
    val locale = appLocale()

    ModalBottomSheet(onDismissRequest = onClose, modifier = Modifier.tagged("log-time-sheet")) {
        Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).imePadding().navigationBarsPadding().padding(horizontal = Tokens.Spacing.l)) {
            Text(stringResource(R.string.weldflow_time_log_time), style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold, modifier = Modifier.padding(bottom = Tokens.Spacing.m))
            Row(horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.m)) {
                OutlinedTextField(
                    value = hours,
                    onValueChange = { value ->
                        hours = value.filter(Char::isDigit).take(2)
                        error = null
                    },
                    label = { Text(stringResource(R.string.weldflow_time_hours)) },
                    placeholder = { Text("0") },
                    singleLine = true,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                    modifier = Modifier.weight(1f).tagged("log-time-hours"),
                )
                OutlinedTextField(
                    value = minutes,
                    onValueChange = { value ->
                        minutes = value.filter(Char::isDigit).take(4)
                        error = null
                    },
                    label = { Text(stringResource(R.string.weldflow_time_minutes)) },
                    placeholder = { Text("0") },
                    singleLine = true,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                    modifier = Modifier.weight(1f).tagged("log-time-minutes"),
                )
            }
            Text(stringResource(R.string.weldflow_time_day), style = MaterialTheme.typography.labelLarge, modifier = Modifier.padding(top = Tokens.Spacing.m, bottom = Tokens.Spacing.s))
            Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.s)) {
                FlowLogic.loggableDays(today).forEachIndexed { index, option ->
                    val label = when (index) {
                        0 -> stringResource(R.string.weldflow_time_today)
                        1 -> stringResource(R.string.weldflow_time_yesterday)
                        else -> option.format(DateTimeFormatter.ofPattern("EEE d", locale))
                    }
                    FlowChip(label, day == option.toString(), "log-time-day-$index") { day = option.toString() }
                }
            }
            OutlinedTextField(
                value = note,
                onValueChange = { note = it },
                label = { Text(stringResource(R.string.weldflow_time_note)) },
                placeholder = { Text(stringResource(R.string.weldflow_time_note_placeholder)) },
                minLines = 3,
                modifier = Modifier.fillMaxWidth().padding(top = Tokens.Spacing.m).tagged("log-time-note"),
            )
            error?.let {
                Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.error, modifier = Modifier.padding(top = Tokens.Spacing.s).tagged("log-time-error"))
            }
            Row(Modifier.fillMaxWidth().padding(vertical = Tokens.Spacing.l), horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.s)) {
                OutlinedButton(onClick = onClose, modifier = Modifier.weight(1f).tagged("log-time-cancel")) { Text(stringResource(R.string.weldflow_common_cancel)) }
                Button(
                    onClick = {
                        val total = FlowLogic.parseLoggedMinutes(hours, minutes)
                        if (total == null) {
                            error = invalid
                        } else {
                            model.logTime(
                                LocalDate.parse(day),
                                total,
                                note,
                                onDone = {
                                    notify(resources.getString(R.string.weldflow_time_logged, minutesText(resources, total.toDouble())))
                                    onClose()
                                },
                                // The server refuses e.g. a day over the workspace's limit.
                                onError = { error = errorText(it, logFailed) },
                            )
                        }
                    },
                    enabled = !busy,
                    modifier = Modifier.weight(1f).tagged("log-time-save"),
                ) { Text(stringResource(R.string.weldflow_common_save)) }
            }
        }
    }
}
