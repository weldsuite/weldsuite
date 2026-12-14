package com.weldsuite.weldchat

/** A piece of message text and the formats it is in, its markers gone. */
data class FormattedRun(val text: String, val formats: Set<TextFormat>)

/**
 * Reads a message's inline formatting as the platform does
 * (`render-message-content.tsx`), the same rules as the iOS app's
 * `MessageMarkup`: `**` and `~` open before a non-space and close after one;
 * single `*`, `_` and `__` only at word edges, so `2*3*4` and `snake_case`
 * stay as typed. `__word__` underlines one word too, but a dunder name stuck
 * to code (`self.__dict__`, `__init__()`, `__init__.py`) stays as typed. Runs
 * nest, code spans are literal, and `<@…>` tokens and links are never split.
 * An unmatched marker stays as text.
 *
 * It works on code points, so an emoji next to a marker counts as the symbol
 * it is (iOS reads whole characters).
 */
object MessageMarkup {
    /** Above this (in characters) a message is shown without formatting, as the platform's. */
    const val LIMIT = 20_000

    fun runs(text: String): List<FormattedRun> {
        if (text.codePointCount(0, text.length) > LIMIT || text.none { it in MARKERS }) {
            return if (text.isEmpty()) emptyList() else listOf(FormattedRun(text, emptySet()))
        }
        val nodes = tokenize(text)
        match(nodes)
        val out = mutableListOf<FormattedRun>()
        flatten(nodes, emptySet(), out)
        return out
    }

    /** The text without its markers, for one-line previews. */
    fun strip(text: String): String = runs(text).joinToString("") { it.text }

    private const val MARKERS = "*_~`"
    private const val STAR = '*'.code
    private const val UNDERSCORE = '_'.code
    private const val TILDE = '~'.code
    private const val TICK = '`'.code
    private const val DOT = '.'.code
    private const val NEWLINE = '\n'.code

    private val dunderName = Regex("[A-Za-z][A-Za-z0-9_]*")

    private class Delimiter(
        val char: Int,
        var count: Int,
        val canOpen: Boolean,
        val canClose: Boolean,
        /** Stuck to code: after a `.` (`self.__`), or before `(` or `.ext` (`__()`, `__.py`). */
        val codeBefore: Boolean,
        val codeAfter: Boolean,
    )

    private sealed interface Node {
        data class Text(val value: String) : Node
        data class Code(val value: String) : Node
        class Delim(val delimiter: Delimiter) : Node
        data class Group(val format: TextFormat, val children: List<Node>) : Node
    }

    private fun tokenize(text: String): MutableList<Node> {
        val chars = text.codePoints().toArray()
        // The code point each UTF-16 index falls in, so the token and link ranges can be read as code points.
        val pointAt = IntArray(text.length + 1)
        var index = 0
        for (point in chars.indices) {
            repeat(Character.charCount(chars[point])) { pointAt[index++] = point }
        }
        pointAt[text.length] = chars.size
        // `<@…>` tokens and links, as code point offsets: never split.
        val atoms = HashMap<Int, Int>()
        for (token in MentionText.tokens(text)) atoms[pointAt[token.range.first]] = pointAt[token.range.last + 1]
        for (link in LinkText.find(text)) atoms.putIfAbsent(pointAt[link.range.first], pointAt[link.range.last + 1])

        val nodes = mutableListOf<Node>()
        val plain = StringBuilder()
        fun flush() {
            if (plain.isNotEmpty()) {
                nodes.add(Node.Text(plain.toString()))
                plain.clear()
            }
        }
        fun appendRun(c: Int, n: Int) = repeat(n) { plain.appendCodePoint(c) }

        var i = 0
        while (i < chars.size) {
            val end = atoms[i]
            if (end != null) {
                for (k in i until end) plain.appendCodePoint(chars[k])
                i = end
                continue
            }
            val c = chars[i]
            if (c == TICK) {
                var n = 0
                while (i + n < chars.size && chars[i + n] == TICK) n++
                val close = closingTicks(chars, i + n, n)
                if (close != null) {
                    flush()
                    nodes.add(Node.Code(String(chars, i + n, close - (i + n))))
                    i = close + n
                } else {
                    appendRun(TICK, n)
                    i += n
                }
                continue
            }
            if (c == STAR || c == UNDERSCORE || c == TILDE) {
                var n = 0
                while (i + n < chars.size && chars[i + n] == c) n++
                val before = before(chars, i)
                val after = if (i + n < chars.size) chars[i + n] else null
                val open: Boolean
                val close: Boolean
                if (c == TILDE || (c == STAR && n >= 2)) {
                    // `**` and `~` are unambiguous.
                    open = !isSpace(after)
                    close = !isSpace(before)
                } else {
                    // Single `*`, `_` and `__`: CommonMark's flanking, and a
                    // run inside a word opens and closes nothing.
                    val left = !isSpace(after) && (!isPunct(after) || isSpace(before) || isPunct(before))
                    val right = !isSpace(before) && (!isPunct(before) || isSpace(after) || isPunct(after))
                    open = left && (!right || isPunct(before))
                    close = right && (!left || isPunct(after))
                }
                if (open || close) {
                    flush()
                    val extensionAfter = after == DOT && i + n + 1 < chars.size && isAsciiAlphanumeric(chars[i + n + 1])
                    nodes.add(
                        Node.Delim(
                            Delimiter(
                                char = c,
                                count = n,
                                canOpen = open,
                                canClose = close,
                                codeBefore = before == DOT,
                                codeAfter = after == '('.code || extensionAfter,
                            ),
                        ),
                    )
                } else {
                    appendRun(c, n)
                }
                i += n
                continue
            }
            plain.appendCodePoint(c)
            i++
        }
        flush()
        return nodes
    }

