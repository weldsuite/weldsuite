package com.weldsuite.weldflow.ui

import org.weldsuite.ui.ink
import android.content.res.Resources
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Flag
import androidx.compose.material.icons.outlined.Check
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.CloudOff
import androidx.compose.material.icons.outlined.Search
import androidx.compose.material.icons.outlined.WarningAmber
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.weldsuite.weldflow.Delivery
import com.weldsuite.weldflow.FlowLogic
import com.weldsuite.weldflow.FlowRepository
import com.weldsuite.weldflow.ItemType
import com.weldsuite.weldflow.R
import java.time.Instant
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle
import java.util.Locale
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.drop
import org.weldsuite.core.api.ApiException
import org.weldsuite.core.apiErrorMessage
import org.weldsuite.ui.CircularProgressIndicator
import org.weldsuite.ui.DayNight
import org.weldsuite.ui.IconButton
import org.weldsuite.ui.OutlinedButton
import org.weldsuite.ui.Tokens
import org.weldsuite.ui.clickable
import org.weldsuite.ui.tagged

// WeldFlow's pieces of the web platform's look: its status and priority
// colours, the list row, the filter chips, the search field, the empty and
// error state, section cards and sheet rows.

/** The hub topics that change what WeldFlow shows (the Expo app's sync map). */
val FLOW_TOPICS = listOf(
    "project", "project_task", "project_member", "project_label", "project_milestone", "project_sprint",
    "project_goal", "project_document", "project_whiteboard", "project_file", "project_time_entry",
    "project_timesheet", "task", "personal_task",
)

/** The Tailwind colours of the platform's WeldFlow badges, light and dark. */
object FlowColors {
    val gray = DayNight(Color(0xFF6B7280), Color(0xFF9CA3AF))
    val blue = DayNight(Color(0xFF2563EB), Color(0xFF60A5FA))
    val yellow = DayNight(Color(0xFFCA8A04), Color(0xFFFACC15))
    val purple = DayNight(Color(0xFF9333EA), Color(0xFFC084FC))
    val emerald = DayNight(Color(0xFF059669), Color(0xFF34D399))
    val orange = DayNight(Color(0xFFEA580C), Color(0xFFFB923C))
    val green = DayNight(Color(0xFF16A34A), Color(0xFF4ADE80))
    val violet = DayNight(Color(0xFF7C3AED), Color(0xFFA78BFA))
    val pink = DayNight(Color(0xFFDB2777), Color(0xFFF472B6))
    val amber = DayNight(Color(0xFFB45309), Color(0xFFFBBF24))
    val red = DayNight(Color(0xFFDC2626), Color(0xFFF87171))

    /** WeldFlow's coral: the project colour when none can be read. */
    val brand = Color(0xFFE84C3D)
}

/** The platform's colour for a task status. */
@Composable
fun taskStatusColor(status: String): Color = when (status) {
    "in_progress" -> FlowColors.blue
    "review" -> FlowColors.yellow
    "testing" -> FlowColors.purple
    "done" -> FlowColors.emerald
    else -> FlowColors.gray
}.current()

/** The platform's colour for a priority. */
@Composable
fun priorityColor(priority: String): Color = when (priority) {
    "critical", "urgent" -> FlowColors.red
    "high" -> FlowColors.orange
    "medium" -> FlowColors.blue
    else -> FlowColors.gray
}.current()

/** The platform's colour for a project status. */
@Composable
fun projectStatusColor(status: String): Color = when (FlowLogic.projectStatusKey(status)) {
    "active" -> FlowColors.emerald
    "planning" -> FlowColors.blue
    else -> FlowColors.gray
}.current()

@Composable
fun taskStatusName(status: String): String = when (status) {
    "backlog" -> stringResource(R.string.weldflow_task_status_backlog)
    "todo" -> stringResource(R.string.weldflow_task_status_todo)
    "in_progress" -> stringResource(R.string.weldflow_task_status_in_progress)
    "review" -> stringResource(R.string.weldflow_task_status_review)
    "testing" -> stringResource(R.string.weldflow_task_status_testing)
    "done" -> stringResource(R.string.weldflow_task_status_done)
    "cancelled" -> stringResource(R.string.weldflow_task_status_cancelled)
    else -> status
}

