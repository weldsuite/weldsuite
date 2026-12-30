package com.weldsuite.weldagent

import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The same cases as `WorkTests` in `WeldAgentTests.swift`. */
class WorkTest {
    private val m = '\u001e'
    private val sheet = """{"type":"work","kind":"sheet","id":"sht_1","title":"Renewals","finding":" Two are late. ","points":[{"label":"Acme","tab":"Q1 plan","range":"E3"},{"label":"No place","range":"nope"}],"next":[{"label":"Mail them","prompt":"Write the mails"},{"label":"Half"}],"preview":[["Name","Price"],["Acme",3200],[true,null]],"size":42}"""
    private val change = """{"type":"work-change","changeId":"chg_1","kind":"sheet","id":"sht_1","range":"B2:C3","proposal":true,"after":[["x"]]}"""

    private fun json(text: String) = Json.parseToJsonElement(text)

    private fun message(id: String, content: String, role: String = "assistant") = ChatMessage(id = id, role = role, content = content, createdAt = "2026-12-03T09:00:00Z", questions = emptyList())

    @Test
    fun columnsAreNamedAsInTheGrid() {
        assertEquals(listOf("A", "Z", "AA", "AZ", "BA"), listOf(0, 25, 26, 51, 52).map(Work::columnName))
    }

    @Test
    fun rangesReadInAnyDirectionAndNothingElseDoes() {
        assertEquals(CellRange(2, 4, 2, 4), Work.range("E3"))
        assertEquals(CellRange(1, 1, 8, 2), Work.range("C9:B2"))
        assertEquals("B2:C9", Work.range("C9:B2")?.name)
        assertEquals("AA10", Work.range("AA10")?.name)
        for (bad in listOf("", "E0", "e3", "3E", "E3:", "Sheet!E3")) assertNull(Work.range(bad))
    }

    @Test
    fun linksToCellsComeApartFromTheText() {
        assertEquals(
            listOf(
                TextPiece("Acme pays ", null),
                TextPiece("€ 3,200", CellPlace(null, CellRange(2, 4, 2, 4))),
                TextPiece(", see ", null),
                TextPiece("these", CellPlace("Q1 plan", CellRange(1, 1, 8, 2))),
                TextPiece(" and [the site](https://x.eu).", null),
            ),
            Work.pieces("Acme pays [€ 3,200](#E3), see [these](#Q1%20plan!B2:C9) and [the site](https://x.eu)."),
        )
        assertEquals(CellPlace("A+B", CellRange(0, 0, 0, 0)), Work.placeOf("#A+B!A1"))
        assertNull(Work.placeOf("#chapter"))
    }

    @Test
    fun answersLoseTheirMarks() {
        assertEquals(
            listOf(
                TextPiece("Tasks", null, PieceStyle.BOLD),
                TextPiece("\nYou have ", null),
                TextPiece("5 open tasks", null, PieceStyle.BOLD),
                TextPiece(":\n• ", null),
                TextPiece("Late", null, PieceStyle.ITALIC),
                TextPiece(": ", null),
                TextPiece("T-1", null, PieceStyle.CODE),
                TextPiece("\n• 2 * 3 is 5*3", null),
            ),
            Work.pieces("## Tasks\nYou have **5 open tasks**:\n- *Late*: `T-1`\n* 2 * 3 is 5*3"),
        )
        assertEquals(
            listOf(TextPiece("A1", CellPlace(null, CellRange(0, 0, 0, 0)), PieceStyle.BOLD), TextPiece(" and **not yet", null)),
            Work.pieces("**[A1](#A1)** and **not yet"),
        )
        val a1 = CellPlace(null, CellRange(0, 0, 0, 0))
        assertEquals(
            listOf(TextPiece("A1", a1, PieceStyle.BOLD), TextPiece(", ", null), TextPiece("A1", a1)),
            Work.pieces("[**A1**](#A1), [`A1`](#A1)"),
        )
        assertEquals(
            listOf(
                TextPiece("Due", null, PieceStyle.BOLD),
                TextPiece(" ", null),
                TextPiece("to day", null, PieceStyle.ITALIC),
                TextPiece(": ", null),
                TextPiece("a_b_c", null, PieceStyle.CODE),
                TextPiece(", due_at_day, _x", null),
            ),
            Work.pieces("__Due__ _to day_: `a_b_c`, due_at_day, _x"),
        )
    }

    @Test
    fun workReadsWithWhatFits() {
        val work = Work.parse(json(sheet))!!
        assertEquals("Two are late.", work.finding)
        assertEquals(listOf(WorkPoint("Acme", CellPlace("Q1 plan", CellRange(2, 4, 2, 4))), WorkPoint("No place", null)), work.points)
        assertEquals(listOf(WorkNext("Mail them", "Write the mails")), work.next)
        assertEquals(listOf(VisualCell.Text("Acme"), VisualCell.Number(3200.0)), work.preview[1])
        assertEquals(listOf(VisualCell.Bool(true), VisualCell.Empty), work.preview[2])
        assertEquals(42, work.size)
        assertNull(Work.parse(json("""{"type":"work","kind":"hologram","id":"x"}""")))
        assertNull(Work.parse(json("""{"type":"work","kind":"sheet"}""")))
    }

    @Test
    fun aChangeNeedsItsCells() {
        assertEquals(WorkChange("sht_1", null, CellPlace(null, CellRange(1, 1, 2, 2)), true), Work.parseChange(json(change)))
        assertNull(Work.parseChange(json("""{"type":"work-change","kind":"sheet","id":"sht_1"}""")))
    }

    @Test
    fun aReplyShowsEachPieceOfWorkOnce() {
        val later = sheet.replace("Two are late.", "Three are late.")
        val parts = Visuals.splitReplyParts("${m}visual:$sheet${m}Then${m}visual:$change$m${m}visual:$later$m").parts
        val once = Work.once(parts)
        assertEquals(4, parts.size)
        assertEquals(3, once.size)
        assertEquals(ReplyPart.Text("Then"), once[0])
        assertTrue(once[1] is ReplyPart.Change)
        assertEquals("Three are late.", (once[2] as ReplyPart.Work).work.finding)
    }

    @Test
    fun cellLinksBelongToTheSpreadsheetShownLast() {
        val messages = listOf(
            message("m1", "Before [this](#A1)"),
            message("m2", "Look ${m}visual:$sheet$m"),
            message("m3", "And [that](#A1)?", role = "user"),
            message("m4", "Yes, [that](#A1)"),
        )
        assertEquals(mapOf("m2" to "sht_1", "m4" to "sht_1"), Work.sheets(messages).mapValues { it.value.id })
        assertTrue(Work.shown(messages))
        assertFalse(Work.shown(messages.take(1)))
    }
}
