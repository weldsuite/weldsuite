package com.weldsuite.weldagent.ui

import androidx.annotation.StringRes
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.weldsuite.weldagent.Ago
import com.weldsuite.weldagent.AgentBadge
import com.weldsuite.weldagent.AgentItem
import com.weldsuite.weldagent.AgentLogic
import com.weldsuite.weldagent.R
import com.weldsuite.weldagent.RunItem
import com.weldsuite.weldagent.RunTrigger
import org.weldsuite.core.LoadState
import org.weldsuite.ui.Card
import org.weldsuite.ui.EmptyState
import org.weldsuite.ui.LoadErrorState
import org.weldsuite.ui.StatusBadge
import org.weldsuite.ui.Tokens
import org.weldsuite.ui.tagged

/**
 * A screen of the app: its bar (a tab's title, or a pushed page's with the
 * way back), what sits under it, and a list that pulls to refresh.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun Page(
    title: String,
    refreshing: Boolean,
    onRefresh: () -> Unit,
    tag: String,
    onBack: (() -> Unit)? = null,
    actions: @Composable () -> Unit = {},
    header: @Composable ColumnScope.() -> Unit = {},
    content: LazyListScope.() -> Unit,
) {
    Column(Modifier.fillMaxSize().tagged(tag)) {
        if (onBack != null) BackBar(title, onBack, actions) else TopAppBar(title = { Text(title) }, actions = { actions() })
        header()
        PullToRefreshBox(isRefreshing = refreshing, onRefresh = onRefresh, modifier = Modifier.fillMaxSize()) {
            LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 96.dp)) { content() }
        }
    }
}

/** A pushed screen's bar: the way back, the title, and its actions. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun BackBar(title: String, onBack: () -> Unit, actions: @Composable () -> Unit = {}) {
    TopAppBar(
        title = { Text(title, maxLines = 1, overflow = TextOverflow.Ellipsis) },
        navigationIcon = {
            IconButton(onClick = onBack, modifier = Modifier.tagged("back")) {
                Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = stringResource(R.string.weldagent_common_back))
            }
        },
        actions = { actions() },
    )
}

/** A spinner as a list item. */
fun LazyListScope.loading(key: String = "loading") {
    item(key) {
        Box(Modifier.fillMaxWidth().padding(Tokens.Spacing.xl), contentAlignment = Alignment.Center) { CircularProgressIndicator() }
    }
}

/** A list item that says there is nothing: [title] and [description] are string resources. */
fun LazyListScope.empty(@StringRes title: Int, @StringRes description: Int? = null, key: String = "empty") {
    item(key) { EmptyState(stringResource(title), description?.let { stringResource(it) }, Modifier.tagged(key)) }
}

/** A list item that says loading failed, with "Try again". */
fun LazyListScope.failed(error: Throwable?, onRetry: () -> Unit, key: String = "failed") {
    item(key) { Box(Modifier.fillMaxWidth().padding(vertical = 48.dp).tagged("load-error")) { LoadErrorState(error, onRetry) } }
}

/** The first load of [state] as list items: a spinner, the error, or [content]. A failed reload keeps the data. */
fun <T> LazyListScope.query(state: LoadState<T>, onRetry: () -> Unit, content: LazyListScope.(T) -> Unit) {
    val data = state.data
    when {
        data != null -> content(data)
        state.error != null -> failed(state.error, onRetry)
        else -> loading()
    }
}

/** A section's title above its rows. */
@Composable
fun SectionLabel(text: String, modifier: Modifier = Modifier) {
    Text(
        text,
        style = MaterialTheme.typography.labelLarge,
        fontWeight = FontWeight.SemiBold,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        modifier = modifier.padding(start = Tokens.Spacing.l, end = Tokens.Spacing.l, top = Tokens.Spacing.xl, bottom = Tokens.Spacing.s),
    )
}

/** The platform's neutral icon square in front of a row. */
@Composable
fun IconTile(icon: ImageVector, modifier: Modifier = Modifier) {
    Box(
        modifier.size(36.dp).background(MaterialTheme.colorScheme.surfaceVariant, RoundedCornerShape(Tokens.Radius.medium)),
        contentAlignment = Alignment.Center,
    ) {
        Icon(icon, contentDescription = null, tint = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.size(18.dp))
    }
}