@Composable
fun projectStatusName(status: String): String = when (FlowLogic.projectStatusKey(status)) {
    "planning" -> stringResource(R.string.weldflow_project_status_planning)
    "active" -> stringResource(R.string.weldflow_project_status_active)
    "onhold" -> stringResource(R.string.weldflow_project_status_on_hold)
    "completed" -> stringResource(R.string.weldflow_project_status_completed)
    "cancelled" -> stringResource(R.string.weldflow_project_status_cancelled)
    "closed" -> stringResource(R.string.weldflow_project_status_closed)
    else -> status
}

@Composable
fun priorityName(priority: String): String = when (priority) {
    "critical" -> stringResource(R.string.weldflow_priority_critical)
    "urgent" -> stringResource(R.string.weldflow_priority_urgent)
    "high" -> stringResource(R.string.weldflow_priority_high)
    "medium" -> stringResource(R.string.weldflow_priority_medium)
    "low" -> stringResource(R.string.weldflow_priority_low)
    "none" -> stringResource(R.string.weldflow_priority_none)
    else -> priority
}

/** The platform's colour for an item type. */
@Composable
fun itemTypeColor(type: ItemType): Color = when (type) {
    ItemType.Epic -> FlowColors.violet
    ItemType.Feature -> FlowColors.pink
    ItemType.Story -> FlowColors.green
    ItemType.Bug -> FlowColors.red
    ItemType.Task -> FlowColors.blue
    ItemType.Spike -> FlowColors.amber
    ItemType.Subtask -> FlowColors.gray
}.current()

@Composable
fun itemTypeName(type: ItemType, delivery: Delivery): String = when (type) {
    ItemType.Epic -> stringResource(R.string.weldflow_item_type_epic)
    ItemType.Feature -> stringResource(R.string.weldflow_item_type_feature)
    ItemType.Story -> stringResource(if (delivery.userStories) R.string.weldflow_item_type_story else R.string.weldflow_item_type_pbi)
    ItemType.Bug -> stringResource(R.string.weldflow_item_type_bug)
    ItemType.Task -> stringResource(R.string.weldflow_item_type_task)
    ItemType.Spike -> stringResource(R.string.weldflow_item_type_spike)
    ItemType.Subtask -> stringResource(R.string.weldflow_item_type_subtask)
}

/** An item's type as a letter on a soft square, as on the platform; the type's name is what a screen reader says. */
@Composable
fun ItemTypeBadge(type: ItemType, delivery: Delivery, modifier: Modifier = Modifier, size: androidx.compose.ui.unit.Dp = 20.dp) {
    val color = itemTypeColor(type)
    val name = itemTypeName(type, delivery)
    Box(
        modifier
            .size(size)
            .background(color.copy(alpha = 0.15f), RoundedCornerShape(size * 0.25f))
            .clearAndSetSemantics { contentDescription = name },
        contentAlignment = Alignment.Center,
    ) {
        val fontSize = with(LocalDensity.current) { (size * 0.55f).toSp() }
        Text(FlowLogic.itemTypeLetter(type, delivery), color = color, fontSize = fontSize, lineHeight = fontSize, fontWeight = FontWeight.Bold)
    }
}

/** A colour stored on a project or label, as a Compose colour. */
fun storedColor(value: String?, fallback: Int = FlowLogic.BRAND_RGB): Color = Color(0xFF000000 or FlowLogic.colorRgb(value, fallback).toLong())

/** A task status as a badge. */
@Composable
fun TaskStatusBadge(status: String, modifier: Modifier = Modifier) {
    org.weldsuite.ui.StatusBadge(taskStatusName(status), taskStatusColor(status), modifier)
}

/** A project status as a badge. */
@Composable
fun ProjectStatusBadge(status: String, modifier: Modifier = Modifier) {
    org.weldsuite.ui.StatusBadge(projectStatusName(status), projectStatusColor(status), modifier)
}

/** A priority: the platform's flag in its colour, with the name when [showLabel]. */
@Composable
fun PriorityIndicator(priority: String, showLabel: Boolean, modifier: Modifier = Modifier) {
    val color = priorityColor(priority)
    Row(modifier, verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
        Icon(Icons.Filled.Flag, contentDescription = null, tint = color, modifier = Modifier.size(14.dp))
        if (showLabel) Text(priorityName(priority), style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.SemiBold, color = color)
    }
}

/** The app's locale, for dates. */
@Composable
fun appLocale(): Locale = LocalConfiguration.current.locales[0] ?: Locale.getDefault()

