package com.weldsuite.weldagent.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.drawText
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.weldsuite.weldagent.ChatVisual
import com.weldsuite.weldagent.Visuals
import org.weldsuite.ui.Tokens
import java.util.Locale
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.atan2
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min

/**
 * The series colours, in order: the web platform's chart colours
 * (`--chart-1` … `--chart-5`); from the sixth on they repeat, mixed with the
 * background, as the platform's charts do.
 */
private val CHART_COLORS = listOf(Color(0xFF2C7FFF), Color(0xFF8EC5FF), Color(0xFFFE9A00), Color(0xFFAD46FF), Color(0xFFFF2056))

fun seriesColor(index: Int, background: Color): Color {
    val base = CHART_COLORS[index % CHART_COLORS.size]
    return if (index < CHART_COLORS.size) base else lerp(background, base, 0.55f)
}

/** What a tap on a chart picked: a label, and its value when the chart has one series. */
data class ChartPick(val label: String, val value: Double?)

private val AXIS_WIDTH = 44.dp
private val LABEL_HEIGHT = 20.dp
private val TOP = 8.dp

/** A chart of an agent's reply: bars, lines, areas, a pie or a donut, drawn on a canvas. */
@Composable
fun VisualChart(chart: ChatVisual.Chart, locale: Locale, otherLabel: String, height: Dp, onPick: ((ChartPick) -> Unit)?) {
    val background = MaterialTheme.colorScheme.surfaceContainerHigh
    val single = chart.series.size == 1
    val pick: (Int) -> Unit = { index ->
        if (onPick != null && index in chart.labels.indices) {
            onPick(ChartPick(chart.labels[index], if (single) chart.series[0].values.getOrNull(index) else null))
        }
    }
    Column(Modifier.fillMaxWidth().semantics { contentDescription = chart.title }) {
        if (chart.kind == "pie" || chart.kind == "donut") {
            val slices = Visuals.pieSlices(chart, otherLabel)
            Pie(slices, donut = chart.kind == "donut", height = height, background = background, onPick = { pick(it) })
            Legend(slices.mapIndexed { i, s -> LegendItem(s.label, seriesColor(i, background), Visuals.formatNumber(s.value, chart.format, locale)) })
        } else {
            Cartesian(chart, locale, height, background, pick)
            if (chart.series.size > 1) Legend(chart.series.mapIndexed { j, s -> LegendItem(s.name, seriesColor(j, background), null) })
        }
    }
}

@Composable
private fun Pie(slices: List<Visuals.Slice>, donut: Boolean, height: Dp, background: Color, onPick: (Int) -> Unit) {
    BoxWithConstraints(Modifier.fillMaxWidth()) {
        val size = min(height.value, maxWidth.value).dp
        Canvas(
            Modifier
                .fillMaxWidth()
                .height(size)
                .pointerInput(slices) {
                    detectTapGestures { offset ->
                        val center = Offset(this.size.width / 2f, this.size.height / 2f)
                        val dx = offset.x - center.x
                        val dy = offset.y - center.y
                        val radius = this.size.height / 2f
                        if (hypot(dx, dy) > radius) return@detectTapGestures
                        // From twelve o'clock, clockwise.
                        var angle = atan2(dx.toDouble(), -dy.toDouble())
                        if (angle < 0) angle += 2 * PI
                        Visuals.sliceAt(slices, angle)?.takeIf { it.index >= 0 }?.let { onPick(it.index) }
                    }
                },
        ) {
            val side = this.size.height
            val r = side / 2f - 4.dp.toPx()
            val center = Offset(this.size.width / 2f, side / 2f)
            val inner = if (donut) r * 0.55f else 0f
            slices.forEachIndexed { i, slice ->
                val start = Math.toDegrees(slice.startAngle).toFloat() - 90f
                val sweep = Math.toDegrees(slice.endAngle - slice.startAngle).toFloat()
                val color = seriesColor(i, background)
                if (donut) {
                    val mid = (r + inner) / 2f
                    drawArc(color, start, sweep, useCenter = false, topLeft = center - Offset(mid, mid), size = Size(mid * 2, mid * 2), style = Stroke(width = r - inner))
                } else {
                    drawArc(color, start, sweep, useCenter = true, topLeft = center - Offset(r, r), size = Size(r * 2, r * 2))
                }
            }
            // The gaps between slices, in the card's colour.
            if (slices.size > 1) {
                slices.forEach { slice ->
                    val a = slice.startAngle
                    val from = Offset(center.x + inner * kotlin.math.sin(a).toFloat(), center.y - inner * kotlin.math.cos(a).toFloat())
                    val to = Offset(center.x + r * kotlin.math.sin(a).toFloat(), center.y - r * kotlin.math.cos(a).toFloat())
                    drawLine(background, from, to, strokeWidth = 2.dp.toPx())
                }
            }
        }
    }
}