/** A list row: an icon, a title with a line under it, a figure and a badge on the right. */
@Composable
fun ListRow(
    title: String,
    modifier: Modifier = Modifier,
    subtitle: String? = null,
    meta: String? = null,
    trailing: String? = null,
    leading: (@Composable () -> Unit)? = null,
    badge: (@Composable () -> Unit)? = null,
    tag: String? = null,
    enabled: Boolean = true,
    onClick: (() -> Unit)? = null,
) {
    Column(
        modifier
            .fillMaxWidth()
            .then(if (onClick != null) Modifier.clickable(enabled = enabled, onClick = onClick) else Modifier)
            .tagged(tag),
    ) {
        Row(
            Modifier.fillMaxWidth().padding(horizontal = Tokens.Spacing.l, vertical = Tokens.Spacing.m),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.m),
        ) {
            leading?.invoke()
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(
                    title,
                    style = MaterialTheme.typography.bodyMedium,
                    fontWeight = FontWeight.Medium,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                subtitle?.takeIf { it.isNotEmpty() }?.let {
                    Text(
                        it,
                        style = MaterialTheme.typography.bodyMedium.copy(fontSize = 13.sp, lineHeight = 18.sp),
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
                meta?.takeIf { it.isNotEmpty() }?.let {
                    Text(it, style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1)
                }
            }
            if (trailing != null || badge != null) {
                Column(horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    badge?.invoke()
                    trailing?.let { Text(it, style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant) }
                }
            }
        }
        HorizontalDivider(Modifier.padding(start = Tokens.Spacing.l), color = MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.7f))
    }
}