/** "5 Dec 2026". */
fun longDate(day: LocalDate, locale: Locale): String = day.format(DateTimeFormatter.ofLocalizedDate(FormatStyle.MEDIUM).withLocale(locale))

/** "5 Dec", for dense rows. */
fun shortDate(day: LocalDate, locale: Locale): String = day.format(DateTimeFormatter.ofPattern("d MMM", locale))

/** A due date for a row: "Due 5 Dec". */
@Composable
fun dueText(dueDate: String?): String? {
    val day = FlowLogic.day(dueDate) ?: return null
    return stringResource(R.string.weldflow_common_due_on, shortDate(day, appLocale()))
}

/** Minutes as "1h 05m" or "45m". */
@Composable
fun minutesText(minutes: Double): String = minutesText(LocalContext.current.resources, minutes)

/** [minutesText] outside composition, for a toast after a write. */
fun minutesText(resources: Resources, minutes: Double): String {
    val (hours, rest) = FlowLogic.splitMinutes(minutes)
    return if (hours == 0) {
        resources.getString(R.string.weldflow_time_minutes_only, rest.toString())
    } else {
        resources.getString(R.string.weldflow_time_hours_minutes, hours.toString(), rest.toString().padStart(2, '0'))
    }
}

/** The current time, read again every [intervalMillis] while [active]. */
@Composable
fun rememberNow(active: Boolean = true, intervalMillis: Long = 1_000): Instant {
    val now by produceState(Instant.now(), active) {
        value = Instant.now()
        while (active) {
            delay(intervalMillis)
            value = Instant.now()
        }
    }
    return now
}

/** Reload whenever the repository records a write (after the first value). */
@Composable
fun OnChanges(repository: FlowRepository, reload: () -> Unit) {
    val latest by rememberUpdatedState(reload)
    LaunchedEffect(repository) {
        repository.changes.drop(1).collect { latest() }
    }
}

/** A screen with the platform's top bar: a title, an optional subtitle and back arrow, actions. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun FlowScaffold(
    title: String,
    subtitle: String? = null,
    onBack: (() -> Unit)? = null,
    actions: @Composable RowScope.() -> Unit = {},
    content: @Composable (androidx.compose.foundation.layout.PaddingValues) -> Unit,
) {
    Scaffold(
        topBar = {
            TopAppBar(
                title = {
                    Column {
                        Text(title, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.tagged("screen-title"))
                        if (subtitle != null) {
                            Text(
                                subtitle,
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                        }
                    }
                },
                navigationIcon = {
                    if (onBack != null) {
                        IconButton(onClick = onBack, modifier = Modifier.tagged("back")) {
                            Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = stringResource(R.string.weldflow_common_back))
                        }
                    }
                },
                actions = actions,
            )
        },
        contentWindowInsets = androidx.compose.foundation.layout.WindowInsets(0, 0, 0, 0),
        content = content,
    )
}

/** A spinner where a list will be. */
@Composable
fun FlowLoading(modifier: Modifier = Modifier, tag: String = "loading") {
    Box(modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
        CircularProgressIndicator(
            Modifier.size(20.dp).tagged(tag),
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            strokeWidth = 2.dp,
        )
    }
}

/**
 * An empty or failed list, as the platform draws one: the icon on a muted
 * rounded square, a semibold title, a muted description, and an action.
 */
