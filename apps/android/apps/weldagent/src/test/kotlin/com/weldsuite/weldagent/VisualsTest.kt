package com.weldsuite.weldagent

import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.Locale

class VisualsTest {
    private val m = '\u001e'
    private val chart = """{"type":"chart","kind":"bar","title":" Open tickets ","labels":["Open","Solved"],"series":[{"name":"Tickets","values":[12,30]}]}"""

    private fun parse(json: String) = Visuals.parse(Json.parseToJsonElement(json))

    @Test
    fun aReplySplitsIntoTextVisualsAndQuestions() {
        val ask = """{"question":"Which one?","options":[{"label":"a"},{"label":"b"}]}"""
        val reply = "Here you go:\n\n\n\n${m}visual:$chart${m}And more.${m}ask:$ask${m}${m}visual:{broken$m done"
        val split = Visuals.splitReplyParts(reply)
        assertEquals(4, split.parts.size)
        assertEquals(ReplyPart.Text("Here you go:"), split.parts[0])
        val visual = (split.parts[1] as ReplyPart.Visual).visual as ChatVisual.Chart
        assertEquals("Open tickets", visual.title)
        assertEquals(ReplyPart.Text("And more."), split.parts[2])
        assertEquals(ReplyPart.Text("done"), split.parts[3])
        assertEquals("Which one?", split.questions.single().question)
    }

    @Test
    fun aVisualStillStreamingIsPending() {
        assertEquals(listOf(ReplyPart.Text("Look"), ReplyPart.PendingVisual), Visuals.splitReplyParts("Look ${m}visual:{\"type\"").parts)
        assertEquals(listOf(ReplyPart.Text("Look"), ReplyPart.PendingVisual), Visuals.splitReplyParts("Look ${m}vis").parts)
        assertEquals(listOf(ReplyPart.Text("Look")), Visuals.splitReplyParts("Look ${m}ask:{").parts)
    }

    @Test
    fun specsAreCheckedAsThePlatformDoes() {
        assertTrue(parse(chart) is ChatVisual.Chart)
        // One value per label.
        assertNull(parse("""{"type":"chart","kind":"bar","title":"T","labels":["a","b"],"series":[{"name":"S","values":[1]}]}"""))
        // An unknown kind, a missing title.
        assertNull(parse("""{"type":"chart","kind":"radar","title":"T","labels":["a"],"series":[{"name":"S","values":[1]}]}"""))
        assertNull(parse("""{"type":"chart","kind":"bar","labels":["a"],"series":[{"name":"S","values":[1]}]}"""))
        // A bad format makes the whole visual invalid.
        assertNull(parse("""{"type":"stats","items":[{"label":"Revenue","value":1,"format":{"style":"currency","currency":"eur"}}]}"""))
        // One cell per column.
        assertNull(parse("""{"type":"table","columns":[{"label":"A"},{"label":"B"}],"rows":[["x"]]}"""))
        val table = parse("""{"type":"table","columns":[{"label":"Name"},{"label":"Open","align":"right"}],"rows":[["Acme",3],["Beta",null],[true,1.5]]}""") as ChatVisual.Table
        assertEquals(VisualCell.Empty, table.rows[1][1])
        assertEquals(VisualCell.Bool(true), table.rows[2][0])
        val records = parse("""{"type":"records","items":[{"entityType":"invoice","id":"inv_1","label":"INV-1","fields":[{"label":"Total","value":"€ 10"}]}]}""") as ChatVisual.Records
        assertEquals("Total", records.items.single().fields.single().label)
        assertNull(parse("""{"type":"pie"}"""))
        assertNull(Visuals.parse(null))
    }

    @Test
    fun aVisualWithoutATitleIsNamedByItsLabels() {
        val stats = parse("""{"type":"stats","items":[{"label":"Revenue","value":1200},{"label":"Costs","value":"n/a"}]}""") as ChatVisual.Stats
        assertEquals("Revenue, Costs", Visuals.title(stats))
    }