    /**
     * The character before [index], read as a whole one: past the marks,
     * variation selectors and joiners that end it, to the code point that
     * says what it is (an emoji's, a letter's).
     */
    private fun before(chars: IntArray, index: Int): Int? {
        var k = index - 1
        while (k > 0 && isTrailing(chars[k])) k--
        return if (k >= 0) chars[k] else null
    }

    private fun isTrailing(point: Int): Boolean = when (Character.getType(point).toByte()) {
        Character.NON_SPACING_MARK, Character.ENCLOSING_MARK, Character.COMBINING_SPACING_MARK, Character.FORMAT -> true
        else -> false
    }

    /** The end of a code span opened by [count] backticks, on its line. */
    private fun closingTicks(chars: IntArray, start: Int, count: Int): Int? {
        var i = start
        while (i < chars.size) {
            if (chars[i] == NEWLINE) return null
            if (chars[i] == TICK) {
                var n = 0
                while (i + n < chars.size && chars[i + n] == TICK) n++
                if (n == count && i > start) return i
                i += n
            } else {
                i++
            }
        }
        return null
    }

    /** CommonMark's emphasis pass: each closer takes the nearest opener of its kind; what lies between becomes a group. */
    private fun match(nodes: MutableList<Node>) {
        var i = 0
        while (i < nodes.size) {
            val closer = (nodes[i] as? Node.Delim)?.delimiter
            if (closer == null || !closer.canClose || closer.count <= 0) {
                i++
                continue
            }
            var j = i - 1
            var opener: Delimiter? = null
            while (j >= 0) {
                val candidate = (nodes[j] as? Node.Delim)?.delimiter
                if (candidate != null && candidate.canOpen && candidate.count > 0 && candidate.char == closer.char) {
                    opener = candidate
                    break
                }
                j--
            }
            if (opener == null) {
                i++
                continue
            }
            val used = if (opener.count >= 2 && closer.count >= 2) 2 else 1
            // A dunder name in code (`self.__dict__`, `__init__()`) is a
            // name, not underlined; a lone `__word__` is underlined.
            if (closer.char == UNDERSCORE && used == 2 && i - j == 2 && (opener.codeBefore || closer.codeAfter)) {
                val name = nodes[j + 1] as? Node.Text
                if (name != null && dunderName.matches(name.value)) {
                    i++
                    continue
                }
            }
            val format = when {
                closer.char == TILDE -> TextFormat.Strikethrough
                closer.char == STAR && used == 2 -> TextFormat.Bold
                closer.char == UNDERSCORE && used == 2 -> TextFormat.Underline
                else -> TextFormat.Italic
            }
            val inner = nodes.subList(j + 1, i).map(::literal)
            opener.count -= used
            closer.count -= used
            nodes.subList(j + 1, i).clear()
            nodes.add(j + 1, Node.Group(format, inner))
            i = j + 2
            if (opener.count == 0) {
                nodes.removeAt(j)
                i -= 1
            }
            if (closer.count == 0) nodes.removeAt(i)
        }
        for (k in nodes.indices) nodes[k] = literal(nodes[k])
    }

    /** An unmatched marker as the text it was. */
    private fun literal(node: Node): Node {
        if (node !is Node.Delim) return node
        val text = StringBuilder()
        repeat(node.delimiter.count) { text.appendCodePoint(node.delimiter.char) }
        return Node.Text(text.toString())
    }

    private fun flatten(nodes: List<Node>, formats: Set<TextFormat>, out: MutableList<FormattedRun>) {
        for (node in nodes) {
            when (node) {
                is Node.Text -> if (node.value.isNotEmpty()) {
                    val last = out.lastOrNull()
                    if (last != null && last.formats == formats) {
                        out[out.lastIndex] = last.copy(text = last.text + node.value)
                    } else {
                        out.add(FormattedRun(node.value, formats))
                    }
                }
                is Node.Code -> out.add(FormattedRun(node.value, formats + TextFormat.Code))
                is Node.Delim -> Unit
                is Node.Group -> flatten(node.children, formats + node.format, out)
            }
        }
    }

    /** No character (the text's edge) counts as a space, as iOS's. */
    private fun isSpace(point: Int?): Boolean =
        point == null || Character.isWhitespace(point) || Character.isSpaceChar(point) || point == 0x85

    private fun isPunct(point: Int?): Boolean {
        if (point == null) return false
        return when (Character.getType(point).toByte()) {
            Character.CONNECTOR_PUNCTUATION, Character.DASH_PUNCTUATION, Character.START_PUNCTUATION,
            Character.END_PUNCTUATION, Character.INITIAL_QUOTE_PUNCTUATION, Character.FINAL_QUOTE_PUNCTUATION,
            Character.OTHER_PUNCTUATION, Character.MATH_SYMBOL, Character.CURRENCY_SYMBOL,
            Character.MODIFIER_SYMBOL, Character.OTHER_SYMBOL,
            -> true
            else -> false
        }
    }

    private fun isAsciiAlphanumeric(point: Int): Boolean =
        point in 'a'.code..'z'.code || point in 'A'.code..'Z'.code || point in '0'.code..'9'.code
}
