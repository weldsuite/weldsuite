package com.weldsuite.weldcrm.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.KeyboardArrowRight
import androidx.compose.material.icons.outlined.CalendarToday
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.Delete
import androidx.compose.material.icons.outlined.Edit
import androidx.compose.material.icons.outlined.Repeat
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.weldsuite.weldcrm.Change
import com.weldsuite.weldcrm.CrmLogic
import com.weldsuite.weldcrm.CrmRepository
import com.weldsuite.weldcrm.CrmRoute
import com.weldsuite.weldcrm.CrmTask
import com.weldsuite.weldcrm.FieldError
import com.weldsuite.weldcrm.R
import com.weldsuite.weldcrm.RecordKind
import com.weldsuite.weldcrm.RecordRef
import com.weldsuite.weldcrm.TaskInput
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import org.weldsuite.core.WeldDate
import org.weldsuite.core.WorkspaceClock
import org.weldsuite.core.api.ApiException
import org.weldsuite.ui.Button
import org.weldsuite.ui.CircularProgressIndicator
import org.weldsuite.ui.IconButton
import org.weldsuite.ui.Surface
import org.weldsuite.ui.Tokens
import org.weldsuite.ui.clickable
import org.weldsuite.ui.tagged

/** What the task form holds while someone types. */
private data class TaskSheetForm(
    val title: String = "",
    val description: String = "",
    val status: String = "todo",
    val priority: String? = null,
    val dueDate: LocalDate? = null,
    val assigneeIds: List<String> = emptyList(),
    val record: RecordRef? = null,
    val labels: List<String> = emptyList(),
    val repeat: String? = null,
)

private enum class TaskSheetMode { CREATE, VIEW, EDIT }

private enum class TaskSheetPicker { STATUS, PRIORITY, REPEAT, ASSIGNEES }

/** The form for [task], or an empty one: a new task is yours and about [defaultRecord] (as on the web). */
private fun taskFormOf(task: CrmTask?, defaultRecord: RecordRef?, userId: String?): TaskSheetForm =
    if (task == null) {
        TaskSheetForm(assigneeIds = listOfNotNull(userId), record = defaultRecord)
    } else {
        TaskSheetForm(
            title = task.title,
            description = task.description.orEmpty(),
            status = task.status,
            priority = task.priority,
            dueDate = CrmLogic.dueDay(task.dueDate),
            assigneeIds = task.assignees.map { it.id },
            record = task.record,
            labels = task.labels,
            repeat = task.repeat?.frequency,
        )
    }

/** What to save; [original] is the task being edited (null when creating). */
private fun taskInputOf(form: TaskSheetForm, original: CrmTask?): TaskInput = TaskInput(
    title = form.title,
    description = Change(form.description),
    // The form shows a status it doesn't know as the nearest one: only send one the person picked.
    status = if (original?.status == form.status) null else form.status,
    priority = form.priority,
    dueDate = Change(form.dueDate?.let { CrmLogic.dueDateString(it) }),
    labels = form.labels,
    repeat = Change(CrmLogic.repeatInput(form.repeat, original?.repeat)),
    assigneeIds = Change(form.assigneeIds),
    record = Change(form.record),
)

/** The server's own words when it sent some, else the screen's message. */
private fun taskErrorText(error: Exception, fallback: String): String =
    (error as? ApiException)?.takeIf { it.code != null }?.message?.takeIf { it.isNotBlank() } ?: fallback

/**
 * The task sheet (the Expo app's `TaskSheet`): create a task, read its
 * details, edit it, change its status and delete it. A full-screen dialog
 * with the platform task dialog's fields: status, priority, due date,
 * assignees, the company or person it's about, labels and repeat.
 *
 * [task] null creates one (for [defaultRecord] when given); [startEditing]
 * opens an existing task's form. Writes go through the repository, which
 * tells the screens behind to reload.
 */
