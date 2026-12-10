import WeldPassAPI
import XCTest
@testable import WeldPass

/// A seeded generator, so a random id can be made twice.
private struct SplitMix64: RandomNumberGenerator {
    var state: UInt64

    mutating func next() -> UInt64 {
        state &+= 0x9E37_79B9_7F4A_7C15
        var z = state
        z = (z ^ (z >> 30)) &* 0xBF58_476D_1CE4_E5B9
        z = (z ^ (z >> 27)) &* 0x94D0_49BB_1331_11EB
        return z ^ (z >> 31)
    }
}

final class PassFormsTests: XCTestCase {
    private let server = PassTemplate(
        id: "server",
        name: "Server",
        kind: .login,
        fields: [
            .init(id: "hostname", label: "Hostname", kind: "text"),
            .init(id: "port", label: "Port", kind: "text"),
        ],
        builtIn: true
    )

    private func field(_ id: String, label: String = "Label", kind: String = "text", value: String = "") -> PassCustomField {
        PassCustomField(id: id, label: label, kind: kind, value: value)
    }

    private func json(_ body: Components.Schemas.ItemInput) throws -> [String: Any] {
        try XCTUnwrap(JSONSerialization.jsonObject(with: JSONEncoder().encode(body)) as? [String: Any])
    }
    func testLoginSendsOnlyItsOwnFields() {
        var values = ItemFormValues(kind: .login, vaultID: "v1")
        values.title = "  GitHub "
        values.url = " "
        values.username = "gert"
        values.totp = " JBSW "
        values.number = "4242"
        values.content = "stale"
        let input = PassForms.input(from: values)
        XCTAssertEqual(input.kind, .login)
        XCTAssertEqual(input.title, "GitHub")
        XCTAssertNil(input.url)
        XCTAssertEqual(input.fields.username, "gert")
        XCTAssertEqual(input.fields.totp, "JBSW")
        XCTAssertNil(input.fields.number)
        XCTAssertNil(input.fields.content)
        XCTAssertEqual(input.fields.apps, [])
    }

    func testCardSendsItsCardFieldsAndNotes() {
        var values = ItemFormValues(kind: .card, vaultID: "v1")
        values.title = "Visa"
        values.number = " 4242 "
        values.username = "stale"
        let input = PassForms.input(from: values)
        XCTAssertEqual(input.fields.number, "4242")
        XCTAssertEqual(input.fields.notes, "")
        XCTAssertNil(input.fields.username)
        XCTAssertNil(input.url)
    }

    func testAppListsAreSplitAndChecked() {
        let apps = PassForms.parseAppList("com.example.app\n com.example.app, org.test;not a package")
        XCTAssertEqual(apps, ["com.example.app", "org.test", "not", "a", "package"])
        XCTAssertEqual(PassForms.invalidApps(apps), ["not", "a", "package"])
    }

    func testStrengthFollowsThePlatformThresholds() {
        XCTAssertEqual(PassForms.strength("password"), .weak)
        XCTAssertEqual(PassForms.strength("abcdefgh"), .weak)
        XCTAssertEqual(PassForms.entropyBits(""), 0)
        XCTAssertEqual(PassForms.strength("k7#Pq9!mZ2@wX4^v"), .strong)
    }

    func testGeneratedPasswordsHaveTheLengthAndEveryClass() {
        for _ in 0..<50 {
            let password = PassForms.generatePassword(length: 12)
            XCTAssertEqual(password.count, 12)
            XCTAssertTrue(password.contains { $0.isLowercase })
            XCTAssertTrue(password.contains { $0.isUppercase })
            XCTAssertTrue(password.contains { $0.isNumber })
            XCTAssertTrue(password.contains { !$0.isLetter && !$0.isNumber })
            XCTAssertFalse(password.contains { "l1IO0".contains($0) })
        }
        let plain = PassForms.generatePassword(length: 3, uppercase: false, digits: false, symbols: false)
        XCTAssertEqual(plain.count, 8)
        XCTAssertTrue(plain.allSatisfy { $0.isLowercase })
    }

