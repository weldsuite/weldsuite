import XCTest
@testable import WeldBooks

/// The same rules as Android's `QuestionsTest` and the platform's `question-model.test.ts`.
final class QuestionsTests: XCTestCase {
    private let office = QuestionAccount(id: "office", name: "Office", taxRateId: "btw21")
    private let phone = QuestionAccount(id: "phone", name: "Telephone")

    private func d(_ text: String) -> Decimal {
        Decimal(string: text, locale: Locale(identifier: "en_US_POSIX")) ?? .nan
    }

    private func question(_ kind: String, amount: String = "-389.00") -> Question {
        Question(id: "q1", kind: kind, date: "2027-01-08", amount: d(amount), currency: "EUR", counterparty: " Elektro Smit ", contactId: "smit")
    }

    func testYesBooksWhatTheBooksAlreadyKnow() {
        var invoice = question("match", amount: "121.00")
        invoice.match = QuestionMatch(type: "invoice", id: "inv", number: "2027-01", contactName: "Globex")
        XCTAssertEqual(Questions.yes(invoice), QuestionAnswer(how: "match", targetType: "invoice", targetId: "inv"))
        var transfer = question("transfer")
        transfer.transferTo = "savings"
        XCTAssertEqual(Questions.yes(transfer), QuestionAnswer(how: "transfer", bankAccountId: "savings"))
        var rule = question("rule")
        rule.match = QuestionMatch(type: "rule", id: "r1")
        rule.account = phone
        rule.alsoLineIds = ["q2"]
        XCTAssertEqual(Questions.yes(rule), QuestionAnswer(how: "rule", targetId: "r1", alsoLineIds: ["q2"], accountName: "Telephone"))
        var usual = question("usual")
        usual.account = office
        usual.alsoLineIds = ["q2"]
        XCTAssertEqual(
            Questions.yes(usual),
            QuestionAnswer(how: "category", accountId: "office", taxRateId: "btw21", contactId: "smit", alsoLineIds: ["q2"], accountName: "Office")
        )
    }

    func testAPaymentNobodyKnowsOrAKindThisAppDoesNotHasNoYes() {
        XCTAssertNil(Questions.yes(question("new")))
        XCTAssertNil(Questions.yes(question("something_later")))
        XCTAssertNil(Questions.yes(question("usual")))
    }

    func testWordsAndReceiptsBecomeAnAnswerToConfirm() {
        var asked = question("new")
        asked.alsoLineIds = ["q2"]
        let words = QuestionIdea(action: "category", account: office, why: "A monitor.")
        XCTAssertEqual(Questions.understood(words, asked)?.alsoLineIds, ["q2"])
        // A receipt is for one payment.
        var receipt = words
        receipt.receipt = ReadReceipt(total: d("389"), currency: "EUR", matches: true, vatBack: d("67.51"))
        XCTAssertEqual(Questions.understood(receipt, asked)?.alsoLineIds, [])
        XCTAssertEqual(Questions.understood(receipt, asked)?.accountId, "office")
        XCTAssertEqual(Questions.understood(QuestionIdea(action: "private", why: ""), asked)?.how, "private")
        XCTAssertEqual(Questions.understood(QuestionIdea(action: "transfer", why: ""), asked)?.how, "transfer")
        XCTAssertNil(Questions.understood(QuestionIdea(action: "unclear", why: ""), asked))
        XCTAssertNil(Questions.understood(QuestionIdea(action: "category", why: ""), asked))
    }

    func testTheIdeaComesFirstAndARefusedAccountIsNotOfferedAgain() {
        var asked = question("usual")
        asked.account = phone
        asked.choices = [phone, office] + (0..<4).map { QuestionAccount(id: "c\($0)", name: "Cost \($0)") }
        let idea = QuestionIdea(action: "category", account: office, why: "")
        XCTAssertEqual(Questions.choices(asked, idea).map(\.id), ["office", "c0", "c1"])
        XCTAssertEqual(Questions.choices(asked, nil).map(\.id), ["office", "c0", "c1"])
        XCTAssertEqual(Questions.choices(question("new"), QuestionIdea(action: "private", account: office, why: "")).map(\.id), [])
    }

    func testTheNextQuestionBackToTheFirstAtTheEnd() {
        let open = ["a", "b", "c"].map { id in
            var one = question("new")
            one.id = id
            return one
        }
        XCTAssertEqual(Questions.after(open, "a"), "b")
        XCTAssertEqual(Questions.after(open, "c"), "a")
        XCTAssertNil(Questions.after(Array(open.prefix(1)), "a"))
    }

    func testWhoItWasWith() {
        XCTAssertEqual(question("new").name, "Elektro Smit")
        var matched = question("match")
        matched.counterparty = " "
        matched.match = QuestionMatch(type: "bill", id: "b", contactName: "Lampenhuis")
        XCTAssertEqual(matched.name, "Lampenhuis")
        var nobody = question("new")
        nobody.counterparty = nil
        XCTAssertNil(nobody.name)
    }

    func testTheComingWeeksAreEnoughTightOrShort() throws {
        let today = try XCTUnwrap(Day(iso: "2027-01-08"))
        func ahead(_ keep: String?, _ events: [(String, String)]) -> Ahead {
            LookAhead.of(
                balance: d("1000.00"), currency: "EUR", today: today, keepAtLeast: keep.map { d($0) },
                events: events.map { AheadEvent(date: $0.0, amount: d($0.1)) }
            )
        }
        XCTAssertEqual(ahead(nil, []).verdict, "enough")
        XCTAssertEqual(ahead(nil, []).date, today)
        // Money in and out on one day counts together.
        XCTAssertEqual(ahead("900", [("2027-01-20", "-1500.00"), ("2027-01-20T00:00:00Z", "1500.00")]).verdict, "enough")
        let tight = ahead("500", [("2027-02-01", "400.00"), ("2027-01-20", "-600.00")])
        XCTAssertEqual(tight.verdict, "tight")
        XCTAssertEqual(tight.date, Day(iso: "2027-01-20"))
        XCTAssertEqual(tight.least, d("400.00"))
        let short = ahead(nil, [("2027-01-20", "-600.00"), ("2027-01-31", "-650.50")])
        XCTAssertEqual(short.verdict, "short")
        XCTAssertEqual(short.least, d("-250.50"))
        XCTAssertEqual(short.date, Day(iso: "2027-01-31"))
        // The line: a point a day, today's first.
        XCTAssertEqual(short.line.count, LookAhead.days + 1)
        XCTAssertEqual([0, 11, 12, 56].map { short.line[$0] }, [d("1000"), d("1000"), d("400"), d("-250.50")])
    }

    func testALinkOpensTheQuestions() {
        XCTAssertEqual(DeepLinks.routeFor(host: "questions", segments: []), .questions)
    }
}
