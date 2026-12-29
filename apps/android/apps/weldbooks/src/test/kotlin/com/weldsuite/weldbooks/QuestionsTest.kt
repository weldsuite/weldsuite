package com.weldsuite.weldbooks

import com.weldsuite.weldbooks.logic.Ahead
import com.weldsuite.weldbooks.logic.AheadEvent
import com.weldsuite.weldbooks.logic.LookAhead
import com.weldsuite.weldbooks.logic.Question
import com.weldsuite.weldbooks.logic.QuestionAccount
import com.weldsuite.weldbooks.logic.QuestionAnswer
import com.weldsuite.weldbooks.logic.QuestionIdea
import com.weldsuite.weldbooks.logic.QuestionMatch
import com.weldsuite.weldbooks.logic.Questions
import com.weldsuite.weldbooks.logic.ReadReceipt
import java.math.BigDecimal
import java.time.LocalDate
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** The same rules as the iOS app's `QuestionsTests` and the platform's `question-model.test.ts`. */
class QuestionsTest {
    private fun d(text: String) = BigDecimal(text)
    private val office = QuestionAccount("office", "Office", taxRateId = "btw21")
    private val phone = QuestionAccount("phone", "Telephone")

    private fun question(kind: String, amount: String = "-389.00") = Question(
        id = "q1", kind = kind, date = "2027-01-08", amount = d(amount), currency = "EUR", counterparty = " Elektro Smit ", contactId = "smit",
    )

    @Test
    fun `yes books what the books already know`() {
        val invoice = question("match", "121.00").copy(match = QuestionMatch("invoice", "inv", "2027-01", "Globex"))
        assertEquals(QuestionAnswer("match", targetType = "invoice", targetId = "inv"), Questions.yes(invoice))
        assertEquals(QuestionAnswer("transfer", bankAccountId = "savings"), Questions.yes(question("transfer").copy(transferTo = "savings")))
        val rule = question("rule").copy(match = QuestionMatch("rule", "r1", null, null), account = phone, alsoLineIds = listOf("q2"))
        assertEquals(QuestionAnswer("rule", targetId = "r1", alsoLineIds = listOf("q2"), accountName = "Telephone"), Questions.yes(rule))
        val usual = question("usual").copy(account = office, alsoLineIds = listOf("q2"))
        assertEquals(
            QuestionAnswer("category", accountId = "office", taxRateId = "btw21", contactId = "smit", alsoLineIds = listOf("q2"), accountName = "Office"),
            Questions.yes(usual),
        )
    }

    @Test
    fun `a payment nobody knows, or a kind this app does not, has no yes`() {
        assertNull(Questions.yes(question("new")))
        assertNull(Questions.yes(question("something_later")))
        assertNull(Questions.yes(question("usual")))
    }

    @Test
    fun `words and receipts become an answer to confirm`() {
        val asked = question("new").copy(alsoLineIds = listOf("q2"))
        val words = QuestionIdea("category", office, "A monitor.")
        assertEquals(listOf("q2"), Questions.understood(words, asked)?.alsoLineIds)
        // A receipt is for one payment.
        val receipt = words.copy(receipt = ReadReceipt(d("389"), "EUR", matches = true, vatBack = d("67.51")))
        assertEquals(emptyList<String>(), Questions.understood(receipt, asked)?.alsoLineIds)
        assertEquals("office", Questions.understood(receipt, asked)?.accountId)
        assertEquals("private", Questions.understood(QuestionIdea("private", null, ""), asked)?.how)
        assertEquals("transfer", Questions.understood(QuestionIdea("transfer", null, ""), asked)?.how)
        assertNull(Questions.understood(QuestionIdea("unclear", null, ""), asked))
        assertNull(Questions.understood(QuestionIdea("category", null, ""), asked))
    }

    @Test
    fun `the idea comes first, and a refused account is not offered again`() {
        val cost = List(4) { QuestionAccount("c$it", "Cost $it") }
        val asked = question("usual").copy(account = phone, choices = listOf(phone, office) + cost)
        val idea = QuestionIdea("category", office, "")
        assertEquals(listOf("office", "c0", "c1"), Questions.choices(asked, idea).map { it.id })
        assertEquals(listOf("office", "c0", "c1"), Questions.choices(asked, null).map { it.id })
        assertEquals(emptyList<String>(), Questions.choices(question("new"), QuestionIdea("private", office, "")).map { it.id })
    }

    @Test
    fun `the next question, back to the first at the end`() {
        val open = listOf("a", "b", "c").map { question("new").copy(id = it) }
        assertEquals("b", Questions.after(open, "a"))
        assertEquals("a", Questions.after(open, "c"))
        assertNull(Questions.after(open.take(1), "a"))
    }

    @Test
    fun `who it was with`() {
        assertEquals("Elektro Smit", question("new").name)
        val matched = question("match").copy(counterparty = " ", match = QuestionMatch("bill", "b", null, "Lampenhuis"))
        assertEquals("Lampenhuis", matched.name)
        assertNull(question("new").copy(counterparty = null).name)
    }

    @Test
    fun `the coming weeks are enough, tight or short`() {
        val today = LocalDate.parse("2027-01-08")
        fun ahead(keep: String?, vararg events: Pair<String, String>): Ahead =
            LookAhead.of(d("1000.00"), "EUR", today, keep?.let(::d), events.map { AheadEvent(it.first, d(it.second)) })
        assertEquals("enough", ahead(null).verdict)
        assertEquals(today, ahead(null).date)
        // Money in and out on one day counts together.
        assertEquals("enough", ahead("900", "2027-01-20" to "-1500.00", "2027-01-20T00:00:00Z" to "1500.00").verdict)
        val tight = ahead("500", "2027-02-01" to "400.00", "2027-01-20" to "-600.00")
        assertEquals("tight", tight.verdict)
        assertEquals(LocalDate.parse("2027-01-20"), tight.date)
        assertEquals(d("400.00"), tight.least)
        val short = ahead(null, "2027-01-20" to "-600.00", "2027-01-31" to "-650.50")
        assertEquals("short", short.verdict)
        assertEquals(d("-250.50"), short.least)
        assertEquals(LocalDate.parse("2027-01-31"), short.date)
        // The line: a point a day, today's first.
        assertEquals(LookAhead.DAYS + 1, short.line.size)
        assertEquals(listOf("1000.00", "1000.00", "400.00", "-250.50"), listOf(0, 11, 12, 56).map { short.line[it].toPlainString() })
    }
}
