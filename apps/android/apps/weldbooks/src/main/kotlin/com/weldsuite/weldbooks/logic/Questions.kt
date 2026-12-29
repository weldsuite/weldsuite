package com.weldsuite.weldbooks.logic

import java.math.BigDecimal
import java.time.LocalDate

// The payments the books could not place, as questions, and what is ready for
// a person now. Pure rules, the same as the platform's
// (`app/weldbooks/today/question-model.ts`, `today/ahead/look-ahead.ts`).

/** An account a payment can be booked to, with the VAT and the contact that go with it. */
data class QuestionAccount(val id: String, val name: String, val taxRateId: String? = null, val contactId: String? = null)

/** The document, payment or rule a payment probably belongs to. */
data class QuestionMatch(val type: String, val id: String, val number: String?, val contactName: String?)

data class Question(
    /** The bank line's id. */
    val id: String,
    /** `match`, `transfer`, `rule`, `price_change`, `usual` or `new`; anything else reads as `new`. */
    val kind: String,
    val date: String,
    /** Negative for money out. */
    val amount: BigDecimal,
    val currency: String,
    val counterparty: String?,
    val contactId: String? = null,
    val match: QuestionMatch? = null,
    val transferTo: String? = null,
    val account: QuestionAccount? = null,
    val choices: List<QuestionAccount> = emptyList(),
    val changeFrom: BigDecimal? = null,
    val changeTo: BigDecimal? = null,
    val alsoLineIds: List<String> = emptyList(),
    val hasDocument: Boolean = false,
) {
    val moneyIn: Boolean get() = amount.signum() > 0

    /** Who the money went to or came from, as the bank or the document names them. */
    val name: String? get() = counterparty?.trim()?.ifEmpty { null } ?: match?.contactName?.trim()?.ifEmpty { null }
}

data class QuestionList(val questions: List<Question>, val others: Int)

data class QuestionAnswer(
    /** `match`, `category`, `rule`, `transfer` or `private`. */
    val how: String,
    val targetType: String? = null,
    val targetId: String? = null,
    val accountId: String? = null,
    val taxRateId: String? = null,
    val contactId: String? = null,
    val bankAccountId: String? = null,
    val alsoLineIds: List<String> = emptyList(),
    /** The account's name, for what the screen says; not sent. */
    val accountName: String? = null,
)

/** What a photographed receipt says. */
data class ReadReceipt(
    val total: BigDecimal?,
    val currency: String?,
    /** It is for the same amount as the payment. */
    val matches: Boolean,
    /** The VAT that comes back with it. */
    val vatBack: BigDecimal?,
)

/** What the assistant thinks a payment is: from the bank line, the person's words or a receipt. */
data class QuestionIdea(val action: String, val account: QuestionAccount?, val why: String, val receipt: ReadReceipt? = null)

object Questions {
    /** Accounts worth a button. */
    private const val MOST_CHOICES = 3

    /** What "Yes" books, or null when the books have no answer of their own. */
    fun yes(question: Question): QuestionAnswer? = when (question.kind) {
        "match" -> question.match?.let { QuestionAnswer("match", targetType = it.type, targetId = it.id) }
        "transfer" -> QuestionAnswer("transfer", bankAccountId = question.transferTo)
        "rule" -> question.match?.let {
            QuestionAnswer("rule", targetId = it.id, alsoLineIds = question.alsoLineIds, accountName = question.account?.name)
        }
        "price_change", "usual" -> question.account?.let { category(question, it) }
        else -> null
    }

    /** Booking the payment, and the ones like it, to one account. */
    fun category(question: Question, account: QuestionAccount): QuestionAnswer = QuestionAnswer(
        "category",
        accountId = account.id,
        taxRateId = account.taxRateId,
        contactId = account.contactId ?: question.contactId,
        alsoLineIds = question.alsoLineIds,
        accountName = account.name,
    )

    fun private(question: Question): QuestionAnswer = QuestionAnswer("private", alsoLineIds = question.alsoLineIds)

    /**
     * The answer that goes with what the assistant thinks; null when it could
     * not tell. A receipt is for one payment, so the ones like it stay questions.
     */
    fun understood(idea: QuestionIdea, question: Question): QuestionAnswer? {
        val answer = when (idea.action) {
            "category" -> idea.account?.let { category(question, it) }
            "private" -> private(question)
            "transfer" -> QuestionAnswer("transfer")
            else -> null
        }
        return if (idea.receipt == null) answer else answer?.copy(alsoLineIds = emptyList())
    }

    /** The accounts worth a button: the assistant's idea first, then what fits this kind of payment. */
    fun choices(question: Question, idea: QuestionIdea?): List<QuestionAccount> {
        val first = listOfNotNull(idea?.account?.takeIf { idea.action == "category" })
        // A "no" to the usual account does not offer it again.
        return (first + question.choices.filter { it.id != question.account?.id }).distinctBy { it.id }.take(MOST_CHOICES)
    }

    /** The question after [id] in [open], back to the first at the end; null when it was the last. */
    fun after(open: List<Question>, id: String): String? {
        val index = open.indexOfFirst { it.id == id }
        return if (open.size < 2) null else open[(index + 1) % open.size].id
    }
}

/** What the bank balance is going to do: `enough`, `tight` (under what the person likes to keep) or `short`. */
data class Ahead(
    val balance: BigDecimal,
    val currency: String,
    val verdict: String,
    val date: LocalDate,
    val least: BigDecimal,
    /** The balance at the end of each day from [today] on, for the line. */
    val line: List<BigDecimal>,
    val today: LocalDate,
)

/** Money that is going to come in or go out. */
data class AheadEvent(val date: String, val amount: BigDecimal)

object LookAhead {
    /** Eight weeks, as the headline says. */
    const val DAYS = 56

    /** The day with the least in the bank, and what that means. */
    fun of(balance: BigDecimal, currency: String, today: LocalDate, keepAtLeast: BigDecimal?, events: List<AheadEvent>): Ahead {
        var now = balance
        var least = balance
        var date = today
        events.sortedBy { it.date.take(10) }.groupBy { it.date.take(10) }.forEach { (day, together) ->
            together.forEach { now = now.add(it.amount) }
            if (now < least) {
                least = now
                date = Days.of(day) ?: date
            }
        }
        val changes = events.groupBy { Days.of(it.date) ?: today }.mapValues { (_, together) -> together.sumOf { it.amount } }
        val line = (1L..DAYS).runningFold(balance.add(changes[today] ?: BigDecimal.ZERO)) { sum, day -> sum.add(changes[today.plusDays(day)] ?: BigDecimal.ZERO) }
        val verdict = when {
            least.signum() < 0 -> "short"
            keepAtLeast != null && least < keepAtLeast -> "tight"
            else -> "enough"
        }
        return Ahead(balance, currency, verdict, date, least, line, today)
    }
}

/** One kind of thing that waits for the person. */
data class ReadyItem(val kind: String, val count: Int, val amount: BigDecimal? = null, val currency: String? = null)

/** The top of Home: how the money looks, and what is ready for the person's yes. */
data class Ready(
    val ahead: Ahead?,
    val items: List<ReadyItem>,
    /** What waits is known, so no [items] means that nothing does. */
    val known: Boolean,
)
