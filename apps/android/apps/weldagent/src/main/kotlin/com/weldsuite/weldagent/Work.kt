package com.weldsuite.weldagent

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.intOrNull
import java.net.URLDecoder

// What an agent made and shows in its reply: a spreadsheet, a presentation or
// a whiteboard (ADR AGENT-021), with the places it points at, and the links
// in its text to cells of a spreadsheet. The same rules as `Work.swift` and
// as `chat-visuals.ts` on the platform.

/** Cells of a tab, counted from 0. */
data class CellRange(val firstRow: Int, val firstColumn: Int, val lastRow: Int, val lastColumn: Int) {
    fun contains(row: Int, column: Int): Boolean = row in firstRow..lastRow && column in firstColumn..lastColumn

    /** `E3`, or `B2:C9`. */
    val name: String
        get() {
            val first = Work.columnName(firstColumn) + (firstRow + 1)
            val last = Work.columnName(lastColumn) + (lastRow + 1)
            return if (first == last) first else "$first:$last"
        }
}

/** Cells on a tab; without one, the first tab. */
data class CellPlace(val tab: String?, val range: CellRange)

/** A place in the work the agent takes the person to. */
data class WorkPoint(val label: String, val place: CellPlace?)

/** Something the agent offers to do next: its button, and what the person says by pressing it. */
data class WorkNext(val label: String, val prompt: String)

data class WorkSpec(
    val kind: String,
    val id: String,
    val title: String?,
    val finding: String?,
    val detail: String?,
    val points: List<WorkPoint>,
    val next: List<WorkNext>,
    /** The first cells of a spreadsheet. */
    val preview: List<List<VisualCell>>,
    /** Rows of a spreadsheet, or slides. */
    val size: Int?,
)

/** Cells the agent changed; `proposal`: added on its own initiative. */
data class WorkChange(val id: String, val title: String?, val place: CellPlace, val proposal: Boolean)

/** How a piece of an answer is written: agents write Markdown. */
enum class PieceStyle { PLAIN, BOLD, ITALIC, CODE }

/** A piece of text, a link to [place] when it has one. */
data class TextPiece(val text: String, val place: CellPlace?, val style: PieceStyle = PieceStyle.PLAIN)

/** Part of a spreadsheet's tab, as it reads on screen. */
data class SheetCells(
    val name: String,
    val tab: String,
    val tabs: List<String>,
    val firstRow: Int,
    val rows: List<List<SheetCell>>,
    val more: Boolean,
) {
    val columns: Int get() = rows.maxOfOrNull { it.size } ?: 0
}

data class SheetCell(val text: String, val number: Boolean)

object Work {
    private val KINDS = setOf("sheet", "presentation", "board")
    private val RANGE = Regex("^([A-Z]{1,3})([1-9][0-9]{0,6})(?::([A-Z]{1,3})([1-9][0-9]{0,6}))?$")

    /** `**bold**`, `*italic*` (or with `_`) or `` `code` ``, within a line. A `*` or `_` between words or numbers is itself. */
    private val EMPHASIS = Regex(
        "\\*\\*(?=\\S)(.+?)(?<=\\S)\\*\\*|(?<![\\w*])\\*(?=[^\\s*])([^*\\n]+?)(?<=\\S)\\*(?![\\w*])|`([^`\\n]+)`" +
            "|(?<!\\w)__(?=[^\\s_])(.+?)(?<=\\S)__(?!\\w)|(?<!\\w)_(?=[^\\s_])([^\\n]+?)(?<=[^\\s_])_(?!\\w)",
    )

    /** A link to cells whose whole label is marked: the marks go around the link, or the link would fall apart. */
    private val MARKED_LABEL = Regex("\\[(\\*\\*|\\*|__|_|`)([^\\[\\]\\n*`]+)\\1](\\(#[^()\\n]{1,300}\\))")
    private val HEADING = Regex("^ {0,3}#{1,6}\\s+(.+?)\\s*#*$")
    private val BULLET = Regex("^(\\s*)[*-]\\s+(?=\\S)")