@Composable
fun FlowEmptyState(
    icon: ImageVector,
    title: String,
    description: String?,
    modifier: Modifier = Modifier,
    iconTint: Color = MaterialTheme.colorScheme.onSurfaceVariant,
    iconBackground: Color = MaterialTheme.colorScheme.surfaceVariant,
    action: (@Composable () -> Unit)? = null,
) {
    Column(
        modifier.fillMaxWidth().padding(horizontal = Tokens.Spacing.xl, vertical = 56.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(Tokens.Spacing.s),
    ) {
        Box(Modifier.size(44.dp).background(iconBackground, RoundedCornerShape(Tokens.Radius.large)), contentAlignment = Alignment.Center) {
            Icon(icon, contentDescription = null, tint = iconTint, modifier = Modifier.size(20.dp))
        }
        Text(
            title,
            style = MaterialTheme.typography.titleSmall.copy(fontWeight = FontWeight.SemiBold),
            textAlign = TextAlign.Center,
            modifier = Modifier.padding(top = Tokens.Spacing.xs),
        )
        if (description != null) {
            Text(description, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant, textAlign = TextAlign.Center)
        }
        if (action != null) Box(Modifier.padding(top = Tokens.Spacing.s)) { action() }
    }
}

/** What couldn't load, why, and a way to try again. */
@Composable
fun FlowLoadError(title: String, error: Throwable?, onRetry: () -> Unit, modifier: Modifier = Modifier) {
    Box(modifier.fillMaxSize().tagged("load-error"), contentAlignment = Alignment.Center) {
        val offline = (error as? ApiException)?.isNetwork == true
        val danger = Tokens.Status.danger.current()
        FlowEmptyState(
            icon = if (offline) Icons.Outlined.CloudOff else Icons.Outlined.WarningAmber,
            title = title,
            description = stringResource(apiErrorMessage(error)),
            iconTint = danger,
            iconBackground = danger.copy(alpha = 0.12f),
            action = {
                OutlinedButton(onClick = onRetry, modifier = Modifier.tagged("retry")) {
                    Text(stringResource(R.string.weldflow_common_try_again))
                }
            },
        )
    }
}

/** A coloured rounded square: a project's colour. */
@Composable
fun ColorSwatch(color: Color, size: androidx.compose.ui.unit.Dp = 36.dp) {
    Box(Modifier.size(size).background(color.copy(alpha = 0.15f), RoundedCornerShape(Tokens.Radius.medium)), contentAlignment = Alignment.Center) {
        Box(Modifier.size(size * 0.36f).background(color, CircleShape))
    }
}

/** An icon on the platform's neutral square. */
@Composable
fun IconTile(icon: ImageVector, tint: Color = MaterialTheme.colorScheme.onSurfaceVariant) {
    Box(Modifier.size(36.dp).background(MaterialTheme.colorScheme.surfaceVariant, RoundedCornerShape(Tokens.Radius.medium)), contentAlignment = Alignment.Center) {
        Icon(icon, contentDescription = null, tint = tint, modifier = Modifier.size(18.dp))
    }
}

/**
 * A full-width list row: a leading square, the title with a subtitle,
 * then a meta line and a badge or amount at the end; a hairline under it.
 */
@Composable
fun RecordRow(
    title: String,
    leading: @Composable () -> Unit,
    modifier: Modifier = Modifier,
    subtitle: String? = null,
    meta: String? = null,
    metaColor: Color? = null,
    amount: String? = null,
    badge: (@Composable () -> Unit)? = null,
    onClick: (() -> Unit)? = null,
) {
    Column(modifier) {
        Row(
            Modifier
                .fillMaxWidth()
                .then(if (onClick != null) Modifier.clickable(onClick = onClick) else Modifier)
                .padding(horizontal = Tokens.Spacing.l, vertical = Tokens.Spacing.m),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.m),
        ) {
            leading()
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(title, style = MaterialTheme.typography.titleSmall, maxLines = 2, overflow = TextOverflow.Ellipsis)
                if (subtitle != null) {
                    Text(subtitle, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
                if (meta != null) {
                    Text(meta, style = MaterialTheme.typography.bodySmall, color = metaColor ?: MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1)
                }
            }
            if (amount != null || badge != null) {
                Column(horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    if (amount != null) Text(amount, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold)
                    badge?.invoke()
                }
            }
        }
        HorizontalDivider(Modifier.padding(start = 64.dp), color = MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.6f))
    }
}

/**
 * The platform's outline toggle (`Toggle variant="outline" size="sm"`):
 * bordered, `rounded-md`, filled with the primary colour while on.
 */
@Composable
fun FlowChip(label: String, selected: Boolean, tag: String, onClick: () -> Unit) {
    val colors = MaterialTheme.colorScheme
    Box(
        Modifier
            .height(30.dp)
            .clip(RoundedCornerShape(Tokens.Radius.medium))
            .background(if (selected) colors.primary else Color.Transparent)
            .border(BorderStroke(1.dp, if (selected) colors.primary else colors.outline), RoundedCornerShape(Tokens.Radius.medium))
            .clickable(role = Role.Tab, onClick = onClick)
            .semantics { this.selected = selected }
            .padding(horizontal = 10.dp)
            .tagged(tag),
        contentAlignment = Alignment.Center,
    ) {
        Text(label, style = MaterialTheme.typography.labelMedium, color = if (selected) colors.onPrimary else colors.onSurface, maxLines = 1)
    }
}

