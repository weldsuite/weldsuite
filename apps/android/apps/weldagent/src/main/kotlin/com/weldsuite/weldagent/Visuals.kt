package com.weldsuite.weldagent

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.doubleOrNull
import org.weldsuite.core.WeldJson
import java.math.BigDecimal
import java.text.DecimalFormat
import java.text.DecimalFormatSymbols
import java.text.NumberFormat
import java.util.Currency
import java.util.Locale
import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.floor
import kotlin.math.log10
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow

// The charts, figures, tables and record cards an agent's reply can show
// (ADR AGENT-017), read and checked as the platform does
// (`packages/clients/app-api-client/src/schemas/chat-visuals.ts`): a reply
// carries each one inline as `\u001evisual:{json}\u001e`.

/** How numbers are written: `number`, `currency`, `percent` (the value is the percentage) or `compact`. */
data class VisualFormat(val style: String, val currency: String? = null, val decimals: Int? = null)

/** One cell of a table, or a value of a figure. */
sealed interface VisualCell {
    data class Text(val text: String) : VisualCell
    data class Number(val value: Double) : VisualCell
    data class Bool(val value: Boolean) : VisualCell
    data object Empty : VisualCell
}

data class ChartSeries(val name: String, val values: List<Double?>)

data class StatItem(
    val label: String,
    val value: VisualCell,
    val format: VisualFormat?,
    val change: Double?,
    val changeLabel: String?,
    val positiveIsGood: Boolean?,
)

data class TableColumn(val label: String, val format: VisualFormat?, val align: String?)

data class RecordField(val label: String, val value: String)

data class RecordItem(
    val entityType: String,
    val id: String,
    val label: String,
    val subtitle: String?,
    val status: String?,
    val fields: List<RecordField>,
)

sealed interface ChatVisual {
    val title: String?

    data class Chart(
        val kind: String,
        override val title: String,
        val description: String?,
        val caption: String?,
        val labels: List<String>,
        val series: List<ChartSeries>,
        val stacked: Boolean,
        val horizontal: Boolean,
        val format: VisualFormat?,
    ) : ChatVisual

    data class Stats(override val title: String?, val items: List<StatItem>) : ChatVisual

    data class Table(override val title: String?, val columns: List<TableColumn>, val rows: List<List<VisualCell>>) : ChatVisual

    data class Records(override val title: String?, val items: List<RecordItem>) : ChatVisual
}

/** A piece of a reply, in reply order. */
sealed interface ReplyPart {
    data class Text(val text: String) : ReplyPart
    data class Visual(val visual: ChatVisual) : ReplyPart
    /** A spreadsheet, presentation or whiteboard the agent shows. */
    data class Work(val work: WorkSpec) : ReplyPart
    /** Cells the agent changed. */
    data class Change(val change: WorkChange) : ReplyPart
    /** A visual still streaming in. */
    data object PendingVisual : ReplyPart
}

data class ReplyParts(val parts: List<ReplyPart>, val questions: List<AgentQuestion>)

/** The headers of a visual's CSV, in the person's language. */
data class CsvHeaders(
    val label: String = "Label",
    val value: String = "Value",
    val change: String = "Change (%)",
    val type: String = "Type",
    val status: String = "Status",
    val details: String = "Details",
    val id: String = "Id",
)

object Visuals {
    private const val MARKER = '\u001e'
    private const val VISUAL_PREFIX = "visual:"
    private const val ASK_PREFIX = "ask:"
    private val KINDS = setOf("bar", "line", "area", "pie", "donut")
    private val STYLES = setOf("number", "currency", "percent", "compact")
    private val CURRENCY = Regex("^[A-Z]{3}$")
    private val FORMULA_START = Regex("^[=+\\-@\\t\\r]")
    private val NEEDS_QUOTES = Regex("[\",\\n\\r;]")
    private val BLANK_LINES = Regex("\\n{3,}")

    // ---------------------------------------------------------------- markers

