package com.weldsuite.weldagent.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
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
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.automirrored.outlined.KeyboardArrowLeft
import androidx.compose.material.icons.automirrored.outlined.KeyboardArrowRight
import androidx.compose.material.icons.automirrored.outlined.OpenInNew
import androidx.compose.material.icons.outlined.ArrowUpward
import androidx.compose.material.icons.outlined.Dashboard
import androidx.compose.material.icons.outlined.GridOn
import androidx.compose.material.icons.outlined.Slideshow
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.weldsuite.weldagent.AgentLogic
import com.weldsuite.weldagent.CellPlace
import com.weldsuite.weldagent.R
import com.weldsuite.weldagent.SheetCell
import com.weldsuite.weldagent.SheetCells
import com.weldsuite.weldagent.VisualCell
import com.weldsuite.weldagent.Visuals
import com.weldsuite.weldagent.Work
import com.weldsuite.weldagent.WorkChange
import com.weldsuite.weldagent.WorkSpec
import java.util.Locale
import kotlinx.coroutines.CancellationException
import org.weldsuite.core.R as CoreR
import org.weldsuite.core.api.ApiException
import org.weldsuite.ui.Card
import org.weldsuite.ui.CenteredProgress
import org.weldsuite.ui.IconButton
import org.weldsuite.ui.LoadErrorState
import org.weldsuite.ui.OutlinedTextField
import org.weldsuite.ui.Surface
import org.weldsuite.ui.TextButton
import org.weldsuite.ui.Tokens
import org.weldsuite.ui.clickable
import org.weldsuite.ui.tagged

/** The rows and columns of a spreadsheet its card shows; the opened sheet has them all. */
private const val CARD_ROWS = 4
private const val CARD_COLUMNS = 3

private val ROW_NUMBER = 40.dp
private val COLUMN = 104.dp

/** Stays on screen beside the others: it names the rows. */
private val FIRST_COLUMN = 132.dp

/** The work that is open over the chat, and the cells it opened at (the first step without them). */
data class OpenedWork(val work: WorkSpec, val at: CellPlace?)

private val WorkSpec.kindName: Int
    get() = when (kind) {
        "presentation" -> R.string.weldagent_work_kinds_presentation
        "board" -> R.string.weldagent_work_kinds_board
        else -> R.string.weldagent_work_kinds_sheet
    }

@Composable
private fun WorkIcon(kind: String, size: Int) {
    val (icon, colour) = when (kind) {
        "presentation" -> Icons.Outlined.Slideshow to Color(0xFFEA580C)
        "board" -> Icons.Outlined.Dashboard to Color(0xFF2563EB)
        else -> Icons.Outlined.GridOn to Color(0xFF16A34A)
    }
    Box(Modifier.size(size.dp).clip(RoundedCornerShape((size / 4).dp)).background(colour), contentAlignment = Alignment.Center) {
        Icon(icon, contentDescription = null, tint = Color.White, modifier = Modifier.size((size * 0.6f).dp))
    }
}

