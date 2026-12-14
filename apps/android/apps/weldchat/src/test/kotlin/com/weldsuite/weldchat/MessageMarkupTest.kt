package com.weldsuite.weldchat

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The message formatting rules. The expected runs are what the iOS app's
 * `MessageMarkup` gives for the same text (most of the inputs are the web's
 * `render-message-content.test.tsx` cases); `B`, `I`, `U`, `S` and `C` are
 * bold, italic, underline, strikethrough and code.
 */
class MessageMarkupTest {
    private val order = listOf(TextFormat.Bold, TextFormat.Italic, TextFormat.Underline, TextFormat.Strikethrough, TextFormat.Code)
    private val letters = mapOf(
        TextFormat.Bold to "B",
        TextFormat.Italic to "I",
        TextFormat.Underline to "U",
        TextFormat.Strikethrough to "S",
        TextFormat.Code to "C",
    )

    private fun describe(text: String): String = MessageMarkup.runs(text).joinToString("|") { run ->
        order.filter { it in run.formats }.joinToString("") { letters.getValue(it) } + ":" + run.text
    }

    private fun check(text: String, runs: String, stripped: String) {
        assertEquals(text, runs, describe(text))
        assertEquals(text, stripped, MessageMarkup.strip(text))
    }

    @Test
    fun formatsAsTheIosApp() {
        check("hello world", ":hello world", "hello world")
        check("**b**", "B:b", "b")
        check("*i*", "I:i", "i")
        check("_i_", "I:i", "i")
        check("__u v__", "U:u v", "u v")
        check("~~s~~", "S:s", "s")
        check("`c`", "C:c", "c")
        check("2 * 3 * 4", ":2 * 3 * 4", "2 * 3 * 4")
        check("2*3*4", ":2*3*4", "2*3*4")
        check("snake_case_name", ":snake_case_name", "snake_case_name")
        check("** not bold **", ":** not bold **", "** not bold **")
        check("**bold **", ":**bold **", "**bold **")
        check("call __init__.py now", ":call __init__.py now", "call __init__.py now")
        check("run __init__() first", ":run __init__() first", "run __init__() first")
        check("read self.__dict__", ":read self.__dict__", "read self.__dict__")
        check("__init__", "U:init", "init")
        check("the __release__ is out", ":the |U:release|: is out", "the release is out")
        check("done __today__.", ":done |U:today|:.", "done today.")
        check("__two words__", "U:two words", "two words")
        check("***both***", "BI:both", "both")
        check("**a *b* c**", "B:a |BI:b|B: c", "a b c")
        check("**_x_**", "BI:x", "x")
        check("**a *b***", "B:a |BI:b", "a b")
        check("say **hi** to *you*", ":say |B:hi|: to |I:you", "say hi to you")
        check("`**x**`", "C:**x**", "**x**")
        check("**https://example.com**", ":**https://example.com**", "**https://example.com**")
        check("**hello <@u1>**", "B:hello <@u1>", "hello <@u1>")
        check("<@u1:a*b*c>", ":<@u1:a*b*c>", "<@u1:a*b*c>")
        check("**done**\uD83C\uDF89", "B:done|:\uD83C\uDF89", "done\uD83C\uDF89")
        check("\uD83C\uDF89**done**", ":\uD83C\uDF89|B:done", "\uD83C\uDF89done")
        check("**foo**bar", "B:foo|:bar", "foobar")
        check("foo**bar**", ":foo|B:bar", "foobar")
        check("**Note:**text", "B:Note:|:text", "Note:text")
        check("**a****b**", "B:ab", "ab")
        check("**a**~~b~~", "B:a|S:b", "ab")
        check("**a***b*", "B:a|I:b", "ab")
        check("x~~gone~~y", ":x|S:gone|:y", "xgoney")
        check("2 ** 3 ** 4", ":2 ** 3 ** 4", "2 ** 3 ** 4")
        check("a ~~ b ~~ c", ":a ~~ b ~~ c", "a ~~ b ~~ c")
        check("*done*\uD83C\uDF89", "I:done|:\uD83C\uDF89", "done\uD83C\uDF89")
        check("**look <@file:att_1>**", "B:look <@file:att_1>", "look <@file:att_1>")
        check("***both*** **bold** _it_ ~~gone~~ `code`", "BI:both|: |B:bold|: |I:it|: |S:gone|: |C:code", "both bold it gone code")
        check("plain 2 * 3 * 4 and __init__.py", ":plain 2 * 3 * 4 and __init__.py", "plain 2 * 3 * 4 and __init__.py")
        check("a **b https://example.com/x_y", ":a **b https://example.com/x_y", "a **b https://example.com/x_y")
        check("~a~", "S:a", "a")
        check("``a ` b``", "C:a ` b", "a ` b")
        check("`open\nclose`", ":`open\nclose`", "`open\nclose`")
        check("**multi\nline**", "B:multi\nline", "multi\nline")
        check("*a **b** c*", "I:a |BI:b|I: c", "a b c")
        check("_a_b_", "I:a_b", "a_b")
        check("https://x.test/a_b_c and _it_", ":https://x.test/a_b_c and |I:it", "https://x.test/a_b_c and it")
        check("*\u2764\uFE0F*", "I:\u2764\uFE0F", "\u2764\uFE0F")
        check("***a** b*", "BI:a|I: b", "a b")
    }

    @Test
    fun emptyAndPlainTextStayAsTheyAre() {
        assertEquals(emptyList<FormattedRun>(), MessageMarkup.runs(""))
        assertEquals(listOf(FormattedRun("no markers here", emptySet())), MessageMarkup.runs("no markers here"))
    }

    @Test
    fun aMessageOverTheLimitIsShownWithoutFormatting() {
        val long = "**bold** " + "x".repeat(MessageMarkup.LIMIT)
        assertEquals(listOf(FormattedRun(long, emptySet())), MessageMarkup.runs(long))
        assertEquals(listOf(FormattedRun("bold", setOf(TextFormat.Bold))), MessageMarkup.runs("**bold**"))
    }

    @Test
    fun aLongRunOfUnmatchedMarkersStaysQuick() {
        for (unit in listOf("x* ", "*a ", "**a ", "__a ", "~~a ", "*a** ", "_a_ *a* **a** ")) {
            val text = unit.repeat(MessageMarkup.LIMIT / unit.length)
            val started = System.nanoTime()
            MessageMarkup.runs(text)
            val millis = (System.nanoTime() - started) / 1_000_000
            assertTrue("\"$unit\" took ${millis}ms", millis < 3_000)
        }
    }
}