@Composable
private fun Cartesian(chart: ChatVisual.Chart, locale: Locale, height: Dp, background: Color, pick: (Int) -> Unit) {
    val measurer = rememberTextMeasurer()
    val grid = MaterialTheme.colorScheme.outlineVariant
    val muted = MaterialTheme.colorScheme.onSurfaceVariant
    val labelStyle = TextStyle(fontSize = 10.sp, color = muted)
    val (low, high) = Visuals.valueRange(chart)
    val ticks = Visuals.niceTicks(low, high, 4)
    val n = chart.labels.size
    Canvas(
        Modifier
            .fillMaxWidth()
            .height(height)
            .pointerInput(chart) {
                detectTapGestures { offset ->
                    val left = AXIS_WIDTH.toPx()
                    val right = max(left + 1, this.size.width - 4.dp.toPx())
                    val band = (right - left) / max(1, n)
                    if (offset.x >= left && offset.x <= right) pick(((offset.x - left) / band).toInt().coerceIn(0, n - 1))
                }
            },
    ) {
        val left = AXIS_WIDTH.toPx()
        val right = max(left + 1, size.width - 4.dp.toPx())
        val bottom = size.height - LABEL_HEIGHT.toPx()
        val top = TOP.toPx()
        val d0 = ticks.first()
        val d1 = ticks.lastOrNull() ?: high
        val span = (d1 - d0).takeIf { it != 0.0 } ?: 1.0
        fun y(value: Double): Float = (bottom + (value - d0) / span * (top - bottom)).toFloat()
        val band = (right - left) / max(1, n)
        fun center(i: Int) = left + band * i + band / 2

        ticks.forEach { tick ->
            drawLine(grid, Offset(left, y(tick)), Offset(right, y(tick)), strokeWidth = 1f)
            val text = measurer.measure(Visuals.formatNumber(tick, chart.format, locale, compact = true), labelStyle)
            drawText(text, topLeft = Offset(left - 6.dp.toPx() - text.size.width, y(tick) - text.size.height / 2f))
        }
        val every = Visuals.labelEvery(n, (right - left) / density)
        chart.labels.forEachIndexed { i, label ->
            if (i % every != 0) return@forEachIndexed
            val text = measurer.measure(Visuals.shortLabel(label), labelStyle, overflow = TextOverflow.Clip, maxLines = 1)
            drawText(text, topLeft = Offset(center(i) - text.size.width / 2f, size.height - text.size.height - 2.dp.toPx()))
        }

        if (chart.kind == "bar") {
            drawBars(chart, band, left, ::y, background)
        } else {
            drawLines(chart, ::center, ::y, background, n)
        }
    }
}

private fun DrawScope.drawBars(chart: ChatVisual.Chart, band: Float, left: Float, y: (Double) -> Float, background: Color) {
    val groups = if (chart.stacked) 1 else chart.series.size
    val barWidth = max(2.dp.toPx(), band * 0.7f / groups)
    chart.labels.indices.forEach { i ->
        var positive = 0.0
        var negative = 0.0
        chart.series.forEachIndexed { j, s ->
            val v = s.values.getOrNull(i) ?: return@forEachIndexed
            var from = 0.0
            if (chart.stacked) {
                from = if (v >= 0) positive else negative
                if (v >= 0) positive += v else negative += v
            }
            val y0 = y(from)
            val y1 = y(from + v)
            val x = if (chart.stacked) left + band * i + band / 2 - barWidth / 2 else left + band * i + band * 0.15f + barWidth * j
            drawRoundRect(
                seriesColor(j, background),
                topLeft = Offset(x, min(y0, y1)),
                size = Size(barWidth, max(1f, abs(y1 - y0))),
                cornerRadius = CornerRadius(2.dp.toPx()),
            )
        }
    }
}

private fun DrawScope.drawLines(chart: ChatVisual.Chart, center: (Int) -> Float, y: (Double) -> Float, background: Color, n: Int) {
    val stacked = chart.kind == "area" && chart.stacked
    val running = DoubleArray(n)
    chart.series.forEachIndexed { j, s ->
        val color = seriesColor(j, background)
        val baseline = running.copyOf()
        val points = s.values.mapIndexed { i, v ->
            if (v == null) null else Offset(center(i), y(if (stacked) running[i] + v else v))
        }
        if (stacked) s.values.forEachIndexed { i, v -> running[i] += v ?: 0.0 }
        if (chart.kind == "area") {
            runs(points).forEach { run ->
                val path = Path()
                val first = run.first()
                path.moveTo(first.second.x, if (stacked) y(baseline[first.first]) else y(0.0))
                run.forEach { (_, p) -> path.lineTo(p.x, p.y) }
                run.asReversed().forEach { (i, p) -> path.lineTo(p.x, if (stacked) y(baseline[i]) else y(0.0)) }
                path.close()
                drawPath(path, color.copy(alpha = 0.2f))
            }
        }
        runs(points).forEach { run ->
            val path = Path()
            run.forEachIndexed { k, (_, p) -> if (k == 0) path.moveTo(p.x, p.y) else path.lineTo(p.x, p.y) }
            drawPath(path, color, style = Stroke(width = 2.dp.toPx()))
        }
        if (n <= 12) points.forEach { p -> if (p != null) drawCircle(color, 3.dp.toPx(), p) }
    }
}

/** The unbroken stretches of a line (a null value breaks it), each point with its index. */
private fun runs(points: List<Offset?>): List<List<Pair<Int, Offset>>> {
    val out = mutableListOf<List<Pair<Int, Offset>>>()
    var run = mutableListOf<Pair<Int, Offset>>()
    points.forEachIndexed { i, p ->
        if (p == null) {
            if (run.isNotEmpty()) out += run
            run = mutableListOf()
        } else {
            run += i to p
        }
    }
    if (run.isNotEmpty()) out += run
    return out
}

private data class LegendItem(val label: String, val color: Color, val value: String?)

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun Legend(items: List<LegendItem>) {
    FlowRow(
        Modifier.fillMaxWidth().padding(top = Tokens.Spacing.s),
        horizontalArrangement = Arrangement.spacedBy(10.dp, Alignment.CenterHorizontally),
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        items.forEach { item ->
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.dp)) {
                androidx.compose.foundation.layout.Box(Modifier.size(8.dp).background(item.color, RoundedCornerShape(2.dp)))
                Text(item.label, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1)
                item.value?.let { Text(it, style = MaterialTheme.typography.labelSmall) }
            }
        }
    }
}
