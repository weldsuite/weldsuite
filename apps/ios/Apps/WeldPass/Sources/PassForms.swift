import Foundation

/// Every field of every item type, flat, so one form edits any of them. The
/// same shape as the platform's `ItemFormValues`
/// (`@weldsuite/app-api-client/schemas/weldpass-items`).
struct ItemFormValues: Equatable {
    var kind: PassItem.Kind
    var vaultID: String
    var title = ""
    var url = ""
    var username = ""
    var password = ""
    var totp = ""
    var notes = ""
    var content = ""
    var cardholder = ""
    var number = ""
    var expiry = ""
    var cvc = ""
    /// A login's Android apps. Carried through an edit: saving sends the
    /// whole item, so a field the form left out would be wiped.
    var apps: [String] = []
    /// The template the item was made from, as the web offers them. Only a
    /// new item sends it.
    var templateId: String?
    /// The item's own fields, in order: every type can have them.
    var customFields: [PassCustomField] = []

    init(kind: PassItem.Kind, vaultID: String) {
        self.kind = kind
        self.vaultID = vaultID
    }

    /// Prefill the form from a revealed item, for editing.
    init(item: PassItem, fields: PassFields) {
        self.init(kind: item.kind, vaultID: item.vaultID)
        title = item.title
        url = item.url ?? ""
        username = fields.username ?? ""
        password = fields.password ?? ""
        totp = fields.totp ?? ""
        notes = fields.notes ?? ""
        content = fields.content ?? ""
        cardholder = fields.cardholder ?? ""
        number = fields.number ?? ""
        expiry = fields.expiry ?? ""
        cvc = fields.cvc ?? ""
        apps = fields.apps
        templateId = item.templateId
        customFields = fields.customFields
    }
}

/// An item as the API takes it, before it's mapped to the generated type.
/// Only the fields of the item's type are set; `fields.customFields` always
/// goes, the whole list.
struct PassItemInput: Equatable {
    var kind: PassItem.Kind
    var title: String
    var url: String?
    var fields: PassFields
    /// Left out when nil: "none" on a create, "keep" on an edit.
    var templateId: String? = nil
}

/// What a new item is, as picked in the + menu. The server knows logins, notes
/// and cards: contact info and the documents are notes that start with fields
/// of their own.
enum NewItem: String, CaseIterable, Identifiable {
    case login, note, card, contact
    case idCard = "id-card"
    case driversLicense = "drivers-license"
    case passport
    case otherDocument = "other-document"

    /// What "Document" in the menu opens.
    static let documents: [NewItem] = [.idCard, .driversLicense, .passport, .otherDocument]

    var id: String { rawValue }

    var kind: PassItem.Kind {
        switch self {
        case .login: .login
        case .card: .card
        case .note, .contact, .idCard, .driversLicense, .passport, .otherDocument: .note
        }
    }

    /// The form it starts with.
    func values(vaultID: String) -> ItemFormValues {
        var values = ItemFormValues(kind: kind, vaultID: vaultID)
        values.customFields = fields
        if [.idCard, .driversLicense, .passport].contains(self) { values.templateId = Self.identityDocument }
        return values
    }

    /// The fields every kind can start an item with, and those of the web's
    /// templates. The form shows them as its own, without a menu to rename or remove them.
    static let ownFieldIDs = Set(allCases.flatMap(\.fields).map(\.id) + PassTemplates.all.flatMap(\.fields).map(\.id))

    /// The web's template for the same documents.
    private static let identityDocument = "identity_document"

    private var fields: [PassCustomField] {
        switch self {
        case .login, .note, .card: []
        case .contact: [
            PassCustomField(id: "full_name", label: PassStrings.builtInTemplatesIdentityDocumentFieldsFullName, kind: "text", value: ""),
            PassCustomField(id: "email", label: PassStrings.customFieldsKindsEmail, kind: "email", value: ""),
            PassCustomField(id: "phone", label: PassStrings.customFieldsKindsPhone, kind: "phone", value: ""),
            PassCustomField(id: "address", label: PassStrings.newItemAddress, kind: "multiline", value: ""),
        ]
        case .idCard, .driversLicense, .passport: Self.documentFields
        case .otherDocument: Self.documentFields.filter { ["document_number", "issued", "expires"].contains($0.id) }
        }
    }

    private static var documentFields: [PassCustomField] {
        (PassTemplates.all.first { $0.id == identityDocument }?.fields ?? [])
            .map { PassCustomField(id: $0.id, label: $0.label, kind: $0.kind, value: "") }
    }
}

enum Strength {
    case weak, fair, strong
}

/// What's wrong with a custom field, before saving.
enum CustomFieldProblem: Equatable {
    case labelRequired
    case labelTooLong
    case valueTooLong
    /// A `date` that isn't YYYY-MM-DD.
    case dateInvalid
}