@OptIn(ExperimentalComposeUiApi::class)
@Composable
fun TaskSheet(
    repository: CrmRepository,
    userId: String?,
    task: CrmTask?,
    startEditing: Boolean,
    defaultRecord: RecordRef?,
    onDismiss: () -> Unit,
    nav: CrmNav,
) {
    val scope = rememberCoroutineScope()
    var current by remember { mutableStateOf(task) }
    var mode by remember {
        mutableStateOf(
            when {
                task == null -> TaskSheetMode.CREATE
                startEditing -> TaskSheetMode.EDIT
                else -> TaskSheetMode.VIEW
            },
        )
    }
    var form by remember { mutableStateOf(taskFormOf(task, defaultRecord, userId)) }
    var errors by remember { mutableStateOf<Map<String, FieldError>>(emptyMap()) }
    var busy by remember { mutableStateOf(false) }
    var picker by remember { mutableStateOf<TaskSheetPicker?>(null) }
    var confirmingDelete by remember { mutableStateOf(false) }
    var members by remember { mutableStateOf(repository.cachedMembers().orEmpty()) }

    LaunchedEffect(Unit) {
        try {
            members = repository.members()
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            // Without the member list the assignees show the names the task carries.
        }
    }

    val unknown = stringResource(R.string.weldcrm_common_unknown)
    val createdToast = stringResource(R.string.weldcrm_tasks_created_toast)
    val updatedToast = stringResource(R.string.weldcrm_tasks_updated_toast)
    val deletedToast = stringResource(R.string.weldcrm_tasks_deleted_toast)
    val createFailed = stringResource(R.string.weldcrm_tasks_create_failed)
    val updateFailed = stringResource(R.string.weldcrm_tasks_update_failed)
    val deleteFailed = stringResource(R.string.weldcrm_tasks_delete_failed)

    val assigneeNames = { ids: List<String> ->
        ids.joinToString(", ") { id ->
            members.firstOrNull { it.userId == id }?.name ?: current?.assignees?.firstOrNull { it.id == id }?.name ?: unknown
        }
    }
    // The server can't clear a priority once set, so "None" is only offered without one.
    val canClearPriority = mode == TaskSheetMode.CREATE || current?.priority == null

    val submit: () -> Unit = submit@{
        val found = buildMap {
            CrmLogic.checkRequired(form.title)?.let { put("title", it) }
            // The platform only saves CRM tasks that point at a company or a person.
            if (form.record == null) put("record", FieldError.REQUIRED)
        }
        errors = found
        if (found.isNotEmpty() || busy) return@submit
        val original = current.takeIf { mode != TaskSheetMode.CREATE }
        if (mode != TaskSheetMode.CREATE && original == null) return@submit
        val input = taskInputOf(form, original)
        busy = true
        scope.launch {
            try {
                if (original != null) {
                    current = repository.updateTask(original.id, input)
                    nav.notify(updatedToast)
                    mode = TaskSheetMode.VIEW
                } else {
                    repository.createTask(input)
                    nav.notify(createdToast)
                    onDismiss()
                }
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (error: Exception) {
                nav.notify(taskErrorText(error, if (original != null) updateFailed else createFailed))
            } finally {
                busy = false
            }
        }
    }

    val changeStatus: (String) -> Unit = changeStatus@{ next ->
        val shown = current ?: return@changeStatus
        if (next == shown.status || busy) return@changeStatus
        busy = true
        scope.launch {
            try {
                current = repository.updateTask(shown.id, TaskInput(status = next))
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (error: Exception) {
                nav.notify(taskErrorText(error, updateFailed))
            } finally {
                busy = false
            }
        }
    }

    val delete: () -> Unit = delete@{
        val shown = current ?: return@delete
        busy = true
        scope.launch {
            try {
                repository.deleteTask(shown.id)
                nav.notify(deletedToast)
                onDismiss()
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (error: Exception) {
                nav.notify(taskErrorText(error, deleteFailed))
            } finally {
                busy = false
            }
        }
    }

    val openRecord = { record: RecordRef ->
        onDismiss()
        nav.open(
            if (record.kind == RecordKind.COMPANY) CrmRoute.Company(record.id, record.name) else CrmRoute.Person(record.id, record.name),
        )
    }

    Dialog(onDismissRequest = onDismiss, properties = DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false)) {
        // A dialog is its own window: it needs the test tags as resource ids again for Maestro.
        Surface(Modifier.fillMaxSize().semantics { testTagsAsResourceId = true }, color = MaterialTheme.colorScheme.background) {
            Column(Modifier.fillMaxSize().systemBarsPadding().imePadding().tagged("task-sheet")) {
                val shown = current
                TaskSheetHeader(
                    title = stringResource(
                        when (mode) {
                            TaskSheetMode.CREATE -> R.string.weldcrm_tasks_new_title
                            TaskSheetMode.EDIT -> R.string.weldcrm_tasks_edit_title
                            TaskSheetMode.VIEW -> R.string.weldcrm_tasks_details_title
                        },
                    ),
                    showActions = mode == TaskSheetMode.VIEW && shown != null,
                    onEdit = {
                        form = taskFormOf(shown, defaultRecord, userId)
                        errors = emptyMap()
                        mode = TaskSheetMode.EDIT
                    },
                    onDelete = { confirmingDelete = true },
                    onClose = onDismiss,
                )
                if (mode == TaskSheetMode.VIEW && shown != null) {
                    TaskDetails(
                        task = shown,
                        busy = busy,
                        assigneeNames = assigneeNames,
                        onStatus = { picker = TaskSheetPicker.STATUS },
                        onRecord = openRecord,
                    )
                } else {
                    TaskFormBody(
                        repository = repository,
                        form = form,
                        onChange = { form = it },
                        errors = errors,
                        canClearPriority = canClearPriority,
                        assigneeNames = assigneeNames,
                        onPick = { picker = it },
                    )
                    HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
                    val submitLabel = stringResource(if (mode == TaskSheetMode.CREATE) R.string.weldcrm_tasks_create_task else R.string.weldcrm_tasks_save_changes)
                    Button(
                        onClick = submit,
                        enabled = !busy,
                        modifier = Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = Tokens.Spacing.m).heightIn(min = 44.dp)
                            .tagged("task-save").semantics { contentDescription = submitLabel },
                    ) {
                        if (busy) {
                            CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp, color = MaterialTheme.colorScheme.onPrimary)
                        } else {
                            Text(submitLabel)
                        }
                    }
                }
            }
        }

        when (picker) {
            TaskSheetPicker.STATUS -> OptionSheet(
                title = stringResource(R.string.weldcrm_tasks_field_status),
                options = CrmLogic.TASK_STATUSES.map { SheetOption(it, taskStatusLabel(it), taskStatusColor(it)) },
                selected = setOf(if (mode == TaskSheetMode.VIEW) current?.status ?: form.status else form.status),
                onSelect = { value ->
                    picker = null
                    if (value != null) {
                        if (mode == TaskSheetMode.VIEW) {
                            changeStatus(value)
                        } else {
                            form = form.copy(status = value)
                        }
                    }
                },
                onDismiss = { picker = null },
            )
            TaskSheetPicker.PRIORITY -> OptionSheet(
                title = stringResource(R.string.weldcrm_tasks_field_priority),
                options = CrmLogic.TASK_PRIORITIES.map { SheetOption(it, priorityLabel(it), Color(CrmLogic.priorityColor(it))) },
                selected = setOfNotNull(form.priority),
                allowNone = canClearPriority,
                onSelect = { value ->
                    form = form.copy(priority = value)
                    picker = null
                },
                onDismiss = { picker = null },
            )
            TaskSheetPicker.REPEAT -> OptionSheet(
                title = stringResource(R.string.weldcrm_tasks_field_repeat),
                options = CrmLogic.REPEAT_FREQUENCIES.map { SheetOption(it, repeatLabel(it)) },
                selected = setOfNotNull(form.repeat),
                allowNone = true,
                onSelect = { value ->
                    form = form.copy(repeat = value)
                    picker = null
                },
                onDismiss = { picker = null },
            )
            TaskSheetPicker.ASSIGNEES -> MemberPickerSheet(
                repository = repository,
                title = stringResource(R.string.weldcrm_tasks_field_assignees),
                selected = form.assigneeIds.toSet(),
                multiple = true,
                onDone = { ids -> form = form.copy(assigneeIds = ids) },
                onDismiss = { picker = null },
            )
            null -> Unit
        }

        val shown = current
        if (confirmingDelete && shown != null) {
            ConfirmDialog(
                title = stringResource(R.string.weldcrm_tasks_delete_title),
                message = stringResource(R.string.weldcrm_tasks_delete_message, shown.title),
                confirm = stringResource(R.string.weldcrm_common_delete),
                destructive = true,
                onConfirm = {
                    confirmingDelete = false
                    delete()
                },
                onDismiss = { confirmingDelete = false },
            )
        }
    }
}

