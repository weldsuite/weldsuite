import XCTest
@testable import WeldPass

final class PassLogicTests: XCTestCase {
    private func vault(_ id: String, _ kind: PassVault.Kind, _ name: String, role: PassVault.Role? = .manager) -> PassVault {
        PassVault(id: id, kind: kind, name: name, role: role, itemCount: nil, memberCount: nil)
    }

    private func item(_ id: String, _ title: String, kind: PassItem.Kind = .login, subtitle: String? = nil, host: String? = nil, vaultID: String = "v1") -> PassItem {
        PassItem(
            id: id, vaultID: vaultID, kind: kind, title: title, subtitle: subtitle,
            url: host.map { "https://\($0)" }, host: host, hasTotp: false, updatedAt: "2026-01-01T00:00:00Z"
        )
    }

    func testPersonalVaultFirstThenSharedByName() {
        let sorted = PassLogic.sortVaults([vault("b", .shared, "beta"), vault("p", .personal, "Personal"), vault("a", .shared, "Alpha")])
        XCTAssertEqual(sorted.map(\.id), ["p", "a", "b"])
    }

    func testEveryWordMustMatch() {
        let items = [
            item("1", "GitHub", subtitle: "gert", host: "github.com"),
            item("2", "GitLab", subtitle: "ops", host: "gitlab.com"),
            item("3", "Visa", kind: .card, subtitle: "•••• 4242"),
        ]
        XCTAssertEqual(PassLogic.filterItems(items, query: "git gert").map(\.id), ["1"])
        XCTAssertEqual(PassLogic.filterItems(items, query: "  GIT ").map(\.id), ["1", "2"])
        XCTAssertEqual(PassLogic.filterItems(items, query: "", kind: .card).map(\.id), ["3"])
        XCTAssertEqual(PassLogic.filterItems(items, query: "", vaultID: "other").map(\.id), [])
    }

    func testItemsGroupedByVaultPersonalFirstWithoutEmptyGroups() {
        let vaults = [vault("b", .shared, "beta"), vault("p", .personal, "Personal"), vault("a", .shared, "Alpha")]
        let items = [item("1", "x", vaultID: "b"), item("2", "y", vaultID: "p"), item("3", "z", vaultID: "b")]
        let groups = PassLogic.groupByVault(items, vaults: vaults)
        XCTAssertEqual(groups.map { $0.vault?.id }, ["p", "b"])
        XCTAssertEqual(groups[1].items.map(\.id), ["1", "3"])
    }

    func testItemsOfAnUnknownVaultComeLast() {
        let groups = PassLogic.groupByVault(
            [item("1", "x", vaultID: "gone"), item("2", "y", vaultID: "p")],
            vaults: [vault("p", .personal, "Personal")]
        )
        XCTAssertEqual(groups.map { $0.vault?.id }, ["p", nil])
        XCTAssertEqual(groups[1].items.map(\.id), ["1"])
    }

    func testLoginListedUnderItsWorstIssueOnly() {
        func entry(_ id: String, _ issues: [PassHealthEntry.Issue]) -> PassHealthEntry {
            PassHealthEntry(item: item(id, id), issues: issues, reuseCount: 1)
        }
        let groups = PassLogic.groupByWorstIssue([
            entry("old", [.old]),
            entry("reused-and-old", [.old, .reused]),
            entry("weak", [.weak, .reused]),
        ])
        XCTAssertEqual(groups.map(\.issue), [.weak, .reused, .old])
        XCTAssertEqual(groups[0].entries.map(\.id), ["weak"])
        XCTAssertEqual(groups[1].entries.map(\.id), ["reused-and-old"])
        XCTAssertEqual(groups[2].entries.map(\.id), ["old"])
    }

    func testVaultRoles() {
        XCTAssertTrue(PassLogic.canEdit(vault("v", .shared, "x", role: .editor)))
        XCTAssertTrue(PassLogic.canEdit(vault("v", .shared, "x", role: .manager)))
        XCTAssertFalse(PassLogic.canEdit(vault("v", .shared, "x", role: .viewer)))
        XCTAssertTrue(PassLogic.isNonMemberView(vault("v", .shared, "x", role: nil)))
        XCTAssertFalse(PassLogic.isNonMemberView(nil))
    }