    private val LINK = Regex("\\[([^\\[\\]\\n]{1,500})]\\((#[^()\\n]{1,300})\\)")

    // ---------------------------------------------------------------- cells

    /** 0 → `A`, 26 → `AA`. */
    fun columnName(column: Int): String {
        var rest = column
        val name = StringBuilder()
        do {
            name.insert(0, 'A' + rest % 26)
            rest = rest / 26 - 1
        } while (rest >= 0)
        return name.toString()
    }

    private fun column(name: String): Int = name.fold(0) { sum, c -> sum * 26 + (c - 'A' + 1) } - 1

    /** `E3` or `B2:C9`, or null for anything else. */
    fun range(text: String): CellRange? {
        val (c1, r1, c2, r2) = RANGE.matchEntire(text)?.destructured ?: return null
        val first = r1.toInt() - 1 to column(c1)
        val last = if (c2.isEmpty()) first else r2.toInt() - 1 to column(c2)
        return CellRange(minOf(first.first, last.first), minOf(first.second, last.second), maxOf(first.first, last.first), maxOf(first.second, last.second))
    }

    /** The cells a link in an answer points at: `#E3`, or `#Renewals!B2:C9` on a named tab. */
    fun placeOf(href: String): CellPlace? {
        if (!href.startsWith("#")) return null
        // A plus is a plus here, not a space.
        val target = runCatching { URLDecoder.decode(href.drop(1).replace("+", "%2B"), "UTF-8") }.getOrNull() ?: return null
        val split = target.lastIndexOf('!')
        val range = range(target.substring(split + 1)) ?: return null
        return CellPlace(if (split > 0) target.substring(0, split) else null, range)
    }

    /**
     * An answer's text with its bold, italic and code words, headings and links to cells apart from the rest.
     * Other links stay as they are written.
     */
    fun pieces(text: String): List<TextPiece> {
        val marked = MARKED_LABEL.replace(text) {
            val (mark, label, target) = it.destructured
            // A link can't be inside code: there it loses the marks.
            val around = if (mark == "`") "" else mark
            "$around[$label]$target$around"
        }
        return styled(marked).flatMap { run ->
            if (run.style == PieceStyle.CODE) listOf(run) else linked(run.text).map { it.copy(style = run.style) }
        }
    }

    /** The text by how it is written, without the marks. A heading is a bold line, a list item starts with a dot. */
    private fun styled(text: String): List<TextPiece> {
        val runs = mutableListOf<TextPiece>()
        fun add(part: String, style: PieceStyle) {
            if (part.isEmpty()) return
            val last = runs.lastOrNull()
            if (last?.style == style) runs[runs.lastIndex] = last.copy(text = last.text + part) else runs += TextPiece(part, null, style)
        }
        text.split("\n").forEachIndexed { index, line ->
            if (index > 0) add("\n", PieceStyle.PLAIN)
            val heading = HEADING.find(line)
            if (heading != null) {
                add(heading.groupValues[1].replace("**", ""), PieceStyle.BOLD)
                return@forEachIndexed
            }
            val item = BULLET.replace(line) { "${it.groupValues[1]}• " }
            var from = 0
            for (match in EMPHASIS.findAll(item)) {
                add(item.substring(from, match.range.first), PieceStyle.PLAIN)
                val (starBold, starItalic, code, lineBold, lineItalic) = match.destructured
                val bold = starBold + lineBold
                val italic = starItalic + lineItalic
                when {
                    bold.isNotEmpty() -> add(bold, PieceStyle.BOLD)
                    italic.isNotEmpty() -> add(italic, PieceStyle.ITALIC)
                    else -> add(code, PieceStyle.CODE)
                }
                from = match.range.last + 1
            }
            add(item.substring(from), PieceStyle.PLAIN)
        }
        return runs
    }

    /** Text with its links to cells apart from the rest. */
    private fun linked(text: String): List<TextPiece> {
        val pieces = mutableListOf<TextPiece>()
        var from = 0
        for (link in LINK.findAll(text)) {
            val place = placeOf(link.groupValues[2]) ?: continue
            if (link.range.first > from) pieces += TextPiece(text.substring(from, link.range.first), null)
            pieces += TextPiece(link.groupValues[1], place)
            from = link.range.last + 1
        }
        if (from < text.length) pieces += TextPiece(text.substring(from), null)
        return pieces
    }