    @Test
    fun numbersAreWrittenAsTheSpecAsks() {
        val en = Locale.US
        assertEquals("1,234.5", Visuals.formatNumber(1234.5, null, en))
        assertEquals("12.5%", Visuals.formatNumber(12.5, VisualFormat("percent"), en))
        assertEquals("1.2K", Visuals.formatNumber(1234.0, VisualFormat("compact"), en))
        assertEquals("3.5M", Visuals.formatNumber(3_500_000.0, null, en, compact = true))
        assertEquals("€1,234.50", Visuals.formatNumber(1234.5, VisualFormat("currency", "EUR"), en))
        assertEquals("1,234.50", Visuals.formatNumber(1234.5, VisualFormat("number", decimals = 2), en))
        assertEquals("1.234,5", Visuals.formatNumber(1234.5, null, Locale.forLanguageTag("nl-NL")))
        assertEquals("✓", Visuals.formatValue(VisualCell.Bool(true), null, en))
        assertEquals("", Visuals.formatValue(VisualCell.Empty, null, en))
    }

    @Test
    fun changesAreSigned() {
        assertEquals("+12.5%", Visuals.formatChange(12.5, Locale.US))
        assertEquals("-3%", Visuals.formatChange(-3.0, Locale.US))
        assertEquals("0%", Visuals.formatChange(0.0, Locale.US))
        assertEquals("0%", Visuals.formatChange(-0.04, Locale.US))
    }

    @Test
    fun csvQuotesAndDefusesFormulas() {
        assertEquals("'=HYPERLINK(1)", Visuals.csvCell(VisualCell.Text("=HYPERLINK(1)")))
        assertEquals("\"a,b\"", Visuals.csvCell(VisualCell.Text("a,b")))
        assertEquals("\"say \"\"hi\"\"\"", Visuals.csvCell(VisualCell.Text("say \"hi\"")))
        assertEquals("-3", Visuals.csvCell(VisualCell.Number(-3.0)))
        assertEquals("12.5", Visuals.csvCell(VisualCell.Number(12.5)))
        val csv = Visuals.csv(parse(chart) as ChatVisual)
        assertEquals("Label,Tickets\r\nOpen,12\r\nSolved,30", csv)
    }

    @Test
    fun recordsExportTheirDetailsOnOneLine() {
        val records = parse("""{"type":"records","items":[{"entityType":"task","id":"t1","label":"Fix it","subtitle":"Ann","status":"Open","fields":[{"label":"Due","value":"Fri"}]}]}""") as ChatVisual
        assertEquals("Label,Type,Status,Details,Id\r\nFix it,task,Open,Ann · Due: Fri,t1", Visuals.csv(records))
    }

    @Test
    fun axisTicksAreRound() {
        assertEquals(listOf(0.0, 10.0, 20.0, 30.0), Visuals.niceTicks(0.0, 30.0))
        assertEquals(listOf(0.0, 1.0), Visuals.niceTicks(0.0, 0.0))
        assertEquals(listOf(-5.0, 0.0), Visuals.niceTicks(-5.0, -5.0))
        assertEquals(listOf(-20.0, -10.0, 0.0, 10.0, 20.0, 30.0, 40.0), Visuals.niceTicks(-12.0, 33.0))
        assertEquals(2.0, Visuals.niceStep(10.0, 4), 0.0)
    }

    @Test
    fun stackedSeriesAddUpPerLabel() {
        val stacked = parse("""{"type":"chart","kind":"bar","title":"T","stacked":true,"labels":["a","b"],"series":[{"name":"x","values":[5,-2]},{"name":"y","values":[7,null]}]}""") as ChatVisual.Chart
        assertEquals(-2.0 to 12.0, Visuals.valueRange(stacked))
    }

    @Test
    fun piesKeepTheLargestSlicesAndGroupTheRest() {
        val labels = (1..10).map { "L$it" }
        val values = (1..10).joinToString(",")
        val pie = parse("""{"type":"chart","kind":"pie","title":"T","labels":[${labels.joinToString(",") { "\"$it\"" }}],"series":[{"name":"s","values":[$values]}]}""") as ChatVisual.Chart
        val slices = Visuals.pieSlices(pie, "Other")
        assertEquals(8, slices.size)
        assertEquals("Other", slices.last().label)
        assertEquals(-1, slices.last().index)
        assertEquals(1.0 + 2 + 3, slices.last().value, 0.0)
        assertEquals(Math.PI * 2, slices.last().endAngle, 1e-9)
        assertEquals(slices.first(), Visuals.sliceAt(slices, 0.0))
    }

    @Test
    fun xLabelsAreThinnedAndCut() {
        assertEquals(1, Visuals.labelEvery(5, 300f))
        assertEquals(4, Visuals.labelEvery(20, 300f))
        assertEquals("September…", Visuals.shortLabel("September 2026"))
        assertEquals("Short", Visuals.shortLabel("Short"))
    }
}
