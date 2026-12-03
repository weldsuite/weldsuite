package com.weldsuite.weldagent.ui

import android.content.Intent
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.OpenInFull
import androidx.compose.material.icons.outlined.Share
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.weldsuite.weldagent.AgentLogic
import com.weldsuite.weldagent.ChatVisual
import com.weldsuite.weldagent.CsvHeaders
import com.weldsuite.weldagent.R
import com.weldsuite.weldagent.Visuals
import org.weldsuite.ui.Card
import org.weldsuite.ui.StatusBadge
import org.weldsuite.ui.Tokens
import org.weldsuite.ui.tagged
import java.util.Locale

/** The table rows a visual shows in the chat; the rest open with "Show all". */
private const val INLINE_ROWS = 8

/**
 * One visual in an agent's reply (ADR AGENT-017): a chart, figures, a table
 * or record cards, with Expand (full screen) and Share (its data as CSV).
 * Tapping a bar, slice, figure or row writes a follow-up into the composer.
 */
@Composable
fun ChatVisualCard(visual: ChatVisual, serverOrigin: String, onAsk: ((String) -> Unit)?) {
    var expanded by remember { mutableStateOf(false) }
    val context = LocalContext.current
    val kind = stringResource(
        when (visual) {
            is ChatVisual.Chart -> R.string.weldagent_visuals_kinds_chart
            is ChatVisual.Stats -> R.string.weldagent_visuals_kinds_stats
            is ChatVisual.Table -> R.string.weldagent_visuals_kinds_table
            is ChatVisual.Records -> R.string.weldagent_visuals_kinds_records
        },
    )
    val title = Visuals.title(visual).ifEmpty { kind }
    val description = (visual as? ChatVisual.Chart)?.description
    val caption = (visual as? ChatVisual.Chart)?.caption
    val ask: ((String, String?) -> Unit)? = onAsk?.let { send ->
        { label, value ->
            expanded = false
            send(
                if (value != null) {
                    context.getString(R.string.weldagent_visuals_ask_prompt_value, label, value, title)
                } else {
                    context.getString(R.string.weldagent_visuals_ask_prompt, label, title)
                },
            )
        }
    }
    val headers = CsvHeaders(
        label = stringResource(R.string.weldagent_visuals_csv_label),
        value = stringResource(R.string.weldagent_visuals_csv_value),
        change = stringResource(R.string.weldagent_visuals_csv_change),
        type = stringResource(R.string.weldagent_visuals_csv_type),
        status = stringResource(R.string.weldagent_visuals_csv_status),
        details = stringResource(R.string.weldagent_visuals_csv_details),
        id = stringResource(R.string.weldagent_visuals_csv_id),
    )
    val shareLabel = stringResource(R.string.weldagent_visuals_share)
    val share = {
        val send = Intent(Intent.ACTION_SEND).apply {
            type = "text/plain"
            putExtra(Intent.EXTRA_SUBJECT, title)
            putExtra(Intent.EXTRA_TEXT, Visuals.csv(visual, headers))
        }
        context.startActivity(Intent.createChooser(send, shareLabel))
    }

    Card(Modifier.fillMaxWidth().tagged("visual")) {
        Column(Modifier.padding(Tokens.Spacing.m), verticalArrangement = Arrangement.spacedBy(Tokens.Spacing.s)) {
            Row(verticalAlignment = Alignment.Top) {
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Text(title, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold)
                    description?.let { Hint(it) }
                }
                IconButton(onClick = share, modifier = Modifier.tagged("visual-share")) {
                    Icon(Icons.Outlined.Share, contentDescription = shareLabel, tint = MaterialTheme.colorScheme.onSurfaceVariant)
                }
                IconButton(onClick = { expanded = true }, modifier = Modifier.tagged("visual-expand")) {
                    Icon(Icons.Outlined.OpenInFull, contentDescription = stringResource(R.string.weldagent_visuals_expand), tint = MaterialTheme.colorScheme.onSurfaceVariant)
                }
            }
            VisualBody(visual, serverOrigin, expanded = false, ask = ask)
            if (visual is ChatVisual.Table && visual.rows.size > INLINE_ROWS) {
                TextButton(onClick = { expanded = true }, modifier = Modifier.tagged("visual-show-all")) {
                    Text(pluralStringResource(R.plurals.weldagent_visuals_show_all_rows, visual.rows.size, visual.rows.size))
                }
            }
            caption?.let { Hint(it) }
        }
    }

    if (expanded) {
        Dialog(onDismissRequest = { expanded = false }, properties = DialogProperties(usePlatformDefaultWidth = false)) {
            // A dialog is its own window: test tags become resource ids again here.
            Surface(Modifier.fillMaxSize().semantics { testTagsAsResourceId = true }, color = MaterialTheme.colorScheme.background) {
                Column(Modifier.statusBarsPadding().padding(Tokens.Spacing.l), verticalArrangement = Arrangement.spacedBy(Tokens.Spacing.m)) {
                    Row(verticalAlignment = Alignment.Top) {
                        Column(Modifier.weight(1f)) {
                            Text(title, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.SemiBold)
                            description?.let { Hint(it) }
                        }
                        IconButton(onClick = { expanded = false }, modifier = Modifier.tagged("visual-close")) {
                            Icon(Icons.Outlined.Close, contentDescription = stringResource(org.weldsuite.core.R.string.core_common_close))
                        }
                    }
                    Column(Modifier.verticalScroll(rememberScrollState())) {
                        VisualBody(visual, serverOrigin, expanded = true, ask = ask)
                        caption?.let { Hint(it, Modifier.padding(top = Tokens.Spacing.s)) }
                    }
                }
            }
        }
    }
}