    /**
     * A reply split into its text and the visuals and questions it carries.
     * A malformed marker is dropped; one that hasn't finished streaming is a
     * [ReplyPart.PendingVisual] when it is (or may become) a visual.
     */
    fun splitReplyParts(raw: String): ReplyParts {
        val parts = mutableListOf<ReplyPart>()
        val questions = mutableListOf<AgentQuestion>()
        fun pushText(text: String) {
            val clean = text.replace(BLANK_LINES, "\n\n").trim()
            if (clean.isNotEmpty()) parts += ReplyPart.Text(clean)
        }
        var rest = raw
        var start = rest.indexOf(MARKER)
        while (start >= 0) {
            pushText(rest.substring(0, start))
            val end = rest.indexOf(MARKER, start + 1)
            if (end < 0) {
                val body = rest.substring(start + 1)
                if (body.isNotEmpty() && (body.startsWith(VISUAL_PREFIX) || VISUAL_PREFIX.startsWith(body))) parts += ReplyPart.PendingVisual
                return ReplyParts(parts, questions)
            }
            val body = rest.substring(start + 1, end)
            when {
                body.startsWith(VISUAL_PREFIX) -> visualPart(json(body.removePrefix(VISUAL_PREFIX)))?.let { parts += it }
                body.startsWith(ASK_PREFIX) -> AgentLogic.parseQuestion(json(body.removePrefix(ASK_PREFIX)))?.let { questions += it }
            }
            rest = rest.substring(end + 1)
            start = rest.indexOf(MARKER)
        }
        pushText(rest)
        return ReplyParts(parts, questions)
    }

    private fun visualPart(spec: JsonElement?): ReplyPart? =
        parse(spec)?.let { ReplyPart.Visual(it) }
            ?: Work.parse(spec)?.let { ReplyPart.Work(it) }
            ?: Work.parseChange(spec)?.let { ReplyPart.Change(it) }

    private fun json(text: String): JsonElement? = runCatching { WeldJson.parseToJsonElement(text) }.getOrNull()

    // ---------------------------------------------------------------- specs

    /** A visual spec checked as the platform's schema does, or null when it doesn't fit. */
    fun parse(value: JsonElement?): ChatVisual? {
        val spec = value as? JsonObject ?: return null
        return runCatching {
            when (spec.text("type")) {
                "chart" -> chart(spec)
                "stats" -> stats(spec)
                "table" -> table(spec)
                "records" -> records(spec)
                else -> null
            }
        }.getOrNull()
    }

    private class Invalid : Exception()

    private fun fail(): Nothing = throw Invalid()

    private fun chart(spec: JsonObject): ChatVisual.Chart {
        val kind = spec.text("kind")?.takeIf { it in KINDS } ?: fail()
        val labels = spec.array("labels")?.map { (it.textValue() ?: fail()).also { label -> if (label.length > 80) fail() } } ?: fail()
        if (labels.size !in 1..200) fail()
        val series = spec.array("series")?.map { raw ->
            val item = raw as? JsonObject ?: fail()
            val name = item.trimmed("name", 1, 60) ?: fail()
            val values = item.array("values")?.map { cell ->
                when {
                    cell is JsonNull -> null
                    cell is JsonPrimitive && !cell.isString -> cell.doubleOrNull ?: fail()
                    else -> fail()
                }
            } ?: fail()
            if (values.size != labels.size) fail()
            ChartSeries(name, values)
        } ?: fail()
        if (series.size !in 1..8) fail()
        return ChatVisual.Chart(
            kind = kind,
            title = spec.trimmed("title", 1, 120) ?: fail(),
            description = spec.optionalTrimmed("description", 300),
            caption = spec.optionalTrimmed("caption", 200),
            labels = labels,
            series = series,
            stacked = spec.flag("stacked"),
            horizontal = spec.flag("horizontal"),
            format = spec.format("format"),
        )
    }