enum PassForms {
    static let maxLoginApps = 20
    /// The server's limits (`itemInputSchema`), counted as the platform counts them: in UTF-16 units.
    static let maxCustomFields = 50
    static let maxCustomFieldLabel = 100
    static let maxCustomFieldValue = 10_000

    /// The whole item the API takes. Only the fields of the chosen type are
    /// sent, so a login never carries a stale card number; a login's apps are
    /// left out when there are none, so the sealed text stays as it was.
    /// The custom fields always go (labels trimmed); the template only on a
    /// new item, since an edit that leaves it out keeps the item's.
    static func input(from values: ItemFormValues, editing: Bool = false) -> PassItemInput {
        let title = values.title.trimmingCharacters(in: .whitespacesAndNewlines)
        var fields = PassFields(apps: [])
        fields.customFields = values.customFields.map { field in
            PassCustomField(
                id: field.id,
                label: field.label.trimmingCharacters(in: .whitespacesAndNewlines),
                kind: field.kind,
                value: field.value
            )
        }
        var input: PassItemInput
        switch values.kind {
        case .note:
            fields.content = values.content
            input = PassItemInput(kind: .note, title: title, url: nil, fields: fields)
        case .card:
            fields.cardholder = values.cardholder.trimmingCharacters(in: .whitespaces)
            fields.number = values.number.trimmingCharacters(in: .whitespaces)
            fields.expiry = values.expiry.trimmingCharacters(in: .whitespaces)
            fields.cvc = values.cvc.trimmingCharacters(in: .whitespaces)
            fields.notes = values.notes
            input = PassItemInput(kind: .card, title: title, url: nil, fields: fields)
        case .login:
            fields.username = values.username
            fields.password = values.password
            fields.totp = values.totp.trimmingCharacters(in: .whitespaces)
            fields.notes = values.notes
            fields.apps = values.apps
            let url = values.url.trimmingCharacters(in: .whitespaces)
            input = PassItemInput(kind: .login, title: title, url: url.isEmpty ? nil : url, fields: fields)
        }
        input.templateId = editing ? nil : values.templateId
        return input
    }

    // MARK: - Custom fields

    private static let fieldIDAlphabet = Array("abcdefghijklmnopqrstuvwxyz0123456789")

    /// A new field's id: eight random characters from a–z and 0–9 that no
    /// field of the item has. The platform's `newCustomFieldId`.
    static func newCustomFieldID<G: RandomNumberGenerator>(taken: [PassCustomField], using random: inout G) -> String {
        let used = Set(taken.map(\.id))
        while true {
            let id = String((0..<8).map { _ in fieldIDAlphabet.randomElement(using: &random)! })
            if !used.contains(id) { return id }
        }
    }

    static func newCustomFieldID(taken: [PassCustomField]) -> String {
        var random = SystemRandomNumberGenerator()
        return newCustomFieldID(taken: taken, using: &random)
    }

    /// The fields with an empty one added at the end; unchanged at the limit.
    static func addCustomField(to fields: [PassCustomField], kind: CustomFieldKind = .text) -> [PassCustomField] {
        guard fields.count < maxCustomFields else { return fields }
        return fields + [PassCustomField(id: newCustomFieldID(taken: fields), label: "", kind: kind.rawValue, value: "")]
    }

    /// The field `id` changed places with the one `offset` further (-1 is the one above it); unchanged past either end.
    static func moveCustomField(_ fields: [PassCustomField], id: String, by offset: Int) -> [PassCustomField] {
        guard let index = fields.firstIndex(where: { $0.id == id }), fields.indices.contains(index + offset) else { return fields }
        var moved = fields
        moved.swapAt(index, index + offset)
        return moved
    }

    /// What's wrong with a field, if anything: a label (trimmed) is required
    /// and at most 100 long, a value at most 10 000, and a date is empty or YYYY-MM-DD.
    static func problem(_ field: PassCustomField) -> CustomFieldProblem? {
        let label = field.label.trimmingCharacters(in: .whitespacesAndNewlines)
        if label.isEmpty { return .labelRequired }
        if label.utf16.count > maxCustomFieldLabel { return .labelTooLong }
        if field.value.utf16.count > maxCustomFieldValue { return .valueTooLong }
        if field.knownKind == .date, !field.value.isEmpty, !isCustomDate(field.value) { return .dateInvalid }
        return nil
    }

    /// Whether the fields can be saved: each one has no problem, and there are at most 50.
    static func customFieldsValid(_ fields: [PassCustomField]) -> Bool {
        fields.count <= maxCustomFields && fields.allSatisfy { problem($0) == nil }
    }