@Composable
private fun TaskSheetHeader(title: String, showActions: Boolean, onEdit: () -> Unit, onDelete: () -> Unit, onClose: () -> Unit) {
    Column {
        Row(
            Modifier.fillMaxWidth().padding(start = Tokens.Spacing.l, end = Tokens.Spacing.s, top = Tokens.Spacing.xs, bottom = Tokens.Spacing.xs),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(
                title,
                style = MaterialTheme.typography.titleMedium,
                fontWeight = FontWeight.SemiBold,
                modifier = Modifier.weight(1f).semantics { heading() },
            )
            if (showActions) {
                IconButton(onClick = onEdit, modifier = Modifier.tagged("task-edit")) {
                    Icon(Icons.Outlined.Edit, contentDescription = stringResource(R.string.weldcrm_tasks_edit_task))
                }
                IconButton(onClick = onDelete, modifier = Modifier.tagged("task-delete")) {
                    Icon(Icons.Outlined.Delete, contentDescription = stringResource(R.string.weldcrm_tasks_delete_task), tint = Tokens.Status.danger.current())
                }
            }
            IconButton(onClick = onClose, modifier = Modifier.tagged("task-close")) {
                Icon(Icons.Outlined.Close, contentDescription = stringResource(R.string.weldcrm_common_close))
            }
        }
        HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
    }
}