    func testDefaultVaultForANewItem() {
        let personal = PassVault(id: "p", kind: .personal, name: "Personal", role: .manager, itemCount: nil, memberCount: nil)
        let shared = PassVault(id: "s", kind: .shared, name: "Team", role: .editor, itemCount: nil, memberCount: nil)
        let viewer = PassVault(id: "v", kind: .shared, name: "Read", role: .viewer, itemCount: nil, memberCount: nil)
        XCTAssertEqual(PassLogic.defaultCreateVaultID([shared, personal], selected: "s"), "s")
        XCTAssertEqual(PassLogic.defaultCreateVaultID([shared, personal], selected: "v"), "p")
        XCTAssertEqual(PassLogic.defaultCreateVaultID([viewer], selected: nil), nil)
    }

    // MARK: - Templates

    func testSwitchingTemplatesKeepsFilledFieldsAndAddsTheMissingOnes() {
        let current = [field("port", label: "Port", value: "22"), field("blank", value: "  "), field("own", value: "x")]
        let next = PassForms.switchTemplate(current, to: server)
        XCTAssertEqual(next.map(\.id), ["port", "own", "hostname"])
        XCTAssertEqual(next.first?.value, "22")
        XCTAssertEqual(next.last, field("hostname", label: "Hostname", value: ""))
    }

    func testNoTemplateKeepsOnlyFilledFields() {
        let current = [field("port", value: "22"), field("hostname")]
        XCTAssertEqual(PassForms.switchTemplate(current, to: nil).map(\.id), ["port"])
    }

    func testSwitchingTemplatesStopsAtFifty() {
        let filled = (0..<49).map { field("f\($0)", value: "x") }
        let next = PassForms.switchTemplate(filled, to: server)
        XCTAssertEqual(next.count, 50)
        XCTAssertEqual(next.last?.id, "hostname")
    }

    func testPickingATemplateSetsTheTypeAndTheTemplate() {
        var values = ItemFormValues(kind: .note, vaultID: "v1")
        values = PassForms.applyTemplate(server, to: values)
        XCTAssertEqual(values.kind, .login)
        XCTAssertEqual(values.templateId, "server")
        XCTAssertEqual(values.customFields.map(\.id), ["hostname", "port"])
        values.customFields[1].value = "22"
        // "No template" keeps the type and the fields that have a value.
        values = PassForms.applyTemplate(nil, to: values)
        XCTAssertEqual(values.kind, .login)
        XCTAssertNil(values.templateId)
        XCTAssertEqual(values.customFields.map(\.id), ["port"])
    }

    func testBuiltInTemplatesComeFromTheCatalog() {
        let builtIn = PassForms.builtInTemplates()
        XCTAssertEqual(builtIn.map(\.id), PassTemplates.all.map(\.id))
        XCTAssertTrue(builtIn.allSatisfy(\.builtIn))
        XCTAssertEqual(builtIn.first { $0.id == "card_pin" }?.kind, .card)
    }

    // MARK: - Custom fields

    func testNewFieldIdsAreEightLowercaseCharactersNotTaken() {
        var seeded = SplitMix64(state: 7)
        let first = PassForms.newCustomFieldID(taken: [], using: &seeded)
        XCTAssertNotNil(first.range(of: "^[a-z0-9]{8}$", options: .regularExpression))
        // The same generator again, with that id taken: it's skipped.
        var again = SplitMix64(state: 7)
        let second = PassForms.newCustomFieldID(taken: [field(first)], using: &again)
        XCTAssertNotEqual(second, first)
        XCTAssertNotNil(second.range(of: "^[a-z0-9]{8}$", options: .regularExpression))
    }

