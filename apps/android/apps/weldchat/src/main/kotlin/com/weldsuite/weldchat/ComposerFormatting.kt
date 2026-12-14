package com.weldsuite.weldchat

/**
 * The composer's format buttons, on the field's text and selection (offsets
 * in the text, as a text field counts them). The same rules as iOS's
 * `ComposerFormatting`.
 */
object ComposerFormatting {
    /** The text after a format button, and what to select in it. */
    data class Result(val text: String, val selectionStart: Int, val selectionEnd: Int)

    /**
     * [text] with [format] applied to the selection, and what to select
     * after. A selection already in the format loses it; any other gets the
     * markers around it, edge spaces left outside so they stay valid. A
     * caret gets an empty pair with the caret between, or, between such a
     * pair, loses it.
     */
    fun apply(format: TextFormat, text: String, selectionStart: Int, selectionEnd: Int): Result {
        val chars = StringBuilder(text)
        val marker = format.marker
        val m = marker.length
        val mark = marker[0]
        val lower = minOf(selectionStart, selectionEnd).coerceIn(0, text.length)
        val upper = maxOf(selectionStart, selectionEnd).coerceIn(lower, text.length)

        /** `*` inside `**` is bold, not italic; `__` the same against `_`. */
        fun fits(length: Int): Boolean = when (format) {
            TextFormat.Italic -> length == 1 || length == 3
            TextFormat.Bold, TextFormat.Underline -> length == 2 || length == 3
            TextFormat.Strikethrough, TextFormat.Code -> true
        }

        fun wrapped(before: Int, after: Int): Boolean {
            val opening = runEndingAt(chars, before, mark)
            val closing = runStartingAt(chars, after, mark)
            return opening >= m && closing >= m && fits(opening) && fits(closing)
        }

        if (lower == upper) {
            if (wrapped(lower, upper) && runEndingAt(chars, lower, mark) == m) {
                chars.delete(upper, upper + m)
                chars.delete(lower - m, lower)
                return Result(chars.toString(), lower - m, lower - m)
            }
            chars.insert(lower, marker + marker)
            return Result(chars.toString(), lower + m, lower + m)
        }

        var a = lower
        var b = upper
        while (a < b && chars[a].isWhitespace()) a++
        while (b > a && chars[b - 1].isWhitespace()) b--
        if (a >= b) return Result(text, lower, upper)

        if (wrapped(a, b)) {
            chars.delete(b, b + m)
            chars.delete(a - m, a)
            return Result(chars.toString(), a - m, b - m)
        }
        if (b - a > 2 * m && chars.substring(a, a + m) == marker && chars.substring(b - m, b) == marker) {
            chars.delete(b - m, b)
            chars.delete(a, a + m)
            return Result(chars.toString(), a, b - 2 * m)
        }
        chars.insert(b, marker)
        chars.insert(a, marker)
        return Result(chars.toString(), a + m, b + m)
    }

    /**
     * The formats the format bar shows as on for the selection: those a tap
     * would take off again.
     */
    fun active(text: String, selectionStart: Int, selectionEnd: Int): Set<TextFormat> =
        TextFormat.entries.filterTo(mutableSetOf()) { format ->
            apply(format, text, selectionStart, selectionEnd).text.length < text.length
        }

    private fun runEndingAt(chars: CharSequence, index: Int, mark: Char): Int {
        var i = index
        var n = 0
        while (i > 0 && chars[i - 1] == mark) {
            i--
            n++
        }
        return n
    }

    private fun runStartingAt(chars: CharSequence, index: Int, mark: Char): Int {
        var i = index
        var n = 0
        while (i < chars.length && chars[i] == mark) {
            i++
            n++
        }
        return n
    }
}