/** One labelled read-only value of the details view. */
@Composable
private fun TaskDetailSection(label: String, tag: String? = null, content: @Composable ColumnScope.() -> Unit) {
    Column(Modifier.fillMaxWidth().padding(bottom = 20.dp).tagged(tag), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Text(label, style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.onSurfaceVariant)
        content()
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ColumnScope.TaskDetails(
    task: CrmTask,
    busy: Boolean,
    assigneeNames: (List<String>) -> String,
    onStatus: () -> Unit,
    onRecord: (RecordRef) -> Unit,
) {
    val text = MaterialTheme.typography.bodyLarge
    Column(Modifier.weight(1f).fillMaxWidth().verticalScroll(rememberScrollState()).padding(20.dp)) {
        TaskDetailSection(stringResource(R.string.weldcrm_tasks_field_title), tag = "task-detail-title") {
            Text(task.title, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
        }
        task.description?.let { description ->
            TaskDetailSection(stringResource(R.string.weldcrm_tasks_field_description)) { Text(description, style = text) }
        }
        val statusField = stringResource(R.string.weldcrm_tasks_field_status)
        TaskDetailSection(statusField) {
            val color = taskStatusColor(task.status)
            val label = taskStatusLabel(task.status)
            Text(
                label,
                style = MaterialTheme.typography.labelLarge,
                fontWeight = FontWeight.SemiBold,
                color = color,
                modifier = Modifier
                    .background(color.copy(alpha = if (busy) 0.07f else 0.12f), RoundedCornerShape(6.dp))
                    .clickable(enabled = !busy, onClick = onStatus)
                    .padding(horizontal = Tokens.Spacing.m, vertical = Tokens.Spacing.s)
                    .tagged("task-detail-status")
                    .semantics { contentDescription = "$statusField: $label" },
            )
        }
        task.priority?.let { priority ->
            TaskDetailSection(stringResource(R.string.weldcrm_tasks_field_priority)) {
                Text(priorityLabel(priority), style = text, color = Color(CrmLogic.priorityColor(priority)))
            }
        }
        task.record?.let { record ->
            TaskDetailSection(stringResource(R.string.weldcrm_tasks_field_record)) {
                Row(
                    Modifier.clickable { onRecord(record) }.padding(vertical = 2.dp).tagged("task-detail-record"),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.s),
                ) {
                    Text(record.name?.takeIf { it.isNotEmpty() } ?: stringResource(R.string.weldcrm_common_unknown), style = text, color = Tokens.Palette.link.current())
                    Icon(Icons.AutoMirrored.Outlined.KeyboardArrowRight, contentDescription = null, tint = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.size(16.dp))
                }
            }
        }
        if (CrmLogic.dueDay(task.dueDate) != null) {
            TaskDetailSection(stringResource(R.string.weldcrm_tasks_field_due_date)) {
                TaskIconLine(Icons.Outlined.CalendarToday, dueLabel(task.dueDate))
            }
        }
        task.repeat?.let { repeat ->
            TaskDetailSection(stringResource(R.string.weldcrm_tasks_field_repeat)) {
                TaskIconLine(Icons.Outlined.Repeat, repeatLabel(repeat.frequency))
            }
        }
        if (task.assignees.isNotEmpty()) {
            TaskDetailSection(stringResource(R.string.weldcrm_tasks_field_assignees)) {
                Text(assigneeNames(task.assignees.map { it.id }), style = text)
            }
        }
        if (task.labels.isNotEmpty()) {
            TaskDetailSection(stringResource(R.string.weldcrm_tasks_field_labels)) {
                FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    task.labels.forEach { label ->
                        Text(
                            label,
                            style = MaterialTheme.typography.bodySmall,
                            modifier = Modifier.background(MaterialTheme.colorScheme.secondaryContainer, RoundedCornerShape(12.dp)).padding(horizontal = 10.dp, vertical = 4.dp),
                        )
                    }
                }
            }
        }
        TaskDetailSection(stringResource(R.string.weldcrm_tasks_field_created)) {
            val created = WeldDate.parse(task.createdAt)?.atZone(ZoneId.systemDefault())?.toLocalDate()
            Text(created?.format(DateTimeFormatter.ofLocalizedDate(FormatStyle.LONG)) ?: stringResource(R.string.weldcrm_common_dash), style = text)
        }
    }
}

@Composable
private fun TaskIconLine(icon: androidx.compose.ui.graphics.vector.ImageVector, text: String) {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.s)) {
        Icon(icon, contentDescription = null, modifier = Modifier.size(16.dp))
        Text(text, style = MaterialTheme.typography.bodyLarge)
    }
}