    func testAddingMovingAndTheLimit() {
        let added = PassForms.addCustomField(to: [field("a", value: "1")])
        XCTAssertEqual(added.count, 2)
        XCTAssertEqual(added.last?.kind, "text")
        XCTAssertEqual(added.last?.label, "")
        XCTAssertEqual(added.last?.value, "")
        let full = (0..<50).map { field("f\($0)") }
        XCTAssertEqual(PassForms.addCustomField(to: full), full)

        let fields = [field("a"), field("b"), field("c")]
        XCTAssertEqual(PassForms.moveCustomField(fields, id: "b", by: -1).map(\.id), ["b", "a", "c"])
        XCTAssertEqual(PassForms.moveCustomField(fields, id: "b", by: 1).map(\.id), ["a", "c", "b"])
        XCTAssertEqual(PassForms.moveCustomField(fields, id: "a", by: -1).map(\.id), ["a", "b", "c"])
        XCTAssertEqual(PassForms.moveCustomField(fields, id: "c", by: 1).map(\.id), ["a", "b", "c"])
    }

    func testCustomFieldValidation() {
        XCTAssertEqual(PassForms.problem(field("a", label: "  ")), .labelRequired)
        XCTAssertEqual(PassForms.problem(field("a", label: String(repeating: "x", count: 101))), .labelTooLong)
        XCTAssertNil(PassForms.problem(field("a", label: String(repeating: "x", count: 100))))
        XCTAssertEqual(PassForms.problem(field("a", value: String(repeating: "x", count: 10_001))), .valueTooLong)
        // A date is empty or YYYY-MM-DD.
        XCTAssertNil(PassForms.problem(field("a", kind: "date")))
        XCTAssertNil(PassForms.problem(field("a", kind: "date", value: "2026-05-01")))
        XCTAssertEqual(PassForms.problem(field("a", kind: "date", value: "1 May 2026")), .dateInvalid)
        XCTAssertEqual(PassForms.problem(field("a", kind: "date", value: "2026-5-1")), .dateInvalid)
        XCTAssertNil(PassForms.problem(field("a", kind: "text", value: "1 May 2026")))
        XCTAssertFalse(PassForms.customFieldsValid([field("a"), field("b", label: "")]))
        XCTAssertTrue(PassForms.customFieldsValid([]))
    }

    func testClampKeepsWholeCharacters() {
        XCTAssertEqual(PassForms.clamp("abc", to: 3), "abc")
        XCTAssertEqual(PassForms.clamp("abcd", to: 3), "abc")
        // The emoji is two UTF-16 units: it doesn't fit in the third.
        XCTAssertEqual(PassForms.clamp("ab😀", to: 3), "ab")
    }

    // MARK: - Request bodies

    func testCreateSendsTheTemplateAndTheFieldsWithTrimmedLabels() throws {
        var values = ItemFormValues(kind: .login, vaultID: "v1")
        values.title = "Box"
        values.templateId = "server"
        values.customFields = [field("hostname", label: "  Hostname ", value: "db1")]
        let body = PassStore.requestBody(PassForms.input(from: values))
        XCTAssertEqual(body.templateId, "server")
        XCTAssertEqual(body.customFields?.map(\.label), ["Hostname"])
        XCTAssertEqual(body.customFields?.map(\.value), ["db1"])
        let sent = try json(body)
        XCTAssertEqual(sent["templateId"] as? String, "server")
    }

    func testCreateWithoutATemplateLeavesItOut() throws {
        var values = ItemFormValues(kind: .note, vaultID: "v1")
        values.title = "Note"
        let sent = try json(PassStore.requestBody(PassForms.input(from: values)))
        XCTAssertNil(sent["templateId"])
        XCTAssertEqual((sent["customFields"] as? [Any])?.count, 0)
    }

    func testEditSendsTheFieldsAndNoTemplate() throws {
        var values = ItemFormValues(kind: .card, vaultID: "v1")
        values.title = "Visa"
        values.templateId = "card_pin"
        values.customFields = [field("pin", label: "PIN", kind: "hidden", value: "1234")]
        let body = PassStore.requestBody(PassForms.input(from: values, editing: true))
        XCTAssertNil(body.templateId)
        XCTAssertEqual(body.customFields?.map(\.id), ["pin"])
        let sent = try json(body)
        XCTAssertNil(sent["templateId"], "left out: the server keeps the item's template")
        XCTAssertEqual((sent["customFields"] as? [Any])?.count, 1)

        // Every field removed: an empty list, which removes them on the server.
        values.customFields = []
        let emptied = try json(PassStore.requestBody(PassForms.input(from: values, editing: true)))
        XCTAssertEqual((emptied["customFields"] as? [Any])?.count, 0)
    }

