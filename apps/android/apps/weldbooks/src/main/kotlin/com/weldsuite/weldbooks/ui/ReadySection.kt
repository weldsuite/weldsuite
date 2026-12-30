package com.weldsuite.weldbooks.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material.icons.outlined.AutoAwesome
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.weldsuite.weldbooks.R
import com.weldsuite.weldbooks.logic.Ahead
import com.weldsuite.weldbooks.logic.LookAhead
import com.weldsuite.weldbooks.logic.Ready
import com.weldsuite.weldbooks.logic.ReadyItem
import org.weldsuite.ui.Tokens
import org.weldsuite.ui.clickable
import org.weldsuite.ui.tagged

/**
 * The top of Home: how the money looks for the coming weeks, then what the
 * assistant has ready for the person's yes, the questions first.
 */
@Composable
internal fun ReadySection(ready: Ready, open: (String) -> Unit) {
    if (ready.ahead == null && ready.items.isEmpty() && !ready.known) return
    val books = LocalBooks.current
    Column(Modifier.fillMaxWidth().padding(horizontal = Tokens.Spacing.l).padding(top = Tokens.Spacing.m, bottom = Tokens.Spacing.s).tagged("ready")) {
        ready.ahead?.let { ahead ->
            Text(
                headline(ahead),
                style = MaterialTheme.typography.headlineSmall,
                fontWeight = FontWeight.Medium,
                modifier = Modifier.semantics { heading() }.tagged("ready-ahead"),
            )
            Text(
                stringResource(R.string.weldbooks_ready_in_bank, books.money(ahead.balance, ahead.currency)),
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.padding(top = 4.dp),
            )
            AheadLine(ahead)
        }
        if (ready.items.isNotEmpty()) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Tokens.Spacing.s)) {
                Icon(Icons.Outlined.AutoAwesome, contentDescription = null, tint = Tokens.Palette.agentInk.current(), modifier = Modifier.size(18.dp))
                Text(stringResource(R.string.weldbooks_ready_title), style = MaterialTheme.typography.labelLarge, modifier = Modifier.semantics { heading() })
            }
            ready.items.forEachIndexed { index, item ->
                if (index > 0) Hairline()
                ReadyRow(item) { open(route(item.kind)) }
            }
        } else if (ready.known) {
            Text(stringResource(R.string.weldbooks_ready_all_done), style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}

/** The balance of the coming weeks as a line, with a dashed line at nothing when it goes there. The headline says it in words. */
@Composable
private fun AheadLine(ahead: Ahead) {
    val books = LocalBooks.current
    val ink = Tokens.Palette.agentInk.current()
    val zero = MaterialTheme.colorScheme.outline
    val values = remember(ahead) { ahead.line.map { it.toFloat() } }
    Column(Modifier.fillMaxWidth().padding(top = Tokens.Spacing.m, bottom = Tokens.Spacing.l).clearAndSetSemantics {}) {
        Canvas(Modifier.fillMaxWidth().height(96.dp)) {
            val low = minOf(0f, values.min())
            val span = (maxOf(0f, values.max()) - low).takeIf { it > 0f } ?: 1f
            val stroke = 2.dp.toPx()
            fun y(value: Float) = stroke + (size.height - 2 * stroke) * (1 - (value - low) / span)
            val step = size.width / (values.size - 1).coerceAtLeast(1)
            val line = Path()
            values.forEachIndexed { index, value ->
                if (index == 0) line.moveTo(0f, y(value)) else line.lineTo(index * step, y(value))
            }
            val area = Path().apply {
                addPath(line)
                lineTo(size.width, y(0f))
                lineTo(0f, y(0f))
                close()
            }
            drawPath(area, ink.copy(alpha = 0.12f))
            if (low < 0f) {
                drawLine(zero, Offset(0f, y(0f)), Offset(size.width, y(0f)), 1.dp.toPx(), pathEffect = PathEffect.dashPathEffect(floatArrayOf(4.dp.toPx(), 4.dp.toPx())))
            }
            drawPath(line, ink, style = Stroke(stroke, cap = StrokeCap.Round, join = StrokeJoin.Round))
        }
        Row(Modifier.fillMaxWidth().padding(top = 4.dp), horizontalArrangement = Arrangement.SpaceBetween) {
            listOf(ahead.today, ahead.today.plusDays(LookAhead.DAYS.toLong())).forEach {
                Text(books.shortDate(it.toString()), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
    }
}

private fun route(kind: String): String = when (kind) {
    "questions" -> "questions"
    "vat" -> "vat"
    "invoicesOverdue" -> "invoices"
    else -> "expenses"
}

@Composable
private fun headline(ahead: Ahead): String {
    val books = LocalBooks.current
    val day = formatDay(ahead.date, books.locale)
    return when (ahead.verdict) {
        "short" -> stringResource(R.string.weldbooks_ready_short, day, books.money(ahead.least.abs(), ahead.currency))
        "tight" -> stringResource(R.string.weldbooks_ready_tight, day)
        else -> stringResource(R.string.weldbooks_ready_enough)
    }
}

@Composable
private fun ReadyRow(item: ReadyItem, onClick: () -> Unit) {
    val books = LocalBooks.current
    val title = pluralStringResource(
        when (item.kind) {
            "questions" -> R.plurals.weldbooks_ready_questions
            "vat" -> R.plurals.weldbooks_ready_vat
            "billsDue" -> R.plurals.weldbooks_ready_bills_due
            "billsToApprove" -> R.plurals.weldbooks_ready_bills_to_approve
            else -> R.plurals.weldbooks_ready_invoices_overdue
        },
        item.count,
        item.count,
    )
    val amount = item.amount?.let { books.money(it, item.currency) }
    val detail = when {
        item.kind == "questions" -> stringResource(R.string.weldbooks_ready_questions_hint)
        amount != null && item.count > 1 -> stringResource(R.string.weldbooks_ready_together, amount)
        else -> amount
    }
    Row(
        Modifier.fillMaxWidth().clickable(onClick = onClick).heightIn(min = 64.dp).padding(vertical = Tokens.Spacing.m).tagged("ready-${item.kind}"),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f)) {
            Text(title, style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.Medium)
            if (detail != null) Text(detail, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        Icon(Icons.AutoMirrored.Filled.KeyboardArrowRight, contentDescription = null, tint = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.size(20.dp))
    }
}