    func testTotpCodesSplitInTheMiddle() {
        XCTAssertEqual(PassLogic.formatTotpCode("123456"), "123 456")
        XCTAssertEqual(PassLogic.formatTotpCode("1234567"), "1234 567")
        XCTAssertEqual(PassLogic.formatTotpCode("123"), "123")
    }

    func testSecondsUntilRoundsUp() {
        let now = PassLogic.parseDate("2026-11-26T10:00:00Z")!
        XCTAssertEqual(PassLogic.secondsUntil("2026-11-26T10:00:30Z", now: now), 30)
        XCTAssertEqual(PassLogic.secondsUntil("2026-11-26T10:00:00.200Z", now: now), 1)
        XCTAssertEqual(PassLogic.secondsUntil("2026-11-26T09:59:00Z", now: now), 0)
        XCTAssertEqual(PassLogic.secondsUntil("soon", now: now), 0)
    }

    func testOnlyHttpLinksOpen() {
        XCTAssertEqual(PassLogic.safeHref("example.com/login")?.absoluteString, "https://example.com/login")
        XCTAssertNil(PassLogic.safeHref("javascript:alert(1)"))
        XCTAssertNil(PassLogic.safeHref("ftp://example.com"))
        XCTAssertNil(PassLogic.safeHref(""))
        XCTAssertNil(PassLogic.safeHref(nil))
    }

    func testCustomFieldActions() {
        XCTAssertEqual(PassLogic.customFieldHref(kind: "url", value: " example.com ")?.absoluteString, "https://example.com")
        XCTAssertNil(PassLogic.customFieldHref(kind: "url", value: "javascript:alert(1)"))
        XCTAssertEqual(PassLogic.customFieldHref(kind: "email", value: "me@example.com")?.absoluteString, "mailto:me@example.com")
        XCTAssertNil(PassLogic.customFieldHref(kind: "email", value: "not an email"))
        // Digits and a leading +, at least three digits.
        XCTAssertEqual(PassLogic.customFieldHref(kind: "phone", value: "+31 (0)6 1234")?.absoluteString, "tel:+31061234")
        XCTAssertEqual(PassLogic.customFieldHref(kind: "phone", value: "112")?.absoluteString, "tel:112")
        XCTAssertNil(PassLogic.customFieldHref(kind: "phone", value: "+12"))
        // Other kinds, a kind this build doesn't know and empty values have none.
        XCTAssertNil(PassLogic.customFieldHref(kind: "text", value: "example.com"))
        XCTAssertNil(PassLogic.customFieldHref(kind: "barcode", value: "example.com"))
        XCTAssertNil(PassLogic.customFieldHref(kind: "url", value: "  "))
    }

    func testRevealHintOnlyForTemplateItemsBeforeTheReveal() {
        var fromTemplate = item("1", "Box")
        fromTemplate.templateId = "server"
        XCTAssertTrue(PassLogic.showsCustomFieldsHint(fromTemplate, revealed: false))
        XCTAssertFalse(PassLogic.showsCustomFieldsHint(fromTemplate, revealed: true))
        XCTAssertFalse(PassLogic.showsCustomFieldsHint(item("2", "Plain"), revealed: false))
    }

    func testPasskeyHintOnlyForLoginsWithOneBeforeTheReveal() {
        var login = item("1", "Site")
        login.hasPasskey = true
        XCTAssertTrue(PassLogic.showsPasskeysHint(login, revealed: false))
        XCTAssertFalse(PassLogic.showsPasskeysHint(login, revealed: true))
        XCTAssertFalse(PassLogic.showsPasskeysHint(item("2", "No passkey"), revealed: false))
        var note = item("3", "Note", kind: .note)
        note.hasPasskey = true
        XCTAssertFalse(PassLogic.showsPasskeysHint(note, revealed: false))
    }