/** The platform's search input: a bordered `rounded-md` field with the search icon. */
@Composable
fun FlowSearchField(value: String, onValueChange: (String) -> Unit, placeholder: String, tag: String, modifier: Modifier = Modifier) {
    val colors = MaterialTheme.colorScheme
    BasicTextField(
        value = value,
        onValueChange = onValueChange,
        singleLine = true,
        textStyle = MaterialTheme.typography.bodyMedium.copy(color = colors.onSurface),
        cursorBrush = SolidColor(colors.onSurface),
        modifier = modifier.fillMaxWidth().tagged(tag),
        decorationBox = { field ->
            Row(
                Modifier
                    .fillMaxWidth()
                    .height(40.dp)
                    .border(BorderStroke(1.dp, colors.outlineVariant), RoundedCornerShape(Tokens.Radius.medium))
                    .background(colors.background, RoundedCornerShape(Tokens.Radius.medium))
                    .padding(start = 10.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.s),
            ) {
                Icon(Icons.Outlined.Search, contentDescription = null, tint = colors.onSurfaceVariant, modifier = Modifier.size(16.dp))
                Box(Modifier.weight(1f), contentAlignment = Alignment.CenterStart) {
                    if (value.isEmpty()) {
                        Text(placeholder, style = MaterialTheme.typography.bodyMedium, color = colors.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                    field()
                }
                if (value.isNotEmpty()) {
                    IconButton(onClick = { onValueChange("") }, modifier = Modifier.size(40.dp).tagged("$tag-clear")) {
                        Icon(Icons.Outlined.Close, contentDescription = stringResource(R.string.weldflow_common_clear_search), tint = colors.onSurfaceVariant, modifier = Modifier.size(16.dp))
                    }
                }
            }
        },
    )
}

/** A titled card on a detail screen, with an optional action at the right of the title. */
@Composable
fun SectionCard(
    title: String,
    modifier: Modifier = Modifier,
    padded: Boolean = true,
    action: (@Composable () -> Unit)? = null,
    content: @Composable ColumnScope.() -> Unit,
) {
    Column(modifier.fillMaxWidth().padding(horizontal = Tokens.Spacing.l, vertical = Tokens.Spacing.s)) {
        Row(Modifier.fillMaxWidth().padding(bottom = Tokens.Spacing.s), verticalAlignment = Alignment.CenterVertically) {
            Text(title, style = MaterialTheme.typography.titleSmall, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.weight(1f))
            action?.invoke()
        }
        org.weldsuite.ui.Card(Modifier.fillMaxWidth()) {
            Column(if (padded) Modifier.padding(Tokens.Spacing.l) else Modifier, content = content)
        }
    }
}

/** A label and its value, on one line. */
@Composable
fun DetailRow(label: String, value: String, modifier: Modifier = Modifier) {
    Row(modifier.fillMaxWidth().padding(vertical = 6.dp), horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.m)) {
        Text(label, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.weight(1f))
        Text(value, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Medium, textAlign = TextAlign.End, modifier = Modifier.weight(1.4f))
    }
}

/** A row of a picker sheet, with a check when it is the current choice. */
@Composable
fun SheetOption(selected: Boolean, tag: String?, onClick: () -> Unit, content: @Composable RowScope.() -> Unit) {
    Row(
        Modifier
            .fillMaxWidth()
            .clickable(onClick = onClick)
            .padding(horizontal = Tokens.Spacing.l, vertical = 14.dp)
            .semantics { this.selected = selected }
            .tagged(tag),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.m),
    ) {
        Row(Modifier.weight(1f), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.m), content = content)
        if (selected) Icon(Icons.Outlined.Check, contentDescription = null, tint = MaterialTheme.colorScheme.ink, modifier = Modifier.size(18.dp))
    }
}

/** A sheet's title, with an action at the right. */
@Composable
fun SheetHeader(title: String, action: String? = null, actionTag: String? = null, onAction: () -> Unit = {}) {
    Row(Modifier.fillMaxWidth().padding(horizontal = Tokens.Spacing.l, vertical = Tokens.Spacing.s), verticalAlignment = Alignment.CenterVertically) {
        Text(title, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold, modifier = Modifier.weight(1f))
        if (action != null) {
            org.weldsuite.ui.TextButton(onClick = onAction, modifier = Modifier.tagged(actionTag)) { Text(action) }
        }
    }
}