    private fun stats(spec: JsonObject): ChatVisual.Stats {
        val items = spec.array("items")?.map { raw ->
            val item = raw as? JsonObject ?: fail()
            val value = when (val v = item["value"]) {
                is JsonPrimitive -> when {
                    v.isString -> if (v.content.length <= 40) VisualCell.Text(v.content) else fail()
                    v is JsonNull -> fail()
                    else -> VisualCell.Number(v.doubleOrNull ?: fail())
                }
                else -> fail()
            }
            StatItem(
                label = item.trimmed("label", 1, 60) ?: fail(),
                value = value,
                format = item.format("format"),
                change = item.number("change"),
                changeLabel = item.optionalTrimmed("changeLabel", 60),
                positiveIsGood = item.optionalFlag("positiveIsGood"),
            )
        } ?: fail()
        if (items.size !in 1..8) fail()
        return ChatVisual.Stats(spec.optionalTitle(), items)
    }

    private fun table(spec: JsonObject): ChatVisual.Table {
        val columns = spec.array("columns")?.map { raw ->
            val item = raw as? JsonObject ?: fail()
            val align = item.text("align")
            if (align != null && align !in setOf("left", "right", "center")) fail()
            if (item["align"] != null && align == null) fail()
            TableColumn(item.trimmed("label", 1, 60) ?: fail(), item.format("format"), align)
        } ?: fail()
        if (columns.size !in 1..12) fail()
        val rows = spec.array("rows")?.map { raw ->
            val row = (raw as? JsonArray ?: fail()).map { cell(it) }
            if (row.size != columns.size) fail()
            row
        } ?: fail()
        if (rows.size !in 1..100) fail()
        return ChatVisual.Table(spec.optionalTitle(), columns, rows)
    }

    private fun cell(value: JsonElement): VisualCell = when {
        value is JsonNull -> VisualCell.Empty
        value is JsonPrimitive && value.isString -> if (value.content.length <= 300) VisualCell.Text(value.content) else fail()
        value is JsonPrimitive -> value.booleanOrNull?.let { VisualCell.Bool(it) } ?: VisualCell.Number(value.doubleOrNull ?: fail())
        else -> fail()
    }

    private fun records(spec: JsonObject): ChatVisual.Records {
        val items = spec.array("items")?.map { raw ->
            val item = raw as? JsonObject ?: fail()
            val fields = item.array("fields")?.map { f ->
                val field = f as? JsonObject ?: fail()
                RecordField(field.trimmed("label", 1, 40) ?: fail(), field.trimmed("value", 0, 80) ?: fail())
            } ?: if (item["fields"] == null) emptyList() else fail()
            if (fields.size > 4) fail()
            RecordItem(
                // Any record type the server sends: one this app has no page for just isn't a link.
                entityType = item.trimmed("entityType", 1, 40) ?: fail(),
                id = item.trimmed("id", 1, 64) ?: fail(),
                label = item.trimmed("label", 1, 160) ?: fail(),
                subtitle = item.optionalTrimmed("subtitle", 160),
                status = item.optionalTrimmed("status", 40),
                fields = fields,
            )
        } ?: fail()
        if (items.size !in 1..20) fail()
        return ChatVisual.Records(spec.optionalTitle(), items)
    }

    private fun JsonElement.textValue(): String? = (this as? JsonPrimitive)?.takeIf { it.isString }?.content

    private fun JsonObject.text(key: String): String? = this[key]?.textValue()

    private fun JsonObject.array(key: String): JsonArray? = this[key] as? JsonArray

    /** A required string, trimmed, of [min] to [max] characters; null when absent or not a string. */
    private fun JsonObject.trimmed(key: String, min: Int, max: Int): String? {
        val value = this[key] ?: return null
        val text = value.textValue()?.trim() ?: fail()
        if (text.length !in min..max) fail()
        return text
    }

    /** An optional string, trimmed, at most [max] characters. */
    private fun JsonObject.optionalTrimmed(key: String, max: Int): String? {
        val value = this[key] ?: return null
        val text = value.textValue()?.trim() ?: fail()
        if (text.length > max) fail()
        return text.takeIf { it.isNotEmpty() }
    }

    private fun JsonObject.optionalTitle(): String? = if (this["title"] == null) null else trimmed("title", 1, 120)

    private fun JsonObject.flag(key: String): Boolean = optionalFlag(key) ?: false