    func testPasskeyDatesShowAsDates() throws {
        let us = Locale(identifier: "en_US")
        let utc = try XCTUnwrap(TimeZone(identifier: "UTC"))
        XCTAssertEqual(PassLogic.formatPasskeyDate("2026-12-10T09:30:00.000Z", locale: us, timeZone: utc), "Dec 10, 2026")
        XCTAssertEqual(PassLogic.formatPasskeyDate("2026-12-10T09:30:00Z", locale: us, timeZone: utc), "Dec 10, 2026")
        // Not a timestamp: shown as it is.
        XCTAssertEqual(PassLogic.formatPasskeyDate("yesterday", locale: us, timeZone: utc), "yesterday")
    }

    func testCustomDatesShowAsDates() {
        let us = Locale(identifier: "en_US")
        XCTAssertEqual(PassLogic.formatCustomDate("2026-05-01", locale: us), "May 1, 2026")
        // Not a date: shown as it is.
        XCTAssertEqual(PassLogic.formatCustomDate("2026-13-01", locale: us), "2026-13-01")
        XCTAssertEqual(PassLogic.formatCustomDate("soon", locale: us), "soon")
        let date = PassCustomField(id: "d", label: "Expires", kind: "date", value: "2026-05-01")
        XCTAssertEqual(PassLogic.customFieldText(date, locale: us), "May 1, 2026")
        let text = PassCustomField(id: "t", label: "Note", kind: "text", value: "2026-05-01")
        XCTAssertEqual(PassLogic.customFieldText(text, locale: us), "2026-05-01")
    }

    func testPickedDaysRoundTripInTheirTimeZone() throws {
        for zone in ["America/Los_Angeles", "Pacific/Auckland", "UTC"] {
            let timeZone = try XCTUnwrap(TimeZone(identifier: zone))
            let day = try XCTUnwrap(PassLogic.parseCustomDate("2026-05-01", timeZone: timeZone))
            XCTAssertEqual(PassLogic.customDateString(day, timeZone: timeZone), "2026-05-01", zone)
        }
        XCTAssertNil(PassLogic.parseCustomDate("2026-5-1", timeZone: .current))
    }

    // MARK: - Company logos

    func testALogoIsMatchedOnTheSitesOwnDomain() {
        XCTAssertEqual(PassBrands.logo(host: "google.com"), "brand-google")
        XCTAssertEqual(PassBrands.logo(host: "accounts.Google.com"), "brand-google")
        // A look-alike never gets the real one's logo.
        XCTAssertNil(PassBrands.logo(host: "google.com.example"))
        XCTAssertNil(PassBrands.logo(host: "mygoogle.com"))
        XCTAssertNil(PassBrands.logo(host: ""))
        XCTAssertNil(PassBrands.logo(host: nil))
    }

    func testALetterHasTheCompanysColourOnItsOwnDomain() {
        XCTAssertEqual(PassBrands.color(host: "mijn.ING.nl"), 0xFF6200)
        XCTAssertEqual(PassBrands.color(host: "bol.com"), 0x0000A4)
        XCTAssertNil(PassBrands.logo(host: "bol.com"))
        // A look-alike never gets the real one's colour ("symbol.com" ends in "bol.com").
        XCTAssertNil(PassBrands.color(host: "symbol.com"))
        XCTAssertNil(PassBrands.color(host: "ing.nl.example"))
        XCTAssertNil(PassBrands.color(host: nil))
    }

    func testACardsLogoIsTheCompanyInItsTitle() {
        XCTAssertEqual(PassBrands.logo(cardTitle: "Mastercard zakelijk"), "brand-mastercard")
        XCTAssertNil(PassBrands.logo(cardTitle: "Bankpas"))
    }

    func testAWebsiteReadsWithoutItsSchemeOnTheItemsPage() {
        XCTAssertEqual(PassLogic.shortURL("https://www.bol.com/"), "bol.com")
        XCTAssertEqual(PassLogic.shortURL("HTTP://example.com/login"), "example.com/login")
        XCTAssertEqual(PassLogic.shortURL("192.168.1.1"), "192.168.1.1")
        XCTAssertEqual(PassLogic.shortURL(""), "")
    }
}
