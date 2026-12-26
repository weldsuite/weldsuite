package com.weldsuite.weldflow.ui

import org.weldsuite.core.WorkspaceClock
import org.weldsuite.ui.ink
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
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
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.CalendarMonth
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.ExpandMore
import androidx.compose.material.icons.outlined.Group
import androidx.compose.material.icons.outlined.Schedule
import androidx.compose.material.icons.outlined.Sell
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.DatePickerDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.rememberDatePickerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import com.weldsuite.weldflow.FlowLogic
import com.weldsuite.weldflow.FlowRepository
import com.weldsuite.weldflow.ProjectMember
import com.weldsuite.weldflow.R
import com.weldsuite.weldflow.TaskDraft
import com.weldsuite.weldflow.TaskLabel
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneOffset
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import org.weldsuite.core.LoadState
import org.weldsuite.core.apiErrorMessage
import org.weldsuite.ui.Button
import org.weldsuite.ui.CircularProgressIndicator
import org.weldsuite.ui.DatePicker
import org.weldsuite.ui.IconButton
import org.weldsuite.ui.ModalBottomSheet
import org.weldsuite.ui.OutlinedButton
import org.weldsuite.ui.OutlinedTextField
import org.weldsuite.ui.TextButton
import org.weldsuite.ui.Tokens
import org.weldsuite.ui.clickable
import org.weldsuite.ui.tagged

/**
 * The task form, for a new task in [projectId] or an edit of [taskId]. The
 * values live here, so they survive rotation and the sheets.
 */
class TaskFormViewModel(private val repository: FlowRepository, private val projectId: String, private val taskId: String?) : ViewModel() {
    private val draftFlow = MutableStateFlow(if (taskId == null) TaskDraft() else null)

    /** The values; null while the task being edited loads. */
    val draft: StateFlow<TaskDraft?> = draftFlow.asStateFlow()

    private val loadErrorFlow = MutableStateFlow<Throwable?>(null)
    val loadError: StateFlow<Throwable?> = loadErrorFlow.asStateFlow()

    val members = Loader(viewModelScope) { repository.members(projectId) }

    private val labelsFlow = MutableStateFlow(LoadState(data = repository.cachedLabels(), loading = true))
    val labels: StateFlow<LoadState<List<TaskLabel>>> = labelsFlow.asStateFlow()

    private val savingFlow = MutableStateFlow(false)
    val saving: StateFlow<Boolean> = savingFlow.asStateFlow()

    private val creatingLabelFlow = MutableStateFlow(false)
    val creatingLabel: StateFlow<Boolean> = creatingLabelFlow.asStateFlow()

    private val titleMissingFlow = MutableStateFlow(false)
    val titleMissing: StateFlow<Boolean> = titleMissingFlow.asStateFlow()

    val isEdit: Boolean get() = taskId != null

    init {
        members.load()
        loadLabels()
        loadTask()
    }

    fun loadTask() {
        if (taskId == null) return
        loadErrorFlow.value = null
        viewModelScope.launch {
            runCatching { repository.task(taskId) }
                .onSuccess { task -> draftFlow.value = FlowLogic.draftOf(task) }
                .onFailure { loadErrorFlow.value = it }
        }
    }

    private fun loadLabels() {
        viewModelScope.launch {
            runCatching { repository.labels(force = true) }
                .onSuccess { list -> labelsFlow.value = LoadState(data = list) }
                .onFailure { error -> labelsFlow.update { it.copy(loading = false, error = error) } }
        }
    }

    fun edit(transform: (TaskDraft) -> TaskDraft) {
        draftFlow.update { current -> current?.let(transform) }
    }

    fun setTitle(value: String) {
        titleMissingFlow.value = false
        edit { it.copy(title = value) }
    }

    /** Toggles a label; entries an older build saved by name become ids first. */
    fun toggleLabel(id: String) {
        val available = labelsFlow.value.data.orEmpty()
        edit { it.copy(labels = FlowLogic.toggle(FlowLogic.resolveLabelIds(it.labels, available), id)) }
    }

    fun createLabel(name: String, color: String, onCreated: () -> Unit, onError: (Throwable) -> Unit) {
        if (creatingLabelFlow.value) return
        creatingLabelFlow.value = true
        viewModelScope.launch {
            runCatching { repository.createLabel(name, color) }
                .onSuccess { label ->
                    labelsFlow.update { it.copy(data = it.data.orEmpty().filter { known -> known.id != label.id } + label) }
                    toggleLabel(label.id)
                    onCreated()
                }
                .onFailure(onError)
            creatingLabelFlow.value = false
        }
    }