@Composable
private fun ColumnScope.TaskFormBody(
    repository: CrmRepository,
    form: TaskSheetForm,
    onChange: (TaskSheetForm) -> Unit,
    errors: Map<String, FieldError>,
    canClearPriority: Boolean,
    assigneeNames: (List<String>) -> String,
    onPick: (TaskSheetPicker) -> Unit,
) {
    val titleLabel = stringResource(R.string.weldcrm_tasks_field_title)
    val recordLabel = stringResource(R.string.weldcrm_tasks_field_record)
    Column(Modifier.weight(1f).fillMaxWidth().verticalScroll(rememberScrollState()).padding(horizontal = 20.dp, vertical = Tokens.Spacing.l)) {
        FormField(
            label = titleLabel,
            value = form.title,
            onChange = { onChange(form.copy(title = it)) },
            placeholder = stringResource(R.string.weldcrm_tasks_title_placeholder),
            required = true,
            error = errorText(errors["title"], titleLabel),
            tag = "task-title",
        )
        FormField(
            label = stringResource(R.string.weldcrm_tasks_field_description_optional),
            value = form.description,
            onChange = { onChange(form.copy(description = it)) },
            placeholder = stringResource(R.string.weldcrm_tasks_description_placeholder),
            multiline = true,
            tag = "task-description",
        )
        RecordRefField(
            repository = repository,
            label = recordLabel,
            value = form.record,
            onChange = { onChange(form.copy(record = it)) },
            required = true,
            error = errorText(errors["record"], recordLabel),
            tag = "task-record",
        )
        SelectField(
            label = stringResource(R.string.weldcrm_tasks_field_status),
            value = taskStatusLabel(form.status),
            color = taskStatusColor(form.status),
            onClick = { onPick(TaskSheetPicker.STATUS) },
            tag = "task-status",
        )
        SelectField(
            label = stringResource(R.string.weldcrm_tasks_field_priority),
            value = form.priority?.let { priorityLabel(it) },
            placeholder = stringResource(R.string.weldcrm_tasks_no_priority),
            color = form.priority?.let { Color(CrmLogic.priorityColor(it)) },
            onClick = { onPick(TaskSheetPicker.PRIORITY) },
            onClear = if (canClearPriority) ({ onChange(form.copy(priority = null)) }) else null,
            tag = "task-priority",
        )
        DateField(
            label = stringResource(R.string.weldcrm_tasks_field_due_date_optional),
            value = form.dueDate,
            onChange = { onChange(form.copy(dueDate = it)) },
            tag = "task-due-date",
            today = WorkspaceClock.today(),
        )
        SelectField(
            label = stringResource(R.string.weldcrm_tasks_field_assignees),
            value = form.assigneeIds.takeIf { it.isNotEmpty() }?.let(assigneeNames),
            placeholder = stringResource(R.string.weldcrm_tasks_unassigned),
            onClick = { onPick(TaskSheetPicker.ASSIGNEES) },
            onClear = { onChange(form.copy(assigneeIds = emptyList())) },
            tag = "task-assignees",
        )
        SelectField(
            label = stringResource(R.string.weldcrm_tasks_field_repeat),
            value = form.repeat?.let { repeatLabel(it) },
            placeholder = stringResource(R.string.weldcrm_tasks_repeat_never),
            onClick = { onPick(TaskSheetPicker.REPEAT) },
            onClear = { onChange(form.copy(repeat = null)) },
            tag = "task-repeat",
        )
        TagInput(
            label = stringResource(R.string.weldcrm_tasks_field_labels),
            value = form.labels,
            placeholder = stringResource(R.string.weldcrm_tasks_labels_placeholder),
            onChange = { onChange(form.copy(labels = it)) },
        )
        BottomSpace()
    }
}