    // ---------------------------------------------------------------- specs

    /** A `work` spec, or null when it doesn't fit. A place that can't be read is left out. */
    fun parse(value: JsonElement?): WorkSpec? {
        val spec = (value as? JsonObject)?.takeIf { it.text("type") == "work" } ?: return null
        val kind = spec.text("kind")?.takeIf { it in KINDS } ?: return null
        val id = spec.text("id")?.takeIf { it.length in 1..64 } ?: return null
        return WorkSpec(
            kind = kind,
            id = id,
            title = spec.text("title"),
            finding = spec.text("finding"),
            detail = spec.text("detail"),
            points = spec.objects("points").mapNotNull { point ->
                point.text("label")?.let { WorkPoint(it, place(point)) }
            },
            next = spec.objects("next").mapNotNull { next ->
                val label = next.text("label") ?: return@mapNotNull null
                next.text("prompt")?.let { WorkNext(label, it) }
            },
            preview = (spec["preview"] as? JsonArray).orEmpty().map { row -> (row as? JsonArray).orEmpty().map(::cell) },
            size = (spec["size"] as? JsonPrimitive)?.intOrNull,
        )
    }

    /** A `work-change` spec, or null when it doesn't fit. */
    fun parseChange(value: JsonElement?): WorkChange? {
        val spec = (value as? JsonObject)?.takeIf { it.text("type") == "work-change" && it.text("kind") == "sheet" } ?: return null
        val id = spec.text("id") ?: return null
        val place = place(spec) ?: return null
        return WorkChange(id, spec.text("title"), place, (spec["proposal"] as? JsonPrimitive)?.booleanOrNull == true)
    }

    private fun place(spec: JsonObject): CellPlace? = spec.text("range")?.let(::range)?.let { CellPlace(spec.text("tab"), it) }

    private fun cell(value: JsonElement): VisualCell = when {
        value is JsonNull || value !is JsonPrimitive -> VisualCell.Empty
        value.isString -> VisualCell.Text(value.content)
        else -> value.booleanOrNull?.let { VisualCell.Bool(it) } ?: value.doubleOrNull?.let { VisualCell.Number(it) } ?: VisualCell.Empty
    }

    private fun JsonObject.text(key: String): String? = (this[key] as? JsonPrimitive)?.takeIf { it.isString }?.content?.trim()?.takeIf { it.isNotEmpty() }

    private fun JsonObject.objects(key: String): List<JsonObject> = (this[key] as? JsonArray).orEmpty().filterIsInstance<JsonObject>()

    // ---------------------------------------------------------------- replies

    /** A reply's parts with each piece of work once: where it was shown last, with its latest finding. */
    fun once(parts: List<ReplyPart>): List<ReplyPart> = parts.filterIndexed { i, part ->
        part !is ReplyPart.Work || parts.drop(i + 1).none { it is ReplyPart.Work && it.work.kind == part.work.kind && it.work.id == part.work.id }
    }

    /** Whether any of the replies shows work, which the person then saw. */
    fun shown(messages: List<ChatMessage>): Boolean =
        messages.any { !it.isUser && it.content.contains("\"work\"") && Visuals.splitReplyParts(it.content).parts.any { part -> part is ReplyPart.Work } }

    /** The spreadsheet the cell links of each message belong to: the one it shows, else the last one shown before it. */
    fun sheets(messages: List<ChatMessage>): Map<String, WorkSpec> {
        val sheets = mutableMapOf<String, WorkSpec>()
        var last: WorkSpec? = null
        for (message in messages) {
            if (message.isUser) continue
            if (message.content.contains("\"sheet\"")) {
                last = Visuals.splitReplyParts(message.content).parts.lastOrNull { it is ReplyPart.Work && it.work.kind == "sheet" }?.let { (it as ReplyPart.Work).work } ?: last
            }
            last?.let { sheets[message.id] = it }
        }
        return sheets
    }
}