/**
 * What the agent made, in its reply: the finding, the item with its first
 * cells, and what the agent could do next. A tap opens it.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun WorkCard(work: WorkSpec, onOpen: () -> Unit, onSay: ((String) -> Unit)?) {
    val kind = stringResource(work.kindName)
    val name = work.title ?: kind
    val open = stringResource(R.string.weldagent_work_open_named, name)
    Card(Modifier.fillMaxWidth().tagged("work-card")) {
        Column {
            if (work.finding != null) {
                Column(Modifier.padding(start = Tokens.Spacing.m, end = Tokens.Spacing.m, top = Tokens.Spacing.m), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Text(work.finding, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
                    work.detail?.let { Text(it, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant) }
                }
            }
            Column(Modifier.fillMaxWidth().clickable(onClickLabel = open, onClick = onOpen).tagged("work-open")) {
                Row(Modifier.padding(Tokens.Spacing.m), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    WorkIcon(work.kind, 32)
                    Column(Modifier.weight(1f)) {
                        Text(name, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        val size = work.size?.let {
                            when (work.kind) {
                                "sheet" -> pluralStringResource(R.plurals.weldagent_work_rows, it, it)
                                "presentation" -> pluralStringResource(R.plurals.weldagent_work_slides, it, it)
                                else -> null
                            }
                        }
                        Text(
                            listOfNotNull(kind, size).joinToString(" · "),
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                    Icon(Icons.AutoMirrored.Outlined.KeyboardArrowRight, contentDescription = null, tint = MaterialTheme.colorScheme.onSurfaceVariant)
                }
                if (work.preview.isNotEmpty()) FirstCells(work.preview)
            }
            if (onSay != null && work.next.isNotEmpty()) {
                FlowRow(Modifier.padding(horizontal = Tokens.Spacing.s), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                    work.next.forEach { next ->
                        TextButton(onClick = { onSay(next.prompt) }, modifier = Modifier.tagged("work-next")) { Text(next.label) }
                    }
                }
            }
        }
    }
}

@Composable
private fun FirstCells(preview: List<List<VisualCell>>) {
    val rows = preview.take(CARD_ROWS)
    val columns = rows.maxOf { it.size }.coerceAtMost(CARD_COLUMNS)
    Column(Modifier.fillMaxWidth()) {
        rows.forEachIndexed { r, row ->
            HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
            Row(Modifier.fillMaxWidth().padding(horizontal = Tokens.Spacing.m, vertical = 7.dp), horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.s)) {
                repeat(columns) { c ->
                    val cell = row.getOrElse(c) { VisualCell.Empty }
                    Text(
                        Visuals.formatValue(cell, null, Locale.getDefault()),
                        style = MaterialTheme.typography.bodySmall,
                        fontWeight = if (r == 0) FontWeight.SemiBold else null,
                        color = if (r == 0) MaterialTheme.colorScheme.onSurfaceVariant else MaterialTheme.colorScheme.onSurface,
                        textAlign = if (cell is VisualCell.Number) TextAlign.End else TextAlign.Start,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.weight(if (c == 0) 2f else 1f),
                    )
                }
            }
        }
    }
}

/** One line for cells the agent changed; a tap shows them. */
@Composable
fun WorkChangeLine(change: WorkChange, onOpen: () -> Unit) {
    val text = stringResource(if (change.proposal) R.string.weldagent_work_added else R.string.weldagent_work_changed, change.place.range.name)
    TextButton(onClick = onOpen, modifier = Modifier.tagged("work-change")) {
        Text(listOfNotNull(text, change.title).joinToString(" · "), style = MaterialTheme.typography.bodySmall)
    }
}

/**
 * A spreadsheet the agent shows, over the chat: its cells, the places the
 * agent points at one by one, and a line to ask about what is on screen.
 * [onSay] is null while the agent can't be asked anything.
 */
