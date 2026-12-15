import XCTest
@testable import WeldMail

private func signature(
    _ id: String,
    name: String? = nil,
    content: String? = nil,
    isDefault: Bool = false,
    isPersonal: Bool = true,
    accountIDs: [String] = [],
    includeInReplies: Bool = true,
    includeInForwards: Bool = true,
    position: SignaturePosition = .above,
    isCompany: Bool = false
) -> MailSignature {
    MailSignature(
        id: id,
        name: name ?? id,
        content: content ?? "<p>\(id)</p>",
        isDefault: isDefault,
        isPersonal: isPersonal,
        accountIDs: accountIDs,
        includeInReplies: includeInReplies,
        includeInForwards: includeInForwards,
        position: position,
        isCompany: isCompany
    )
}

private func payload(text: String, html: String, quotedSuffix: String, signature: MailSignature?) -> SendPayload {
    MailLogic.sendPayload(
        to: ["a@b.com"], cc: [], bcc: [], subject: "S", text: text, html: html, quotedSuffix: quotedSuffix,
        attachments: [], idempotencyKey: nil, inReplyTo: nil, references: [], noSubject: "(No subject)",
        signature: signature
    )
}

final class SignaturesTests: XCTestCase {
    func testASignatureForSpecificPeopleBeatsTheCompanysAsTheServerPicks() {
        let company = signature("company", isDefault: true, isPersonal: false, isCompany: true)
        let team = signature("team", isDefault: true, isPersonal: false)
        XCTAssertEqual(Signatures.pickDefault([company, team], accountID: "acc_1", mode: .new)?.id, "team")
        XCTAssertEqual(Signatures.pickDefault([team, company], accountID: "acc_1", mode: .new)?.id, "team")
    }

    func testASignatureWithNoMailboxesIsForEveryMailbox() {
        XCTAssertTrue(Signatures.applies(signature("a"), to: "acc_1"))
        XCTAssertTrue(Signatures.applies(signature("a"), to: nil))
        XCTAssertTrue(Signatures.applies(signature("a", accountIDs: ["acc_1"]), to: "acc_1"))
        XCTAssertFalse(Signatures.applies(signature("a", accountIDs: ["acc_1"]), to: "acc_2"))
        XCTAssertFalse(Signatures.applies(signature("a", accountIDs: ["acc_1"]), to: nil))
    }

    func testThePickerOffersTheMailboxsSignaturesTheirOwnFirst() {
        let list = [
            signature("company", name: "Company", isPersonal: false),
            signature("other", name: "other box", accountIDs: ["acc_2"]),
            signature("b", name: "beta"),
            signature("a", name: "Alpha"),
        ]
        XCTAssertEqual(Signatures.forAccount(list, accountID: "acc_1").map(\.id), ["a", "b", "company"])
    }

    func testTheDefaultIsTheOwnMailboxSpecificOneFirst() {
        let list = [
            signature("shared-all", isDefault: true, isPersonal: false),
            signature("shared-box", isDefault: true, isPersonal: false, accountIDs: ["acc_1"]),
            signature("own-all", isDefault: true),
            signature("own-box", isDefault: true, accountIDs: ["acc_1"]),
            signature("not-default", accountIDs: ["acc_1"]),
        ]
        XCTAssertEqual(Signatures.pickDefault(list, accountID: "acc_1", mode: .new)?.id, "own-box")
        XCTAssertEqual(Signatures.pickDefault(list.filter { $0.id != "own-box" }, accountID: "acc_1", mode: .new)?.id, "own-all")
        XCTAssertEqual(Signatures.pickDefault(list.filter { !$0.isPersonal }, accountID: "acc_1", mode: .new)?.id, "shared-box")
        XCTAssertEqual(Signatures.pickDefault(list.filter { !$0.isPersonal }, accountID: "acc_2", mode: .new)?.id, "shared-all")
        XCTAssertNil(Signatures.pickDefault([signature("x")], accountID: "acc_1", mode: .new))
        XCTAssertNil(Signatures.pickDefault([], accountID: "acc_1", mode: .new))
    }

    func testRepliesAndForwardsOnlyGetASignatureThatAllowsThem() {
        let list = [
            signature("no-replies", isDefault: true, includeInReplies: false),
            signature("no-forwards", isDefault: true, isPersonal: false, includeInForwards: false),
        ]
        XCTAssertEqual(Signatures.pickDefault(list, accountID: "acc_1", mode: .new)?.id, "no-replies")
        XCTAssertEqual(Signatures.pickDefault(list, accountID: "acc_1", mode: .reply)?.id, "no-forwards")
        XCTAssertEqual(Signatures.pickDefault(list, accountID: "acc_1", mode: .forward)?.id, "no-replies")
        XCTAssertNil(Signatures.pickDefault(Array(list.prefix(1)), accountID: "acc_1", mode: .reply))
        XCTAssertEqual(SignatureMode(.replyAll), .reply)
        XCTAssertEqual(SignatureMode(.forward), .forward)
    }

    func testSwitchingMailboxKeepsAChoiceMadeByHand() {
        let one = signature("one", isDefault: true, accountIDs: ["acc_1"])
        let two = signature("two", isDefault: true, accountIDs: ["acc_2"])
        let everywhere = signature("everywhere")
        let list = [one, two, everywhere]
        // Not touched: the new mailbox's default.
        XCTAssertEqual(Signatures.afterAccountChange(one, chosenByHand: false, signatures: list, accountID: "acc_2", mode: .new), two)
        // Picked by hand and usable there too: kept.
        XCTAssertEqual(Signatures.afterAccountChange(everywhere, chosenByHand: true, signatures: list, accountID: "acc_2", mode: .new), everywhere)
        // "No signature" by hand: stays off.
        XCTAssertNil(Signatures.afterAccountChange(nil, chosenByHand: true, signatures: list, accountID: "acc_2", mode: .new))
        // Picked by hand but not for that mailbox: the mailbox's default.
        XCTAssertEqual(Signatures.afterAccountChange(one, chosenByHand: true, signatures: list, accountID: "acc_2", mode: .new), two)
    }