@Composable
private fun VisualBody(visual: ChatVisual, serverOrigin: String, expanded: Boolean, ask: ((String, String?) -> Unit)?) {
    val locale = Locale.getDefault()
    when (visual) {
        is ChatVisual.Chart -> VisualChart(
            chart = visual,
            locale = locale,
            otherLabel = stringResource(R.string.weldagent_visuals_other),
            height = if (expanded) 320.dp else 200.dp,
            onPick = ask?.let { send -> { pick -> send(pick.label, pick.value?.let { Visuals.formatNumber(it, visual.format, locale) }) } },
        )
        is ChatVisual.Stats -> KpiGrid(Modifier.padding(horizontal = 0.dp), count = visual.items.size) { index, modifier ->
            val item = visual.items[index]
            val value = Visuals.formatValue(item.value, item.format, locale)
            val change = item.change?.let { Visuals.formatChange(it, locale) }
            val sub = listOfNotNull(change, item.changeLabel).joinToString(" ").ifEmpty { null }
            KpiCard(
                label = item.label,
                value = value,
                sub = sub,
                warn = Visuals.isWorse(item),
                modifier = modifier,
                onClick = ask?.let { send -> { send(item.label, value) } },
            )
        }
        is ChatVisual.Table -> Table(visual, locale, expanded, ask)
        is ChatVisual.Records -> Records(visual, serverOrigin)
    }
}

@Composable
private fun Table(table: ChatVisual.Table, locale: Locale, expanded: Boolean, ask: ((String, String?) -> Unit)?) {
    val rows = if (expanded) table.rows else table.rows.take(INLINE_ROWS)
    val numeric = table.columns.indices.map { Visuals.isNumericColumn(table, it) }
    Column(Modifier.horizontalScroll(rememberScrollState())) {
        Row(Modifier.background(MaterialTheme.colorScheme.surfaceVariant)) {
            table.columns.forEachIndexed { c, column ->
                Text(
                    column.label,
                    style = MaterialTheme.typography.labelSmall,
                    fontWeight = FontWeight.SemiBold,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    textAlign = if (numeric[c]) TextAlign.End else TextAlign.Start,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.width(120.dp).padding(8.dp),
                )
            }
        }
        rows.forEachIndexed { r, row ->
            Row(Modifier.then(if (ask != null) Modifier.clickable { ask(Visuals.rowLabel(row), null) } else Modifier).tagged("visual-row-$r")) {
                table.columns.forEachIndexed { c, column ->
                    Text(
                        Visuals.formatValue(row.getOrElse(c) { com.weldsuite.weldagent.VisualCell.Empty }, column.format, locale),
                        style = MaterialTheme.typography.bodySmall,
                        textAlign = if (numeric[c]) TextAlign.End else TextAlign.Start,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.width(120.dp).padding(8.dp),
                    )
                }
            }
            HorizontalDivider(Modifier.width(120.dp * table.columns.size), color = MaterialTheme.colorScheme.outlineVariant)
        }
    }
}

@Composable
private fun Records(records: ChatVisual.Records, serverOrigin: String) {
    val uri = LocalUriHandler.current
    Column {
        records.items.forEach { item ->
            val path = AgentLogic.recordPagePath(item.entityType, item.id)
            ListRow(
                title = item.label,
                subtitle = item.subtitle,
                meta = item.fields.joinToString(" · ") { "${it.label} ${it.value}" }.ifEmpty { null },
                badge = item.status?.let { status -> { StatusBadge(status, MaterialTheme.colorScheme.onSurfaceVariant) } },
                tag = "record-${item.entityType}-${item.id}",
                onClick = path?.let { { uri.openUri(serverOrigin.trimEnd('/') + it) } },
            )
        }
    }
}