    private fun JsonObject.optionalFlag(key: String): Boolean? {
        val value = this[key] ?: return null
        return (value as? JsonPrimitive)?.takeIf { !it.isString }?.booleanOrNull ?: fail()
    }

    private fun JsonObject.number(key: String): Double? {
        val value = this[key] ?: return null
        return (value as? JsonPrimitive)?.takeIf { !it.isString }?.doubleOrNull ?: fail()
    }

    private fun JsonObject.format(key: String): VisualFormat? {
        val value = this[key] ?: return null
        val spec = value as? JsonObject ?: fail()
        val style = spec.text("style")?.takeIf { it in STYLES } ?: fail()
        val currency = spec["currency"]?.let { it.textValue()?.takeIf { code -> CURRENCY.matches(code) } ?: fail() }
        val decimals = spec["decimals"]?.let {
            val d = (it as? JsonPrimitive)?.takeIf { p -> !p.isString }?.doubleOrNull ?: fail()
            if (d != floor(d) || d < 0 || d > 4) fail()
            d.toInt()
        }
        return VisualFormat(style, currency, decimals)
    }

    // ---------------------------------------------------------------- titles

    /** A visual's title, or its labels when it has none. */
    fun title(visual: ChatVisual): String = visual.title ?: when (visual) {
        is ChatVisual.Stats -> visual.items.joinToString(", ") { it.label }
        is ChatVisual.Table -> visual.columns.joinToString(", ") { it.label }
        is ChatVisual.Records -> visual.items.joinToString(", ") { it.label }
        is ChatVisual.Chart -> ""
    }

    // ---------------------------------------------------------------- numbers

    /** A number the way its spec asks, in [locale]; [compact] shortens it for axis ticks. */
    fun formatNumber(value: Double, format: VisualFormat?, locale: Locale, compact: Boolean = false): String {
        val decimals = format?.decimals
        val text = when (format?.style) {
            "currency" -> {
                val currency = format.currency?.let { runCatching { Currency.getInstance(it) }.getOrNull() }
                when {
                    currency == null -> plain(value, locale, decimals ?: 0, decimals ?: 2)
                    compact -> currency.getSymbol(locale) + compactNumber(value, locale)
                    else -> NumberFormat.getCurrencyInstance(locale).apply {
                        this.currency = currency
                        if (decimals != null) {
                            minimumFractionDigits = decimals
                            maximumFractionDigits = decimals
                        }
                    }.format(value)
                }
            }
            "percent" -> plain(value, locale, decimals ?: 0, decimals ?: 1)
            "compact" -> compactNumber(value, locale)
            else -> if (compact) compactNumber(value, locale) else plain(value, locale, decimals ?: 0, decimals ?: 2)
        }
        return if (format?.style == "percent") "$text%" else text
    }

    private fun plain(value: Double, locale: Locale, minDigits: Int, maxDigits: Int): String =
        NumberFormat.getNumberInstance(locale).apply {
            minimumFractionDigits = minDigits
            maximumFractionDigits = maxDigits
        }.format(value)

    /** 1234 → "1.2K", 3500000 → "3.5M", in the locale's digits. */
    fun compactNumber(value: Double, locale: Locale): String {
        val size = abs(value)
        val (divisor, suffix) = when {
            size >= 1e12 -> 1e12 to "T"
            size >= 1e9 -> 1e9 to "B"
            size >= 1e6 -> 1e6 to "M"
            size >= 1e3 -> 1e3 to "K"
            else -> 1.0 to ""
        }
        return plain(value / divisor, locale, 0, 1) + suffix
    }

    /** A figure or cell: numbers through [formatNumber], text as is, empty as "". */
    fun formatValue(value: VisualCell, format: VisualFormat?, locale: Locale): String = when (value) {
        is VisualCell.Number -> formatNumber(value.value, format, locale)
        is VisualCell.Bool -> if (value.value) "✓" else "–"
        is VisualCell.Text -> value.text
        VisualCell.Empty -> ""
    }

