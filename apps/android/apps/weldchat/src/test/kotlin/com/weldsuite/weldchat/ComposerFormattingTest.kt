package com.weldsuite.weldchat

import org.junit.Assert.assertEquals
import org.junit.Test

class ComposerFormattingTest {
    private fun apply(format: TextFormat, text: String, start: Int, end: Int = start) =
        ComposerFormatting.apply(format, text, start, end)

    @Test
    fun aSelectionGetsTheMarkersAroundIt() {
        assertEquals(ComposerFormatting.Result("hello **world**", 8, 13), apply(TextFormat.Bold, "hello world", 6, 11))
        assertEquals(ComposerFormatting.Result("~~gone~~", 2, 6), apply(TextFormat.Strikethrough, "gone", 0, 4))
    }

    @Test
    fun edgeSpacesStayOutsideTheMarkers() {
        assertEquals(ComposerFormatting.Result("say *hi* there", 5, 7), apply(TextFormat.Italic, "say hi there", 3, 7))
    }

    @Test
    fun aSelectionInTheFormatLosesIt() {
        assertEquals(ComposerFormatting.Result("bold", 0, 4), apply(TextFormat.Bold, "**bold**", 2, 6))
        assertEquals("markers selected too", ComposerFormatting.Result("bold", 0, 4), apply(TextFormat.Bold, "**bold**", 0, 8))
    }

    @Test
    fun italicInsideBoldIsNotMistakenForIt() {
        assertEquals(ComposerFormatting.Result("***bold***", 3, 7), apply(TextFormat.Italic, "**bold**", 2, 6))
    }

    @Test
    fun aCaretGetsAnEmptyPairOrLosesOne() {
        assertEquals(ComposerFormatting.Result("ab``", 3, 3), apply(TextFormat.Code, "ab", 2))
        assertEquals(ComposerFormatting.Result("ab", 2, 2), apply(TextFormat.Code, "ab``", 3))
        assertEquals(ComposerFormatting.Result("****", 2, 2), apply(TextFormat.Bold, "", 0))
    }

    @Test
    fun onlySpacesSelectedChangesNothing() {
        assertEquals(ComposerFormatting.Result("a   b", 1, 4), apply(TextFormat.Bold, "a   b", 1, 4))
    }

    @Test
    fun aBackwardSelectionCountsTheSame() {
        assertEquals(ComposerFormatting.Result("hello **world**", 8, 13), apply(TextFormat.Bold, "hello world", 11, 6))
    }

    @Test
    fun theFormatBarShowsTheFormatsATapWouldTakeOff() {
        assertEquals(setOf(TextFormat.Bold), ComposerFormatting.active("**bold**", 2, 6))
        assertEquals(setOf(TextFormat.Bold, TextFormat.Italic), ComposerFormatting.active("***both***", 3, 7))
        assertEquals(emptySet<TextFormat>(), ComposerFormatting.active("plain", 0, 5))
        assertEquals(setOf(TextFormat.Code), ComposerFormatting.active("``", 1, 1))
    }
}