    func testEditingPrefillsTheCustomFieldsAndKeepsTheTemplate() {
        let item = PassItem(
            id: "i1", vaultID: "v1", kind: .note, title: "Key", subtitle: nil, url: nil, host: nil,
            hasTotp: false, updatedAt: "2026-01-01T00:00:00Z", templateId: "api_key"
        )
        var fields = PassFields(apps: [])
        fields.customFields = [field("secret", label: "Secret", kind: "hidden", value: "s3")]
        let values = ItemFormValues(item: item, fields: fields)
        XCTAssertEqual(values.templateId, "api_key")
        XCTAssertEqual(values.customFields, fields.customFields)
    }

    func testARevealReadsPasskeysAndAnOlderServerHasNone() throws {
        let item = #""id":"i1","vaultId":"v1","type":"login","title":"Site","subtitle":"me","url":null,"host":"example.com","hasTotp":false,"passwordChangedAt":null,"version":1,"createdBy":null,"updatedBy":null,"createdAt":"2026-01-01T00:00:00Z","updatedAt":"2026-01-01T00:00:00Z","fields":{"username":"me","password":"pw"}"#
        let passkey = #"{"id":"wpk_1","vaultId":"v1","itemId":"i1","credentialId":"q83vEjRWeJA","rpId":"example.com","userName":"me@example.com","userDisplayName":null,"createdAt":"2026-12-10T09:30:00.000Z","lastUsedAt":null}"#
        let withPasskeys = try JSONDecoder().decode(
            Components.Schemas.RevealedItem.self,
            from: Data("{\(item),\"hasPasskey\":true,\"customFields\":[],\"passkeys\":[\(passkey)]}".utf8)
        )
        XCTAssertTrue(PassStore.item(withPasskeys.value1).hasPasskey)
        let fields = PassStore.fields(withPasskeys.value2.fields, customFields: withPasskeys.value2.customFields, passkeys: withPasskeys.value2.passkeys)
        XCTAssertEqual(fields.passkeys, [
            PassPasskey(id: "wpk_1", rpId: "example.com", userName: "me@example.com", userDisplayName: nil, createdAt: "2026-12-10T09:30:00.000Z", lastUsedAt: nil),
        ])
        XCTAssertEqual(fields.password, "pw")

        // A server older than passkeys sends neither key.
        let older = try JSONDecoder().decode(Components.Schemas.RevealedItem.self, from: Data("{\(item)}".utf8))
        XCTAssertFalse(PassStore.item(older.value1).hasPasskey)
        XCTAssertEqual(PassStore.fields(older.value2.fields, customFields: older.value2.customFields, passkeys: older.value2.passkeys).passkeys, [])
    }

    func testAnUnknownKindGoesBackUnchanged() throws {
        let received = try JSONDecoder().decode(
            Components.Schemas.CustomField.self,
            from: Data(#"{"id":"b1","label":"Badge","kind":"barcode","value":"123"}"#.utf8)
        )
        let fields = PassStore.fields(Components.Schemas.ItemFields(), customFields: [received])
        XCTAssertEqual(fields.customFields.first?.kind, "barcode")
        XCTAssertEqual(fields.customFields.first?.knownKind, .text)
        // Missing from an answer: none.
        XCTAssertEqual(PassStore.fields(Components.Schemas.ItemFields()).customFields, [])

        var values = ItemFormValues(kind: .note, vaultID: "v1")
        values.title = "Badge"
        values.customFields = fields.customFields
        let body = PassStore.requestBody(PassForms.input(from: values, editing: true))
        XCTAssertEqual(body.customFields?.first?.kind, "barcode")
    }
}