    /// `^\d{4}-\d{2}-\d{2}$`, ASCII digits only, as the server checks a date field.
    static func isCustomDate(_ value: String) -> Bool {
        value.range(of: "^[0-9]{4}-[0-9]{2}-[0-9]{2}$", options: .regularExpression) != nil
    }

    /// `text` cut to at most `limit` UTF-16 units, without splitting a character.
    static func clamp(_ text: String, to limit: Int) -> String {
        guard text.utf16.count > limit else { return text }
        var kept = ""
        var size = 0
        for character in text {
            size += character.utf16.count
            if size > limit { break }
            kept.append(character)
        }
        return kept
    }

    /// Package names typed into a box, one per line (commas and spaces work
    /// too), without blanks or repeats, in the order given.
    static func parseAppList(_ text: String) -> [String] {
        var seen: [String] = []
        for part in text.components(separatedBy: CharacterSet(charactersIn: ",;").union(.whitespacesAndNewlines)) {
            let app = part.trimmingCharacters(in: .whitespaces)
            if !app.isEmpty, !seen.contains(app) { seen.append(app) }
        }
        return seen
    }

    /// The entries that aren't Android package names, for the form's message.
    static func invalidApps(_ apps: [String]) -> [String] {
        apps.filter { $0.range(of: #"^[A-Za-z]\w*(\.[A-Za-z]\w*)+$"#, options: .regularExpression) == nil }
    }

    // MARK: - Strength

    /// The passwords attackers try first. Matched case-insensitively.
    private static let commonPasswords: Set<String> = [
        "123456", "1234567", "12345678", "123456789", "1234567890", "111111", "000000", "123123",
        "password", "password1", "password123", "passw0rd", "p@ssw0rd", "qwerty", "qwerty123",
        "qwertyuiop", "azerty", "abc123", "letmein", "welcome", "welcome1", "welcome123", "admin",
        "admin123", "administrator", "root", "iloveyou", "monkey", "dragon", "football", "baseball",
        "master", "sunshine", "princess", "login", "changeme", "secret", "trustno1", "superman",
        "batman", "starwars", "whatever", "hello123", "freedom", "shadow", "michael", "jennifer",
        "welkom", "welkom01", "welkom123", "wachtwoord", "geheim",
    ]

    /// A rough entropy estimate, in bits: length times the size of the
    /// character pool, except that characters which repeat or continue a run
    /// ("aaaa", "1234") add nothing. The platform's `passwordEntropyBits`.
    static func entropyBits(_ password: String) -> Double {
        guard !password.isEmpty, !commonPasswords.contains(password.lowercased()) else { return 0 }
        let units = Array(password.utf16)
        var pool = 0
        if units.contains(where: { (97...122).contains($0) }) { pool += 26 }
        if units.contains(where: { (65...90).contains($0) }) { pool += 26 }
        if units.contains(where: { (48...57).contains($0) }) { pool += 10 }
        if units.contains(where: { !(97...122).contains($0) && !(65...90).contains($0) && !(48...57).contains($0) }) { pool += 33 }
        var effectiveLength = 0
        for index in units.indices where index == 0 || abs(Int(units[index]) - Int(units[index - 1])) > 1 {
            effectiveLength += 1
        }
        return Double(effectiveLength) * log2(Double(pool))
    }

    static func strength(_ password: String) -> Strength {
        let bits = entropyBits(password)
        if bits < 45 { return .weak }
        if bits < 75 { return .fair }
        return .strong
    }

    // MARK: - Generator

    private static let lower = Array("abcdefghijkmnopqrstuvwxyz")
    private static let upper = Array("ABCDEFGHJKLMNPQRSTUVWXYZ")
    private static let digitSet = Array("23456789")
    private static let symbolSet = Array("!@#$%^&*-_=+?")

    /// A random password from the system's secure generator. Look-alike
    /// characters (l/1/I, O/0) are left out, so it can be read aloud or typed
    /// from a screen, and every chosen class of character appears at least
    /// once. The platform's `generatePassword`.
    static func generatePassword(length: Int = 20, uppercase: Bool = true, digits: Bool = true, symbols: Bool = true) -> String {
        var random = SystemRandomNumberGenerator()
        let size = min(max(length, 8), 128)
        var classes = [lower]
        if uppercase { classes.append(upper) }
        if digits { classes.append(digitSet) }
        if symbols { classes.append(symbolSet) }
        let all = classes.flatMap { $0 }
        var chars = classes.map { $0.randomElement(using: &random)! }
        while chars.count < size { chars.append(all.randomElement(using: &random)!) }
        // Fisher–Yates, so the guaranteed characters aren't always at the front.
        chars.shuffle(using: &random)
        return String(chars)
    }
}