    /** A change as a signed percentage: "+12.5%", "-3%", "0%". */
    fun formatChange(change: Double, locale: Locale): String {
        val format = DecimalFormat("0.#", DecimalFormatSymbols.getInstance(locale))
        val text = format.format(abs(change))
        val sign = when {
            text == format.format(0.0) -> ""
            change > 0 -> "+"
            else -> "-"
        }
        return "$sign$text%"
    }

    /** Whether a figure's change is bad news (a fall, or a rise where rising is bad). */
    fun isWorse(item: StatItem): Boolean {
        val change = item.change ?: return false
        return if (item.positiveIsGood == false) change > 0 else change < 0
    }

    /** Whether every cell of a table column is a number (or empty), so it is right-aligned. */
    fun isNumericColumn(table: ChatVisual.Table, column: Int): Boolean =
        table.rows.all { row -> row.getOrNull(column).let { it == null || it == VisualCell.Empty || it is VisualCell.Number } }

    /** A table row named by its first three filled cells, for the follow-up a tap writes. */
    fun rowLabel(row: List<VisualCell>): String = row
        .filter { it != VisualCell.Empty && it != VisualCell.Text("") }
        .take(3)
        .joinToString(" · ") { cellText(it) }

    // ---------------------------------------------------------------- CSV

    /** The rows of a visual's data, header first (raw values, not formatted). */
    fun rows(visual: ChatVisual, headers: CsvHeaders = CsvHeaders()): List<List<VisualCell>> {
        fun t(text: String) = VisualCell.Text(text)
        fun n(value: Double?) = value?.let { VisualCell.Number(it) } ?: VisualCell.Empty
        return when (visual) {
            is ChatVisual.Chart -> listOf(listOf(t(headers.label)) + visual.series.map { t(it.name) }) +
                visual.labels.mapIndexed { i, label -> listOf(t(label)) + visual.series.map { n(it.values.getOrNull(i)) } }
            is ChatVisual.Stats -> listOf(listOf(t(headers.label), t(headers.value), t(headers.change))) +
                visual.items.map { listOf(t(it.label), it.value, n(it.change)) }
            is ChatVisual.Table -> listOf(visual.columns.map { t(it.label) }) + visual.rows
            is ChatVisual.Records -> listOf(listOf(t(headers.label), t(headers.type), t(headers.status), t(headers.details), t(headers.id))) +
                visual.items.map { item ->
                    val details = (listOf(item.subtitle) + item.fields.map { "${it.label}: ${it.value}" }).filter { !it.isNullOrEmpty() }.joinToString(" · ")
                    listOf(t(item.label), t(item.entityType), item.status?.let(::t) ?: VisualCell.Empty, t(details), t(item.id))
                }
        }
    }

    /** A visual's data as CSV (RFC 4180 quoting, CRLF line ends), safe to open in a spreadsheet. */
    fun csv(visual: ChatVisual, headers: CsvHeaders = CsvHeaders()): String =
        rows(visual, headers).joinToString("\r\n") { row -> row.joinToString(",") { csvCell(it) } }

