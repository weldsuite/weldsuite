package com.weldsuite.weldcrm.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.CalendarToday
import androidx.compose.material.icons.outlined.Check
import androidx.compose.material.icons.outlined.Flag
import androidx.compose.material.icons.outlined.Repeat
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.weldsuite.weldcrm.CrmLogic
import com.weldsuite.weldcrm.CrmTask
import com.weldsuite.weldcrm.R
import org.weldsuite.ui.Tokens
import org.weldsuite.ui.initialsOf
import org.weldsuite.ui.tagged
import java.time.LocalDate

/**
 * One task row (the Expo app's `TaskItem`): the checkbox, the title, and a
 * line with its status, priority, company or person, due date, repeat and
 * the first three assignees. Tags `task-row` and `task-toggle`.
 * [showRecord] false on a record's own Tasks tab.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun TaskItem(task: CrmTask, onToggle: () -> Unit, onClick: () -> Unit, showRecord: Boolean = true) {
    val due = CrmLogic.dueDay(task.dueDate)
    // Strictly before today: a task due today isn't overdue until the day has passed.
    val overdue = due != null && !task.completed && due.isBefore(LocalDate.now())
    val muted = MaterialTheme.colorScheme.onSurfaceVariant
    val danger = Tokens.Status.danger.current()
    val toggleLabel = stringResource(if (task.completed) R.string.weldcrm_tasks_mark_not_done else R.string.weldcrm_tasks_mark_done)

    Row(
        Modifier.fillMaxWidth().clickable(onClick = onClick).padding(vertical = 10.dp).tagged("task-row"),
        verticalAlignment = Alignment.Top,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        TaskCheckbox(checked = task.completed, label = toggleLabel, onToggle = onToggle)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Text(
                task.title,
                style = MaterialTheme.typography.bodyMedium,
                fontWeight = FontWeight.Medium,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                textDecoration = if (task.completed) TextDecoration.LineThrough else null,
                modifier = if (task.completed) Modifier.alpha(0.5f) else Modifier,
            )
            FlowRow(
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalArrangement = Arrangement.spacedBy(4.dp),
                itemVerticalAlignment = Alignment.CenterVertically,
            ) {
                Pill(taskStatusLabel(task.status), taskStatusColor(task.status))
                task.priority?.let { priority ->
                    val color = Color(CrmLogic.priorityColor(priority))
                    TaskMetaItem(icon = { Icon(Icons.Outlined.Flag, contentDescription = null, tint = color, modifier = Modifier.size(11.dp)) }, text = priorityLabel(priority), color = color)
                }
                val recordName = task.record?.name
                if (showRecord && !recordName.isNullOrEmpty()) {
                    Text(recordName, style = MaterialTheme.typography.labelSmall, color = muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
                if (due != null) {
                    val color = if (overdue) danger else muted
                    TaskMetaItem(icon = { Icon(Icons.Outlined.CalendarToday, contentDescription = null, tint = color, modifier = Modifier.size(11.dp)) }, text = dueLabel(task.dueDate), color = color)
                }
                if (task.repeat != null) {
                    Icon(Icons.Outlined.Repeat, contentDescription = repeatLabel(task.repeat.frequency), tint = muted, modifier = Modifier.size(11.dp))
                }
                task.assignees.take(3).forEach { person ->
                    Box(
                        Modifier.size(20.dp).background(MaterialTheme.colorScheme.secondaryContainer, RoundedCornerShape(4.dp))
                            .semantics { contentDescription = person.name },
                        contentAlignment = Alignment.Center,
                    ) {
                        Text(initialsOf(person.name), fontSize = 8.sp, fontWeight = FontWeight.SemiBold, color = muted)
                    }
                }
            }
        }
    }
}

/** The task's checkbox, with a touch area larger than the box. */
@Composable
private fun TaskCheckbox(checked: Boolean, label: String, onToggle: () -> Unit) {
    val accent = MaterialTheme.colorScheme.primary
    Box(
        Modifier.size(28.dp)
            .toggleable(value = checked, role = Role.Checkbox, onValueChange = { onToggle() })
            .semantics { contentDescription = label }
            .tagged("task-toggle"),
        contentAlignment = Alignment.TopStart,
    ) {
        Box(
            Modifier.size(20.dp)
                .background(if (checked) accent else Color.Transparent, RoundedCornerShape(5.dp))
                .border(1.25.dp, if (checked) accent else MaterialTheme.colorScheme.outline, RoundedCornerShape(5.dp)),
            contentAlignment = Alignment.Center,
        ) {
            if (checked) Icon(Icons.Outlined.Check, contentDescription = null, tint = MaterialTheme.colorScheme.onPrimary, modifier = Modifier.size(16.dp))
        }
    }
}

@Composable
private fun TaskMetaItem(icon: @Composable () -> Unit, text: String, color: Color) {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(3.dp)) {
        icon()
        Text(text, style = MaterialTheme.typography.labelSmall, color = color, maxLines = 1)
    }
}