    func testSignatureHtmlReadsAsText() {
        XCTAssertEqual(
            Signatures.plainText("<p>Jane <b>Doe</b></p>\n  <p>Sales · Acme &amp; Co<br>&lt;jane@acme.com&gt;</p>"),
            "Jane Doe\nSales · Acme & Co\n<jane@acme.com>"
        )
        XCTAssertEqual(Signatures.plainText("<div>Line one</div><div><br></div><div>Line two</div>"), "Line one\n\nLine two")
        XCTAssertEqual(Signatures.plainText("<ul><li>one</li><li>two</li></ul>"), "- one\n- two")
        XCTAssertEqual(Signatures.plainText("<table><tr><td>Jane</td><td>Phone</td></tr></table>"), "Jane Phone")
        XCTAssertEqual(Signatures.plainText("a&nbsp;b&#160;c &#xE9;"), "a b c é")
        XCTAssertEqual(Signatures.plainText("&amp;lt; stays, &copy; too"), "&lt; stays, &copy; too")
        XCTAssertEqual(Signatures.plainText("<style>p { color: red }</style><!-- note --><p>Hi</p>"), "Hi")
        XCTAssertEqual(Signatures.plainText(""), "")
    }

    func testTheBlockIsMarkedAndSanitized() {
        let block = Signatures.blockHTML(signature("sig_\"1", content: "<p onclick=\"x()\">Jane</p><script>bad()</script>"))
        XCTAssertEqual(block, "<div data-weld-signature=\"sig_&quot;1\"><br><p>Jane</p></div>")
        XCTAssertEqual(Signatures.plainSuffix(signature("s", content: "<p>Jane</p>")), "\n\n-- \nJane")
    }

    func testADraftKeepsTheSignatureBlock() {
        let sig = signature("s", content: "<p>Jane</p>")
        let block = Signatures.blockHTML(sig)
        XCTAssertEqual(Signatures.draftBody(html: "<p>Hi</p>", text: "Hi", signature: nil).body, "<p>Hi</p>")
        XCTAssertFalse(Signatures.draftBody(html: "", text: "Hi", signature: nil).isHTML)
        XCTAssertEqual(Signatures.draftBody(html: "<p>Hi</p>", text: "Hi", signature: sig).body, "<p>Hi</p>\(block)")
        let fromText = Signatures.draftBody(html: "", text: "a <b>\nc", signature: sig)
        XCTAssertEqual(fromText.body, "a &lt;b&gt;<br>c\(block)")
        XCTAssertTrue(fromText.isHTML)
    }

    func testTheManageLinkOpensTheWebSettings() {
        XCTAssertEqual(
            Signatures.manageURL(serverOrigin: "https://app.weldsuite.eu/"),
            "https://app.weldsuite.eu/settings/apps/weldmail?tab=signatures"
        )
    }

    func testASentMailCarriesTheSignatureAboveTheQuote() {
        let sig = signature("s", content: "<p>Jane</p>")
        let sent = payload(text: "Hi", html: "<p>Hi</p>", quotedSuffix: "\n\nQUOTE", signature: sig)
        XCTAssertEqual(sent.htmlBody, "<p>Hi</p>\(Signatures.blockHTML(sig))<div><br><br>QUOTE</div>")
        XCTAssertEqual(sent.body, "Hi\n\n-- \nJane\n\nQUOTE")
    }

    func testABelowSignatureGoesUnderTheQuote() {
        let sig = signature("s", content: "<p>Jane</p>", position: .below)
        let sent = payload(text: "Hi", html: "<p>Hi</p>", quotedSuffix: "\n\nQUOTE", signature: sig)
        XCTAssertEqual(sent.htmlBody, "<p>Hi</p><div><br><br>QUOTE</div>\(Signatures.blockHTML(sig))")
        XCTAssertEqual(sent.body, "Hi\n\nQUOTE\n\n-- \nJane")

        // Nothing quoted: below is the same as above.
        let fresh = payload(text: "Hi", html: "<p>Hi</p>", quotedSuffix: "", signature: sig)
        XCTAssertEqual(fresh.htmlBody, "<p>Hi</p>\(Signatures.blockHTML(sig))")
        XCTAssertEqual(fresh.body, "Hi\n\n-- \nJane")
    }

    func testASignatureOnlyMailIsStillEmptyAndSendsJustTheSignature() {
        let sig = signature("s", content: "<p>Jane</p>")
        XCTAssertTrue(MailLogic.hasNoBody(text: "", quotedSuffix: "", attachmentCount: 0))
        let sent = payload(text: "", html: "", quotedSuffix: "", signature: sig)
        XCTAssertEqual(sent.htmlBody, Signatures.blockHTML(sig))
        XCTAssertEqual(sent.body, "-- \nJane")
    }

    func testWithoutASignatureTheBodyIsAsBefore() {
        let sent = payload(text: "Hi", html: "<p>Hi</p>", quotedSuffix: "", signature: nil)
        XCTAssertEqual(sent.htmlBody, "<p>Hi</p>")
        XCTAssertNil(sent.body)
    }
}