    /**
     * One CSV cell. Cell text comes from the model, which copies workspace
     * data outsiders can write: text a spreadsheet would run as a formula
     * gets a leading `'`. Numbers stay numbers.
     */
    fun csvCell(value: VisualCell): String {
        val raw = cellText(value)
        val text = if (value is VisualCell.Text && FORMULA_START.containsMatchIn(raw)) "'$raw" else raw
        return if (NEEDS_QUOTES.containsMatchIn(text)) "\"${text.replace("\"", "\"\"")}\"" else text
    }

    /** A cell as JavaScript's `String()` writes it: 12, 12.5, true. */
    fun cellText(value: VisualCell): String = when (value) {
        is VisualCell.Text -> value.text
        is VisualCell.Number -> jsNumber(value.value)
        is VisualCell.Bool -> value.value.toString()
        VisualCell.Empty -> ""
    }

    private fun jsNumber(value: Double): String = when {
        value.isNaN() -> "NaN"
        value.isInfinite() -> if (value > 0) "Infinity" else "-Infinity"
        value == floor(value) && abs(value) < 1e15 -> value.toLong().toString()
        else -> BigDecimal(value.toString()).stripTrailingZeros().toPlainString()
    }

    // ---------------------------------------------------------------- charts

    /** A round step (1, 2, 5 × 10ⁿ) that splits [span] into about [count] parts. */
    fun niceStep(span: Double, count: Int): Double {
        if (span <= 0 || !span.isFinite() || count < 1) return 1.0
        val raw = span / count
        val magnitude = 10.0.pow(floor(log10(raw)))
        val residual = raw / magnitude
        val nice = when {
            residual < 1.5 -> 1.0
            residual < 3 -> 2.0
            residual < 7 -> 5.0
            else -> 10.0
        }
        return nice * magnitude
    }

    /** Axis ticks from at or below [low] to at or above [high], 0 included when in range. */
    fun niceTicks(low: Double, high: Double, count: Int = 4): List<Double> {
        if (low == high) {
            if (low == 0.0) return listOf(0.0, 1.0)
            return if (low > 0) listOf(0.0, low) else listOf(low, 0.0)
        }
        val step = niceStep(high - low, count)
        val start = floor(low / step) * step
        val end = ceil(high / step) * step
        val ticks = mutableListOf<Double>()
        var v = start
        while (v <= end + step / 2) {
            ticks += BigDecimal(v).round(java.math.MathContext(12)).toDouble()
            v += step
        }
        return ticks
    }

    /** The value range a chart needs: 0 included, stacked series added up per label. */
    fun valueRange(chart: ChatVisual.Chart): Pair<Double, Double> {
        var low = 0.0
        var high = 0.0
        chart.labels.indices.forEach { i ->
            if (chart.stacked) {
                var positive = 0.0
                var negative = 0.0
                chart.series.forEach { s ->
                    val v = s.values.getOrNull(i) ?: 0.0
                    if (v >= 0) positive += v else negative += v
                }
                high = max(high, positive)
                low = min(low, negative)
            } else {
                chart.series.forEach { s ->
                    val v = s.values.getOrNull(i) ?: return@forEach
                    high = max(high, v)
                    low = min(low, v)
                }
            }
        }
        return low to high
    }

    /** Every how many labels one is written under the x axis, so about one fits per 56 points. */
    fun labelEvery(count: Int, plotWidth: Float): Int =
        max(1, ceil(count / max(1.0, floor(plotWidth / 56.0))).toInt())

    /** An x-axis label cut to ten characters. */
    fun shortLabel(label: String): String = if (label.length > 10) label.take(9) + "…" else label

    /** One slice of a pie: [index] into the labels, or -1 for the "Other" slice. Angles in radians from twelve o'clock, clockwise. */
    data class Slice(val label: String, val value: Double, val index: Int, val startAngle: Double, val endAngle: Double)

    /** Pie slices from the first series: positive values, the largest seven kept and the rest as "Other". */
    fun pieSlices(chart: ChatVisual.Chart, otherLabel: String, maxSlices: Int = 8): List<Slice> {
        val values = chart.series.firstOrNull()?.values.orEmpty()
        data class Raw(val label: String, val value: Double, val index: Int)
        var slices = chart.labels.mapIndexed { index, label -> Raw(label, values.getOrNull(index) ?: 0.0, index) }.filter { it.value > 0 }
        if (slices.size > maxSlices) {
            val sorted = slices.sortedByDescending { it.value }
            val rest = sorted.drop(maxSlices - 1).sumOf { it.value }
            slices = sorted.take(maxSlices - 1).sortedBy { it.index } + Raw(otherLabel, rest, -1)
        }
        val total = slices.sumOf { it.value }.takeIf { it > 0 } ?: 1.0
        var angle = 0.0
        return slices.map {
            val start = angle
            angle += it.value / total * Math.PI * 2
            Slice(it.label, it.value, it.index, start, angle)
        }
    }

    /** The slice under an angle (radians from twelve o'clock, clockwise), or null. */
    fun sliceAt(slices: List<Slice>, angle: Double): Slice? = slices.firstOrNull { angle >= it.startAngle && angle < it.endAngle }
}
