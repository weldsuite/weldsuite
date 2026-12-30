import Foundation

// The payments the books could not place, as questions, and what is ready for
// a person now. Pure rules, the same as Android's `logic/Questions.kt` and the
// platform's (`app/weldbooks/today/question-model.ts`, `today/ahead/look-ahead.ts`).

/// An account a payment can be booked to, with the VAT and the contact that go with it.
struct QuestionAccount: Hashable, Sendable, Identifiable {
    var id: String
    var name: String
    var taxRateId: String?
    var contactId: String?
}

/// The document, payment or rule a payment probably belongs to.
struct QuestionMatch: Hashable, Sendable {
    var type: String
    var id: String
    var number: String?
    var contactName: String?
}

struct Question: Hashable, Sendable, Identifiable {
    /// The bank line's id.
    var id: String
    /// `match`, `transfer`, `rule`, `price_change`, `usual` or `new`; anything else reads as `new`.
    var kind: String
    var date: String
    /// Negative for money out.
    var amount: Decimal
    var currency: String
    var counterparty: String?
    var contactId: String?
    var match: QuestionMatch?
    var transferTo: String?
    var account: QuestionAccount?
    var choices: [QuestionAccount] = []
    var changeFrom: Decimal?
    var changeTo: Decimal?
    var alsoLineIds: [String] = []
    var hasDocument = false

    var moneyIn: Bool { amount > 0 }

    /// Who the money went to or came from, as the bank or the document names them.
    var name: String? { counterparty?.trimmed.nilIfBlank ?? match?.contactName?.trimmed.nilIfBlank }
}

struct QuestionList: Hashable, Sendable {
    var questions: [Question]
    var others: Int
}

struct QuestionAnswer: Hashable, Sendable {
    /// `match`, `category`, `rule`, `transfer` or `private`.
    var how: String
    var targetType: String?
    var targetId: String?
    var accountId: String?
    var taxRateId: String?
    var contactId: String?
    var bankAccountId: String?
    var alsoLineIds: [String] = []
    /// The account's name, for what the screen says; not sent.
    var accountName: String?
}

/// What a photographed receipt says.
struct ReadReceipt: Hashable, Sendable {
    var total: Decimal?
    var currency: String?
    /// It is for the same amount as the payment.
    var matches: Bool
    /// The VAT that comes back with it.
    var vatBack: Decimal?
}

/// What the assistant thinks a payment is: from the bank line, the person's words or a receipt.
struct QuestionIdea: Hashable, Sendable {
    var action: String
    var account: QuestionAccount?
    var why: String
    var receipt: ReadReceipt?
}

enum Questions {
    /// Accounts worth a button.
    private static let mostChoices = 3

    /// What "Yes" books, or nil when the books have no answer of their own.
    static func yes(_ question: Question) -> QuestionAnswer? {
        switch question.kind {
        case "match":
            return question.match.map { QuestionAnswer(how: "match", targetType: $0.type, targetId: $0.id) }
        case "transfer":
            return QuestionAnswer(how: "transfer", bankAccountId: question.transferTo)
        case "rule":
            return question.match.map {
                QuestionAnswer(how: "rule", targetId: $0.id, alsoLineIds: question.alsoLineIds, accountName: question.account?.name)
            }
        case "price_change", "usual":
            return question.account.map { category(question, $0) }
        default:
            return nil
        }
    }

    /// Booking the payment, and the ones like it, to one account.
    static func category(_ question: Question, _ account: QuestionAccount) -> QuestionAnswer {
        QuestionAnswer(
            how: "category", accountId: account.id, taxRateId: account.taxRateId,
            contactId: account.contactId ?? question.contactId,
            alsoLineIds: question.alsoLineIds, accountName: account.name
        )
    }

    static func ownMoney(_ question: Question) -> QuestionAnswer {
        QuestionAnswer(how: "private", alsoLineIds: question.alsoLineIds)
    }

    /// The answer that goes with what the assistant thinks; nil when it could
    /// not tell. A receipt is for one payment, so the ones like it stay questions.
    static func understood(_ idea: QuestionIdea, _ question: Question) -> QuestionAnswer? {
        var answer: QuestionAnswer?
        switch idea.action {
        case "category": answer = idea.account.map { category(question, $0) }
        case "private": answer = ownMoney(question)
        case "transfer": answer = QuestionAnswer(how: "transfer")
        default: answer = nil
        }
        if idea.receipt != nil { answer?.alsoLineIds = [] }
        return answer
    }

    /// The accounts worth a button: the assistant's idea first, then what fits this kind of payment.
    static func choices(_ question: Question, _ idea: QuestionIdea?) -> [QuestionAccount] {
        var found: [QuestionAccount] = []
        if let idea, idea.action == "category", let account = idea.account { found.append(account) }
        // A "no" to the usual account does not offer it again.
        for choice in question.choices where choice.id != question.account?.id && !found.contains(where: { $0.id == choice.id }) {
            found.append(choice)
        }
        return Array(found.prefix(mostChoices))
    }

    /// The question after `id` in `open`, back to the first at the end; nil when it was the last.
    static func after(_ open: [Question], _ id: String) -> String? {
        guard open.count > 1 else { return nil }
        let index = open.firstIndex { $0.id == id } ?? -1
        return open[(index + 1) % open.count].id
    }
}

/// What the bank balance is going to do: `enough`, `tight` (under what the person likes to keep) or `short`.
struct Ahead: Hashable, Sendable {
    var balance: Decimal
    var currency: String
    var verdict: String
    var date: Day
    var least: Decimal
    /// The balance at the end of each day from `today` on, for the line.
    var line: [Decimal]
    var today: Day
}

/// Money that is going to come in or go out.
struct AheadEvent: Hashable, Sendable {
    var date: String
    var amount: Decimal
}

enum LookAhead {
    /// Eight weeks, as the headline says.
    static let days = 56

    /// The day with the least in the bank, and what that means.
    static func of(balance: Decimal, currency: String, today: Day, keepAtLeast: Decimal?, events: [AheadEvent]) -> Ahead {
        var now = balance
        var least = balance
        var date = today
        // Money in and out on one day counts together.
        let perDay = Dictionary(grouping: events) { $0.date.take(10) }
        for day in perDay.keys.sorted() {
            now += (perDay[day] ?? []).reduce(Decimal(0)) { $0 + $1.amount }
            if now < least {
                least = now
                date = Days.of(day) ?? date
            }
        }
        let changes = Dictionary(grouping: events) { Days.of($0.date) ?? today }
        var sum = balance
        let line = (0...days).map { day in
            sum += (changes[today.adding(days: day)] ?? []).reduce(Decimal(0)) { $0 + $1.amount }
            return sum
        }
        let verdict: String
        if least < 0 {
            verdict = "short"
        } else if let keepAtLeast, least < keepAtLeast {
            verdict = "tight"
        } else {
            verdict = "enough"
        }
        return Ahead(balance: balance, currency: currency, verdict: verdict, date: date, least: least, line: line, today: today)
    }
}

/// One kind of thing that waits for the person.
struct ReadyItem: Hashable, Sendable, Identifiable {
    var kind: String
    var count: Int
    var amount: Decimal?
    var currency: String?

    var id: String { kind }
}

/// The top of Home: how the money looks, and what is ready for the person's yes.
struct Ready: Hashable, Sendable {
    var ahead: Ahead?
    var items: [ReadyItem]
    /// What waits is known, so no `items` means that nothing does.
    var known: Bool
}