@Composable
fun WorkDialog(opened: OpenedWork, serverOrigin: String, load: suspend (tab: String?, row: Int?) -> SheetCells, onSay: ((String) -> Unit)?, onClose: () -> Unit) {
    val work = opened.work
    val steps = remember(work) { work.points.filter { it.place != null } }
    // The step the opened cells belong to, or none when a link pointed elsewhere.
    var step by remember(opened) { mutableIntStateOf(if (opened.at == null) 0 else steps.indexOfFirst { it.place == opened.at }) }
    val place = steps.getOrNull(step)?.place ?: opened.at
    var cells by remember(opened) { mutableStateOf<SheetCells?>(null) }
    var error by remember(opened) { mutableStateOf<Throwable?>(null) }
    var attempt by remember { mutableIntStateOf(0) }
    val name = cells?.name ?: work.title ?: stringResource(work.kindName)
    val uri = LocalUriHandler.current
    val context = LocalContext.current

    LaunchedEffect(opened, place, attempt) {
        val shown = cells
        val there = shown != null && (place == null || (place.tab ?: shown.tabs.firstOrNull()) == shown.tab && place.range.firstRow in shown.firstRow until shown.firstRow + shown.rows.size)
        if (there) return@LaunchedEffect
        try {
            cells = load(place?.tab, place?.range?.firstRow)
            error = null
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (failure: Exception) {
            error = failure
        }
    }

    Dialog(onDismissRequest = onClose, properties = DialogProperties(usePlatformDefaultWidth = false)) {
        // A dialog is its own window: test tags become resource ids again here.
        Surface(Modifier.fillMaxSize().semantics { testTagsAsResourceId = true }.tagged("work-sheet"), color = MaterialTheme.colorScheme.background) {
            Column(Modifier.statusBarsPadding().navigationBarsPadding().imePadding()) {
                Row(Modifier.padding(horizontal = 4.dp, vertical = 2.dp), verticalAlignment = Alignment.CenterVertically) {
                    IconButton(onClick = onClose, modifier = Modifier.tagged("work-close")) {
                        Icon(Icons.AutoMirrored.Outlined.ArrowBack, contentDescription = stringResource(CoreR.string.core_common_close))
                    }
                    WorkIcon(work.kind, 22)
                    Text(
                        name,
                        style = MaterialTheme.typography.titleMedium,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.weight(1f).padding(start = Tokens.Spacing.s).semantics { heading() },
                    )
                    IconButton(onClick = { openOnWeb(uri::openUri, serverOrigin, work) }, modifier = Modifier.tagged("work-on-web")) {
                        Icon(Icons.AutoMirrored.Outlined.OpenInNew, contentDescription = stringResource(R.string.weldagent_work_on_web), tint = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                }
                HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
                Box(Modifier.weight(1f).fillMaxWidth()) {
                    val shown = cells
                    val failure = error
                    when {
                        failure is ApiException && failure.status in setOf(403, 404) -> Missing(name)
                        failure != null -> LoadErrorState(failure, { attempt += 1 }, Modifier.tagged("load-error"))
                        shown == null -> CenteredProgress()
                        shown.rows.isEmpty() -> Centred(stringResource(R.string.weldagent_work_empty))
                        else -> SheetGrid(shown, place)
                    }
                }
                if (step in steps.indices) {
                    StepStrip(steps[step].label, step, steps.size, onGo = { step = it })
                }
                if (onSay != null) {
                    AskLine(name) { question ->
                        onSay(if (place == null) question else context.getString(R.string.weldagent_work_ask_about, place.range.name, name, question))
                    }
                }
            }
        }
    }
}

/** Opens an item's own page on the web platform. */
fun openOnWeb(open: (String) -> Unit, serverOrigin: String, work: WorkSpec) {
    AgentLogic.recordPagePath(work.kind, work.id)?.let { open(serverOrigin.trimEnd('/') + it) }
}

@Composable
private fun Missing(name: String) {
    Column(Modifier.fillMaxSize().padding(Tokens.Spacing.xl).tagged("work-missing"), verticalArrangement = Arrangement.Center, horizontalAlignment = Alignment.CenterHorizontally) {
        Text(stringResource(R.string.weldagent_work_missing_title), style = MaterialTheme.typography.titleMedium)
        Text(
            stringResource(R.string.weldagent_work_missing, name),
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            textAlign = TextAlign.Center,
            modifier = Modifier.padding(top = 4.dp),
        )
    }
}

@Composable
private fun Centred(text: String) {
    Box(Modifier.fillMaxSize().padding(Tokens.Spacing.xl), contentAlignment = Alignment.Center) {
        Text(text, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

@Composable
private fun ColumnName(column: Int, width: Dp) {
    Text(
        Work.columnName(column),
        style = MaterialTheme.typography.labelSmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        textAlign = TextAlign.Center,
        modifier = Modifier.width(width).padding(vertical = 5.dp),
    )
}

@Composable
private fun CellText(cell: SheetCell, pointed: Boolean, width: Dp) {
    Text(
        cell.text,
        style = MaterialTheme.typography.bodySmall,
        textAlign = if (cell.number) TextAlign.End else TextAlign.Start,
        maxLines = 1,
        overflow = TextOverflow.Ellipsis,
        modifier = Modifier
            .width(width)
            .heightIn(min = 38.dp)
            .background(if (pointed) Tokens.Palette.agentSoft.current() else Color.Transparent)
            .border(if (pointed) 1.5.dp else 0.5.dp, if (pointed) Tokens.Palette.agent.current() else MaterialTheme.colorScheme.outlineVariant)
            .padding(horizontal = 8.dp, vertical = 10.dp)
            .then(if (pointed) Modifier.tagged("work-pointed") else Modifier),
    )
}

@Composable
private fun SheetGrid(cells: SheetCells, place: CellPlace?) {
    val rows = rememberLazyListState()
    val across = rememberScrollState()
    val density = LocalDensity.current
    LaunchedEffect(cells, place) {
        val range = place?.range ?: return@LaunchedEffect
        val row = range.firstRow - cells.firstRow
        // With some rows above it, so it is clear where it stands.
        if (row in cells.rows.indices) rows.animateScrollToItem((row - 3).coerceAtLeast(0))
        val before = COLUMN * (range.firstColumn - 2).coerceAtLeast(0)
        across.animateScrollTo(with(density) { before.roundToPx() })
    }
    Column(Modifier.fillMaxSize()) {
        Row(Modifier.background(MaterialTheme.colorScheme.surfaceVariant)) {
            Spacer(Modifier.width(ROW_NUMBER))
            ColumnName(0, FIRST_COLUMN)
            Row(Modifier.horizontalScroll(across)) {
                for (column in 1 until cells.columns) ColumnName(column, COLUMN)
            }
        }
        LazyColumn(state = rows, modifier = Modifier.weight(1f).tagged("work-grid")) {
            itemsIndexed(cells.rows) { r, row ->
                val number = cells.firstRow + r
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(
                        (number + 1).toString(),
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        textAlign = TextAlign.Center,
                        modifier = Modifier.width(ROW_NUMBER),
                    )
                    // Rows of a tab are equally long, so they scroll sideways together.
                    val pointed = { column: Int -> place?.range?.contains(number, column) == true }
                    row.firstOrNull()?.let { CellText(it, pointed(0), FIRST_COLUMN) }
                    Row(Modifier.horizontalScroll(across)) {
                        for (column in 1 until row.size) CellText(row[column], pointed(column), COLUMN)
                    }
                }
            }
            if (cells.more) {
                item("more") {
                    Text(
                        stringResource(R.string.weldagent_work_more),
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.padding(Tokens.Spacing.l),
                    )
                }
            }
        }
    }
}

/** What the agent says about the cells it points at, with the way to the next ones. */
@Composable
private fun StepStrip(label: String, step: Int, total: Int, onGo: (Int) -> Unit) {
    Row(
        Modifier.fillMaxWidth().background(Tokens.Palette.agentSoft.current()).padding(start = Tokens.Spacing.l, end = 4.dp, top = 6.dp, bottom = 6.dp).tagged("work-step"),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f)) {
            if (total > 1) {
                Text(
                    stringResource(R.string.weldagent_work_step, (step + 1).toString(), total.toString()),
                    style = MaterialTheme.typography.labelMedium,
                    color = Tokens.Palette.agentInk.current(),
                )
            }
            Text(label, style = MaterialTheme.typography.bodyMedium)
        }
        if (total > 1) {
            IconButton(onClick = { onGo(step - 1) }, enabled = step > 0, modifier = Modifier.tagged("work-previous")) {
                Icon(Icons.AutoMirrored.Outlined.KeyboardArrowLeft, contentDescription = stringResource(R.string.weldagent_work_previous))
            }
            IconButton(onClick = { onGo(step + 1) }, enabled = step < total - 1, modifier = Modifier.tagged("work-next-step")) {
                Icon(Icons.AutoMirrored.Outlined.KeyboardArrowRight, contentDescription = stringResource(R.string.weldagent_work_next))
            }
        }
    }
}

@Composable
private fun AskLine(name: String, onAsk: (String) -> Unit) {
    var question by remember { mutableStateOf("") }
    Row(Modifier.padding(horizontal = Tokens.Spacing.m, vertical = Tokens.Spacing.s), verticalAlignment = Alignment.CenterVertically) {
        OutlinedTextField(
            value = question,
            onValueChange = { question = it },
            placeholder = { Text(stringResource(R.string.weldagent_work_ask_placeholder, name), maxLines = 1, overflow = TextOverflow.Ellipsis) },
            maxLines = 4,
            modifier = Modifier.weight(1f).tagged("work-ask"),
        )
        IconButton(onClick = { onAsk(question.trim()) }, enabled = question.isNotBlank(), modifier = Modifier.tagged("work-ask-send")) {
            Icon(Icons.Outlined.ArrowUpward, contentDescription = stringResource(R.string.weldagent_common_send))
        }
    }
}