/** A figure tile: its label, the value, and a line under it. */
@Composable
fun KpiCard(label: String, value: String, modifier: Modifier = Modifier, sub: String? = null, warn: Boolean = false, tag: String? = null, onClick: (() -> Unit)? = null) {
    val body: @Composable ColumnScope.() -> Unit = {
        Column(Modifier.padding(horizontal = 14.dp, vertical = Tokens.Spacing.m)) {
            Text(label, style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(
                value,
                style = MaterialTheme.typography.titleLarge,
                fontWeight = FontWeight.Bold,
                color = if (warn) Tokens.Status.danger.current() else MaterialTheme.colorScheme.onSurface,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.padding(top = 4.dp),
            )
            // Always there, so tiles without a line keep the same height.
            Text(sub ?: " ", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
    }
    if (onClick != null) Card(onClick = onClick, modifier = modifier.tagged(tag), content = body) else Card(modifier = modifier.tagged(tag), content = body)
}

/** Two figure tiles a row; an odd last one takes the whole row. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun KpiGrid(modifier: Modifier = Modifier, count: Int, tile: @Composable (index: Int, modifier: Modifier) -> Unit) {
    Column(modifier.fillMaxWidth().padding(horizontal = Tokens.Spacing.l), verticalArrangement = Arrangement.spacedBy(Tokens.Spacing.s)) {
        (0 until count).chunked(2).forEach { pair ->
            Row(horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.s)) {
                pair.forEach { index -> tile(index, Modifier.weight(1f)) }
            }
        }
    }
}

/** Chips that wrap, for permission keys and event names. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun Chips(items: List<String>, modifier: Modifier = Modifier) {
    FlowRow(modifier, horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        items.forEach { StatusBadge(it, MaterialTheme.colorScheme.onSurfaceVariant) }
    }
}

/** "5m ago", "Just now", "Never". */
@Composable
fun agoText(ago: Ago): String = when (ago) {
    Ago.Never -> stringResource(R.string.weldagent_relative_time_never)
    Ago.JustNow -> stringResource(R.string.weldagent_relative_time_just_now)
    is Ago.Minutes -> stringResource(R.string.weldagent_relative_time_minutes_ago, ago.count)
    is Ago.Hours -> stringResource(R.string.weldagent_relative_time_hours_ago, ago.count)
    is Ago.Days -> stringResource(R.string.weldagent_relative_time_days_ago, ago.count)
}

@Composable
fun agoText(timestamp: String?): String = agoText(AgentLogic.ago(timestamp))

/** The agent's badge, in the platform's colours: amber while setting up, green when active, muted otherwise. */
@Composable
fun AgentBadgeView(agent: AgentItem) {
    when (AgentLogic.badge(agent)) {
        AgentBadge.Setup -> StatusBadge(stringResource(R.string.weldagent_status_setup), Tokens.Status.warning.current())
        AgentBadge.Active -> StatusBadge(stringResource(R.string.weldagent_status_active), Tokens.Status.success.current())
        AgentBadge.Paused -> StatusBadge(stringResource(R.string.weldagent_status_paused), MaterialTheme.colorScheme.onSurfaceVariant)
        AgentBadge.Draft -> StatusBadge(stringResource(R.string.weldagent_status_draft), MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

/** A run's status badge. */
@Composable
fun RunBadge(status: String) {
    val (label, color) = when (status) {
        "queued" -> R.string.weldagent_status_queued to Tokens.Status.warning.current()
        "running" -> R.string.weldagent_status_running to Tokens.Status.info.current()
        "completed" -> R.string.weldagent_status_completed to Tokens.Status.success.current()
        "success" -> R.string.weldagent_status_success to Tokens.Status.success.current()
        "failed" -> R.string.weldagent_status_failed to Tokens.Status.danger.current()
        "cancelled" -> R.string.weldagent_status_cancelled to MaterialTheme.colorScheme.onSurfaceVariant
        "deferred" -> R.string.weldagent_status_deferred to MaterialTheme.colorScheme.onSurfaceVariant
        else -> null to MaterialTheme.colorScheme.onSurfaceVariant
    }
    StatusBadge(label?.let { stringResource(it) } ?: status, color)
}

/** What started a run, in words. */
@Composable
fun triggerText(type: String?): String = stringResource(
    when (AgentLogic.trigger(type)) {
        RunTrigger.Manual -> R.string.weldagent_activity_trigger_manual
        RunTrigger.Event -> R.string.weldagent_activity_trigger_event
        RunTrigger.Chat -> R.string.weldagent_activity_trigger_chat
        RunTrigger.Routine -> R.string.weldagent_activity_trigger_routine
    },
)

/** What a run said it did, its error, or a dash. */
@Composable
fun runSummary(run: RunItem): String = run.summary ?: run.error ?: stringResource(R.string.weldagent_common_dash)

/** "3 runs". */
@Composable
fun runsText(count: Int): String = pluralStringResource(R.plurals.weldagent_agents_runs, count, count)

/** A rounded panel on the card colour, with an optional heading. */
@Composable
fun Panel(title: String?, modifier: Modifier = Modifier, tag: String? = null, content: @Composable ColumnScope.() -> Unit) {
    Card(modifier.fillMaxWidth().padding(horizontal = Tokens.Spacing.l, vertical = Tokens.Spacing.s).tagged(tag)) {
        Column(Modifier.padding(Tokens.Spacing.l), verticalArrangement = Arrangement.spacedBy(Tokens.Spacing.s)) {
            if (title != null) Text(title, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold)
            content()
        }
    }
}

/** A label and its value, on one line. */
@Composable
fun DetailRow(label: String, value: String, strong: Boolean = false, tag: String? = null) {
    Row(Modifier.fillMaxWidth().padding(vertical = 4.dp).tagged(tag), horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.m)) {
        Text(label, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.weight(1f))
        Text(value, style = MaterialTheme.typography.bodyMedium, fontWeight = if (strong) FontWeight.SemiBold else FontWeight.Normal)
    }
}

/** A muted note. */
@Composable
fun Hint(text: String, modifier: Modifier = Modifier, color: Color = MaterialTheme.colorScheme.onSurfaceVariant) {
    Text(text, style = MaterialTheme.typography.bodySmall, color = color, modifier = modifier)
}