    /** Validates and saves: a new task or the edit. [onSaved] runs once the server took it. */
    fun submit(onSaved: () -> Unit, onError: (Throwable) -> Unit) {
        val current = draftFlow.value ?: return
        if (savingFlow.value) return
        if (current.title.isBlank()) {
            titleMissingFlow.value = true
            return
        }
        val values = current.copy(
            title = current.title.trim(),
            description = current.description.trim(),
            estimatedHours = current.estimatedHours.trim(),
        )
        val available = labelsFlow.value.data.orEmpty()
        savingFlow.value = true
        viewModelScope.launch {
            runCatching {
                if (taskId == null) repository.createTask(projectId, values, available) else repository.updateTask(taskId, values, available)
            }
                .onSuccess { onSaved() }
                .onFailure(onError)
            savingFlow.value = false
        }
    }
}

private enum class FormSheet { STATUS, PRIORITY, ASSIGNEES, HOURS, LABELS }

private enum class DateKind { START, DUE }

/** A problem the form shows in a dialog: a title and a message. */
private data class FormAlert(val title: String, val message: String)

/** New task / Edit task. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun TaskFormScreen(model: TaskFormViewModel, onBack: () -> Unit) {
    val draft by model.draft.collectAsStateWithLifecycle()
    val loadError by model.loadError.collectAsStateWithLifecycle()
    val saving by model.saving.collectAsStateWithLifecycle()
    val titleMissing by model.titleMissing.collectAsStateWithLifecycle()
    val members by model.members.state.collectAsStateWithLifecycle()
    val labels by model.labels.collectAsStateWithLifecycle()
    var sheet by rememberSaveable { mutableStateOf<FormSheet?>(null) }
    var datePicker by rememberSaveable { mutableStateOf<DateKind?>(null) }
    var alert by remember { mutableStateOf<FormAlert?>(null) }
    val resources = LocalContext.current.resources
    val failedTitle = stringResource(if (model.isEdit) R.string.weldflow_task_update_failed else R.string.weldflow_task_create_failed)

    FlowScaffold(
        title = stringResource(if (model.isEdit) R.string.weldflow_task_edit_title else R.string.weldflow_task_new_title),
        onBack = onBack,
    ) { padding ->
        Box(Modifier.padding(padding).fillMaxSize()) {
            val values = draft
            when {
                values == null && loadError == null -> FlowLoading(tag = "task-form-loading")
                values == null -> FlowLoadError(stringResource(R.string.weldflow_task_load_error), loadError, onRetry = model::loadTask)
                else -> Column(
                    Modifier
                        .fillMaxSize()
                        .imePadding()
                        .verticalScroll(rememberScrollState())
                        .padding(Tokens.Spacing.l)
                        .tagged("task-form"),
                    verticalArrangement = Arrangement.spacedBy(Tokens.Spacing.l),
                ) {
                    TitleField(values.title, titleMissing, autoFocus = !model.isEdit, onChange = model::setTitle)
                    OutlinedTextField(
                        value = values.description,
                        onValueChange = { text -> model.edit { it.copy(description = text) } },
                        label = { Text(stringResource(R.string.weldflow_task_description)) },
                        placeholder = { Text(stringResource(R.string.weldflow_task_description_placeholder)) },
                        minLines = 4,
                        modifier = Modifier.fillMaxWidth().tagged("task-form-description"),
                    )
                    Row(horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.m)) {
                        PickerBox(stringResource(R.string.weldflow_task_status), "task-form-status", Modifier.weight(1f), onClick = { sheet = FormSheet.STATUS }) {
                            TaskStatusBadge(values.status)
                        }
                        PickerBox(stringResource(R.string.weldflow_task_priority), "task-form-priority", Modifier.weight(1f), onClick = { sheet = FormSheet.PRIORITY }) {
                            PriorityIndicator(values.priority, showLabel = true)
                        }
                    }
                    Row(horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.m)) {
                        DateBox(stringResource(R.string.weldflow_task_start_date), values.startDate, "task-form-start-date", Modifier.weight(1f), onOpen = { datePicker = DateKind.START }) {
                            model.edit { it.copy(startDate = null) }
                        }
                        DateBox(stringResource(R.string.weldflow_task_due_date), values.dueDate, "task-form-due-date", Modifier.weight(1f), onOpen = { datePicker = DateKind.DUE }) {
                            model.edit { it.copy(dueDate = null) }
                        }
                    }
                    PickerBox(stringResource(R.string.weldflow_task_assignees), "task-form-assignees", onClick = { sheet = FormSheet.ASSIGNEES }) {
                        Icon(Icons.Outlined.Group, contentDescription = null, tint = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.size(16.dp))
                        Text(
                            assigneesText(values.assigneeIds, members.data.orEmpty()),
                            style = MaterialTheme.typography.bodyLarge,
                            color = if (values.assigneeIds.isEmpty()) MaterialTheme.colorScheme.onSurfaceVariant else MaterialTheme.colorScheme.onSurface,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                    PickerBox(
                        stringResource(R.string.weldflow_task_estimated_hours),
                        "task-form-hours",
                        onClick = { sheet = FormSheet.HOURS },
                        onClear = if (values.estimatedHours.isNotEmpty()) ({ model.edit { it.copy(estimatedHours = "") } }) else null,
                    ) {
                        Icon(Icons.Outlined.Schedule, contentDescription = null, tint = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.size(16.dp))
                        Text(
                            hoursLabel(values.estimatedHours),
                            style = MaterialTheme.typography.bodyLarge,
                            color = if (values.estimatedHours.isEmpty()) MaterialTheme.colorScheme.onSurfaceVariant else MaterialTheme.colorScheme.onSurface,
                        )
                    }
                    LabelsBox(values, labels.data.orEmpty(), onClick = { sheet = FormSheet.LABELS })
                    Button(
                        onClick = {
                            model.submit(onSaved = onBack) { error ->
                                alert = FormAlert(failedTitle, errorText(error, resources.getString(apiErrorMessage(error))))
                            }
                        },
                        enabled = !saving,
                        modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp).tagged("task-form-submit"),
                    ) {
                        if (saving) {
                            CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp, color = MaterialTheme.colorScheme.onPrimary)
                        } else {
                            Text(stringResource(if (model.isEdit) R.string.weldflow_task_save_submit else R.string.weldflow_task_create_submit))
                        }
                    }
                }
            }
        }
    }

    val values = draft ?: return
    when (sheet) {
        FormSheet.STATUS -> OptionSheet(
            title = stringResource(R.string.weldflow_task_change_status),
            options = FlowLogic.TASK_STATUSES,
            selected = values.status,
            tag = "form-status",
            name = { taskStatusName(it) },
            onDismiss = { sheet = null },
        ) { status -> model.edit { it.copy(status = status) } }
        FormSheet.PRIORITY -> OptionSheet(
            title = stringResource(R.string.weldflow_task_change_priority),
            options = FlowLogic.FORM_PRIORITIES,
            selected = values.priority,
            tag = "form-priority",
            name = { priorityName(it) },
            onDismiss = { sheet = null },
        ) { priority -> model.edit { it.copy(priority = priority) } }
        FormSheet.ASSIGNEES -> AssigneesSheet(
            members = members,
            selected = values.assigneeIds,
            onToggle = { userId -> model.edit { it.copy(assigneeIds = FlowLogic.toggle(it.assigneeIds, userId)) } },
            onRetry = model.members::load,
            onDismiss = { sheet = null },
        )
        FormSheet.HOURS -> HoursSheet(
            current = values.estimatedHours,
            onPick = { hours ->
                model.edit { it.copy(estimatedHours = hours) }
                sheet = null
            },
            onInvalid = {
                alert = FormAlert(resources.getString(R.string.weldflow_task_invalid_hours_title), resources.getString(R.string.weldflow_task_invalid_hours))
            },
            onDismiss = { sheet = null },
        )
        FormSheet.LABELS -> LabelsSheet(
            model = model,
            labels = labels,
            selected = FlowLogic.resolveLabelIds(values.labels, labels.data.orEmpty()),
            onAlert = { alert = it },
            onDismiss = { sheet = null },
        )
        null -> Unit
    }

    datePicker?.let { kind ->
        DateDialog(
            initial = if (kind == DateKind.START) values.startDate else values.dueDate,
            onPick = { day -> model.edit { if (kind == DateKind.START) it.copy(startDate = day) else it.copy(dueDate = day) } },
            onDismiss = { datePicker = null },
        )
    }

    alert?.let { shown ->
        AlertDialog(
            onDismissRequest = { alert = null },
            title = { Text(shown.title) },
            text = { Text(shown.message) },
            confirmButton = { TextButton(onClick = { alert = null }, modifier = Modifier.tagged("alert-ok")) { Text(stringResource(R.string.weldflow_common_close)) } },
        )
    }
}

@Composable
private fun TitleField(value: String, missing: Boolean, autoFocus: Boolean, onChange: (String) -> Unit) {
    val focus = remember { FocusRequester() }
    OutlinedTextField(
        value = value,
        onValueChange = onChange,
        label = { Text(stringResource(R.string.weldflow_task_title)) },
        placeholder = { Text(stringResource(R.string.weldflow_task_title_placeholder)) },
        isError = missing,
        supportingText = if (missing) ({ Text(stringResource(R.string.weldflow_task_title_required), modifier = Modifier.tagged("task-form-title-error")) }) else null,
        singleLine = true,
        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Next),
        modifier = Modifier.fillMaxWidth().focusRequester(focus).tagged("task-form-title"),
    )
    if (autoFocus) LaunchedEffect(Unit) { focus.requestFocus() }
}

/** A labelled box that opens a sheet; a clear button replaces the chevron when [onClear] is set. */
@Composable
private fun PickerBox(
    label: String,
    tag: String,
    modifier: Modifier = Modifier,
    onClick: () -> Unit,
    onClear: (() -> Unit)? = null,
    content: @Composable () -> Unit,
) {
    Column(modifier) {
        Text(label, style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(bottom = 6.dp))
        Row(
            Modifier
                .fillMaxWidth()
                .heightIn(min = 48.dp)
                .border(BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant), RoundedCornerShape(Tokens.Radius.medium))
                .clickable(onClick = onClick)
                .tagged(tag)
                .padding(horizontal = Tokens.Spacing.m, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Row(Modifier.weight(1f), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.s)) { content() }
            if (onClear != null) {
                IconButton(onClick = onClear, modifier = Modifier.size(24.dp).tagged("$tag-clear")) {
                    Icon(Icons.Outlined.Close, contentDescription = stringResource(R.string.weldflow_common_clear), modifier = Modifier.size(16.dp))
                }
            } else {
                Icon(Icons.Outlined.ExpandMore, contentDescription = null, tint = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
    }
}

@Composable
private fun DateBox(label: String, day: LocalDate?, tag: String, modifier: Modifier, onOpen: () -> Unit, onClear: () -> Unit) {
    val locale = appLocale()
    PickerBox(label, tag, modifier, onClick = onOpen, onClear = if (day != null) onClear else null) {
        Icon(Icons.Outlined.CalendarMonth, contentDescription = null, tint = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.size(16.dp))
        Text(
            day?.let { longDate(it, locale) } ?: stringResource(R.string.weldflow_common_not_set),
            style = MaterialTheme.typography.bodyLarge,
            color = if (day == null) MaterialTheme.colorScheme.onSurfaceVariant else MaterialTheme.colorScheme.onSurface,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun LabelsBox(values: TaskDraft, available: List<TaskLabel>, onClick: () -> Unit) {
    val chosen = FlowLogic.labelsFor(FlowLogic.resolveLabelIds(values.labels, available), available)
    PickerBox(stringResource(R.string.weldflow_task_labels), "task-form-labels", onClick = onClick) {
        Icon(Icons.Outlined.Sell, contentDescription = null, tint = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.size(16.dp))
        if (chosen.isEmpty()) {
            Text(stringResource(R.string.weldflow_task_labels_none), style = MaterialTheme.typography.bodyLarge, color = MaterialTheme.colorScheme.onSurfaceVariant)
        } else {
            FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                chosen.forEach { label -> LabelChip(label) }
            }
        }
    }
}

@Composable
private fun LabelChip(label: TaskLabel) {
    Text(
        label.name,
        style = MaterialTheme.typography.labelMedium,
        fontWeight = FontWeight.SemiBold,
        color = Color.White,
        modifier = Modifier.background(storedColor(label.color), RoundedCornerShape(10.dp)).padding(horizontal = 8.dp, vertical = 3.dp),
    )
}

@Composable
private fun assigneesText(ids: List<String>, members: List<ProjectMember>): String = when {
    ids.isEmpty() -> stringResource(R.string.weldflow_task_unassigned)
    ids.size > 1 -> pluralStringResource(R.plurals.weldflow_task_assignee_count, ids.size, ids.size)
    else -> members.firstOrNull { it.userId == ids[0] }?.let(FlowLogic::memberName) ?: ids[0]
}

@Composable
private fun hoursLabel(raw: String): String = when (val text = FlowLogic.hoursText(raw)) {
    FlowLogic.HoursText.NotSet -> stringResource(R.string.weldflow_common_not_set)
    is FlowLogic.HoursText.Minutes -> stringResource(R.string.weldflow_task_minutes_value, text.minutes.toString())
    FlowLogic.HoursText.OneHour -> stringResource(R.string.weldflow_task_one_hour)
    is FlowLogic.HoursText.Hours -> stringResource(R.string.weldflow_task_hours_value, text.hours)
    is FlowLogic.HoursText.Raw -> text.text
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun OptionSheet(
    title: String,
    options: List<String>,
    selected: String,
    tag: String,
    name: @Composable (String) -> String,
    onDismiss: () -> Unit,
    onPick: (String) -> Unit,
) {
    ModalBottomSheet(onDismissRequest = onDismiss, modifier = Modifier.tagged("$tag-sheet")) {
        SheetHeader(title)
        options.forEach { option ->
            SheetOption(selected = option == selected, tag = "$tag-$option", onClick = {
                onPick(option)
                onDismiss()
            }) { Text(name(option), style = MaterialTheme.typography.bodyLarge) }
        }
        Spacer(Modifier.height(Tokens.Spacing.l))
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun AssigneesSheet(
    members: LoadState<List<ProjectMember>>,
    selected: List<String>,
    onToggle: (String) -> Unit,
    onRetry: () -> Unit,
    onDismiss: () -> Unit,
) {
    ModalBottomSheet(onDismissRequest = onDismiss, modifier = Modifier.tagged("assignees-sheet")) {
        SheetHeader(stringResource(R.string.weldflow_task_assignees), stringResource(R.string.weldflow_common_done), "assignees-done", onDismiss)
        val list = members.data
        Column(Modifier.verticalScroll(rememberScrollState()).navigationBarsPadding().padding(bottom = Tokens.Spacing.l)) {
            when {
                list == null && members.error == null -> SheetSpinner()
                list == null -> SheetMessage(stringResource(R.string.weldflow_common_something_went_wrong), stringResource(R.string.weldflow_common_try_again), onRetry)
                list.isEmpty() -> SheetMessage(stringResource(R.string.weldflow_task_no_members))
                else -> list.forEach { member ->
                    SheetOption(selected = member.userId in selected, tag = "assignee-option", onClick = { onToggle(member.userId) }) {
                        Column(Modifier.weight(1f)) {
                            Text(FlowLogic.memberName(member), style = MaterialTheme.typography.bodyLarge, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            if (!member.name.isNullOrBlank() && !member.email.isNullOrBlank()) {
                                Text(member.email, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            }
                        }
                    }
                }
            }
        }
    }
}

/** The estimate: a preset, or "Custom…" with a field for any number of hours. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun HoursSheet(current: String, onPick: (String) -> Unit, onInvalid: () -> Unit, onDismiss: () -> Unit) {
    var custom by rememberSaveable { mutableStateOf(!FlowLogic.isPresetHours(current)) }
    var input by rememberSaveable { mutableStateOf(if (FlowLogic.isPresetHours(current)) "" else current) }
    val confirm = {
        val parsed = FlowLogic.parseHours(input)
        if (parsed == null) onInvalid() else onPick(parsed)
    }
    ModalBottomSheet(onDismissRequest = onDismiss, modifier = Modifier.tagged("hours-sheet")) {
        SheetHeader(stringResource(R.string.weldflow_task_estimated_hours), stringResource(R.string.weldflow_common_close), "hours-close", onDismiss)
        if (custom) {
            val focus = remember { FocusRequester() }
            Row(
                Modifier.fillMaxWidth().imePadding().navigationBarsPadding().padding(horizontal = Tokens.Spacing.l, vertical = Tokens.Spacing.m),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.s),
            ) {
                OutlinedTextField(
                    value = input,
                    onValueChange = { input = it },
                    placeholder = { Text(stringResource(R.string.weldflow_task_hours_placeholder)) },
                    singleLine = true,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal, imeAction = ImeAction.Done),
                    keyboardActions = KeyboardActions(onDone = { confirm() }),
                    modifier = Modifier.weight(1f).focusRequester(focus).tagged("hours-custom-input"),
                )
                Button(onClick = confirm, modifier = Modifier.tagged("hours-custom-save")) { Text(stringResource(R.string.weldflow_common_save)) }
            }
            LaunchedEffect(Unit) { focus.requestFocus() }
        } else {
            Column(Modifier.verticalScroll(rememberScrollState()).navigationBarsPadding().padding(bottom = Tokens.Spacing.l)) {
                FlowLogic.HOUR_PRESETS.forEach { preset ->
                    SheetOption(selected = current == preset, tag = "hours-option-$preset", onClick = { onPick(preset) }) {
                        Text(hoursLabel(preset), style = MaterialTheme.typography.bodyLarge)
                    }
                }
                SheetOption(selected = false, tag = "hours-custom", onClick = {
                    custom = true
                    input = current
                }) {
                    Text(stringResource(R.string.weldflow_task_custom), style = MaterialTheme.typography.bodyLarge, color = MaterialTheme.colorScheme.ink, fontWeight = FontWeight.SemiBold)
                }
            }
        }
    }
}

/** Labels: pick any number, or make a new one (a name and one of eight colours). */
@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
private fun LabelsSheet(
    model: TaskFormViewModel,
    labels: LoadState<List<TaskLabel>>,
    selected: List<String>,
    onAlert: (FormAlert) -> Unit,
    onDismiss: () -> Unit,
) {
    val creating by model.creatingLabel.collectAsStateWithLifecycle()
    var adding by rememberSaveable { mutableStateOf(false) }
    var name by rememberSaveable { mutableStateOf("") }
    var color by rememberSaveable { mutableStateOf(FlowLogic.DEFAULT_LABEL_COLOR) }
    val resources = LocalContext.current.resources
    val list = labels.data
    ModalBottomSheet(onDismissRequest = onDismiss, modifier = Modifier.tagged("labels-sheet")) {
        SheetHeader(stringResource(R.string.weldflow_task_labels), stringResource(R.string.weldflow_common_done), "labels-done", onDismiss)
        Column(Modifier.verticalScroll(rememberScrollState()).imePadding().navigationBarsPadding().padding(bottom = Tokens.Spacing.l)) {
            when {
                list == null && labels.error == null -> SheetSpinner()
                list == null -> SheetMessage(stringResource(R.string.weldflow_common_something_went_wrong))
                else -> {
                    list.forEach { label ->
                        SheetOption(selected = label.id in selected, tag = "label-option", onClick = { model.toggleLabel(label.id) }) {
                            Box(Modifier.size(12.dp).background(storedColor(label.color), CircleShape))
                            Text(label.name, style = MaterialTheme.typography.bodyLarge)
                        }
                    }
                    if (list.isEmpty() && !adding) SheetMessage(stringResource(R.string.weldflow_task_no_labels))
                }
            }
            if (adding) {
                Column(Modifier.padding(horizontal = Tokens.Spacing.l, vertical = Tokens.Spacing.m), verticalArrangement = Arrangement.spacedBy(Tokens.Spacing.m)) {
                    val focus = remember { FocusRequester() }
                    OutlinedTextField(
                        value = name,
                        onValueChange = { name = it },
                        placeholder = { Text(stringResource(R.string.weldflow_task_label_name)) },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth().focusRequester(focus).tagged("label-name"),
                    )
                    LaunchedEffect(Unit) { focus.requestFocus() }
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.s), verticalArrangement = Arrangement.spacedBy(Tokens.Spacing.s)) {
                        FlowLogic.LABEL_COLORS.forEach { option ->
                            val description = stringResource(R.string.weldflow_task_label_color, option)
                            val isChosen = option == color
                            Box(
                                Modifier
                                    .size(32.dp)
                                    .border(2.dp, if (isChosen) MaterialTheme.colorScheme.onSurface else Color.Transparent, CircleShape)
                                    .padding(3.dp)
                                    .background(storedColor(option), CircleShape)
                                    .clickable { color = option }
                                    .semantics {
                                        contentDescription = description
                                        this.selected = isChosen
                                    }
                                    .tagged("label-color-${option.removePrefix("#")}"),
                            )
                        }
                    }
                    Row(horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.s)) {
                        OutlinedButton(
                            onClick = {
                                adding = false
                                name = ""
                            },
                            modifier = Modifier.weight(1f).tagged("label-cancel"),
                        ) { Text(stringResource(R.string.weldflow_common_cancel)) }
                        Button(
                            onClick = {
                                when (FlowLogic.newLabelProblem(name, list.orEmpty())) {
                                    FlowLogic.LabelProblem.EMPTY -> Unit
                                    FlowLogic.LabelProblem.DUPLICATE -> onAlert(
                                        FormAlert(resources.getString(R.string.weldflow_task_label_exists_title), resources.getString(R.string.weldflow_task_label_exists)),
                                    )
                                    null -> model.createLabel(
                                        name.trim(),
                                        color,
                                        onCreated = {
                                            name = ""
                                            adding = false
                                        },
                                        onError = { error ->
                                            onAlert(FormAlert(resources.getString(R.string.weldflow_task_label_create_failed), errorText(error, resources.getString(apiErrorMessage(error)))))
                                        },
                                    )
                                }
                            },
                            enabled = !creating && name.isNotBlank(),
                            modifier = Modifier.weight(1f).tagged("label-create"),
                        ) {
                            if (creating) {
                                CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp, color = MaterialTheme.colorScheme.onPrimary)
                            } else {
                                Text(stringResource(R.string.weldflow_common_create))
                            }
                        }
                    }
                }
            } else if (list != null) {
                SheetOption(selected = false, tag = "label-new", onClick = { adding = true }) {
                    Icon(Icons.Outlined.Add, contentDescription = null, tint = MaterialTheme.colorScheme.ink, modifier = Modifier.size(18.dp))
                    Text(
                        stringResource(R.string.weldflow_task_create_label),
                        style = MaterialTheme.typography.bodyLarge,
                        color = MaterialTheme.colorScheme.ink,
                        fontWeight = FontWeight.SemiBold,
                    )
                }
            }
        }
    }
}

@Composable
private fun SheetSpinner() {
    Box(Modifier.fillMaxWidth().padding(Tokens.Spacing.l), contentAlignment = Alignment.Center) {
        CircularProgressIndicator(Modifier.size(24.dp), strokeWidth = 2.dp)
    }
}

@Composable
private fun SheetMessage(text: String, action: String? = null, onAction: () -> Unit = {}) {
    Column(Modifier.fillMaxWidth().padding(Tokens.Spacing.l), horizontalAlignment = Alignment.CenterHorizontally) {
        Text(text, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        if (action != null) TextButton(onClick = onAction, modifier = Modifier.tagged("retry")) { Text(action) }
    }
}

/** A Material date picker: Done takes the day, Clear empties the field. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun DateDialog(initial: LocalDate?, onPick: (LocalDate?) -> Unit, onDismiss: () -> Unit) {
    val state = rememberDatePickerState(
        initialSelectedDateMillis = (initial ?: WorkspaceClock.today()).atStartOfDay(ZoneOffset.UTC).toInstant().toEpochMilli(),
    )
    DatePickerDialog(
        onDismissRequest = onDismiss,
        confirmButton = {
            TextButton(
                onClick = {
                    state.selectedDateMillis?.let { picked -> onPick(Instant.ofEpochMilli(picked).atZone(ZoneOffset.UTC).toLocalDate()) }
                    onDismiss()
                },
                modifier = Modifier.tagged("date-done"),
            ) { Text(stringResource(R.string.weldflow_common_done)) }
        },
        dismissButton = {
            Row {
                TextButton(
                    onClick = {
                        onPick(null)
                        onDismiss()
                    },
                    modifier = Modifier.tagged("date-clear"),
                ) { Text(stringResource(R.string.weldflow_common_clear), color = MaterialTheme.colorScheme.error) }
                TextButton(onClick = onDismiss, modifier = Modifier.tagged("date-cancel")) { Text(stringResource(R.string.weldflow_common_cancel)) }
            }
        },
        modifier = Modifier.tagged("date-picker"),
    ) { DatePicker(state = state) }
}
