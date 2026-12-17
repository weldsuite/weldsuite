import SwiftUI
import UIKit
import WeldCore
import WeldUI

// The Details tab of a company or person: `ui/RecordDetails.kt` in the Android
// app (the Expo app's `record-details.tsx`): the record as the screen reads
// it, the edit form, its save payload, and the read-only and edit views.

/// A company's or person's text fields, with their form tags and validation keys.
enum RecordTextField: CaseIterable, Hashable, Sendable {
    case name
    case firstName
    case lastName
    case jobTitle
    case department
    case website
    case linkedinUrl
    case email
    case phone
    case mobile
    case industry
    case vatNumber
    case registrationNumber
    case employeeCount
    case description
    case notes

    var tag: String {
        switch self {
        case .name: return "field-name"
        case .firstName: return "field-first-name"
        case .lastName: return "field-last-name"
        case .jobTitle: return "field-job-title"
        case .department: return "field-department"
        case .website: return "field-website"
        case .linkedinUrl: return "field-linkedin-url"
        case .email: return "field-email"
        case .phone: return "field-phone"
        case .mobile: return "field-mobile"
        case .industry: return "field-industry"
        case .vatNumber: return "field-vat-number"
        case .registrationNumber: return "field-registration-number"
        case .employeeCount: return "field-employee-count"
        case .description: return "field-description"
        case .notes: return "field-notes"
        }
    }

    /// The key the validation (and a server's field error) uses; nil for a field nothing checks.
    var errorKey: String? {
        switch self {
        case .name: return "name"
        case .firstName: return "firstName"
        case .website: return "website"
        case .email: return "email"
        case .employeeCount: return "employeeCount"
        default: return nil
        }
    }
}

/// The pickers the Details form opens.
enum RecordDetailsPicker: String, Identifiable, Hashable {
    case owner
    case manager
    case status
    case lifecycle
    case language

    var id: String { rawValue }
}

/// A company or a person as the record screen reads it: one shape for both.
struct RecordModel: Hashable, Sendable {
    let kind: RecordKind
    let id: String
    let name: String
    let text: [RecordTextField: String]
    let ownerId: String?
    let accountManagerId: String?
    let status: String?
    let lifecycleStage: String?
    let language: String?
    let tags: [String]
    let address: Address?
    let isLead: Bool
    let isSupplier: Bool
    let customFields: CustomFieldValues
    let archivedAt: String?
    let createdAt: String
    let updatedAt: String

    func text(_ field: RecordTextField) -> String {
        text[field] ?? ""
    }

    var email: String { text(.email) }

    /// The number the call button dials: the phone, else the mobile.
    var callNumber: String {
        let phone = text(.phone)
        return phone.trimmed.isEmpty ? text(.mobile) : phone
    }

    var ref: RecordRef { RecordRef(kind: kind, id: id, name: name) }

    static func of(_ company: CompanyRecord) -> RecordModel {
        RecordModel(
            kind: .company,
            id: company.id,
            name: company.name,
            text: [
                .name: company.name,
                .website: company.website ?? "",
                .email: company.email,
                .phone: company.phone ?? "",
                .mobile: company.mobile ?? "",
                .industry: company.industry ?? "",
                .vatNumber: company.vatNumber ?? "",
                .registrationNumber: company.registrationNumber ?? "",
                .employeeCount: company.employeeCount ?? "",
                .description: company.description ?? "",
            ],
            ownerId: company.ownerId,
            accountManagerId: company.accountManagerId,
            status: company.status,
            lifecycleStage: company.lifecycleStage,
            language: company.language,
            tags: company.tags,
            address: company.address,
            isLead: company.isLead,
            isSupplier: company.isSupplier,
            customFields: company.customFields,
            archivedAt: company.archivedAt,
            createdAt: company.createdAt,
            updatedAt: company.updatedAt
        )
    }

    static func of(_ person: PersonRecord) -> RecordModel {
        RecordModel(
            kind: .person,
            id: person.id,
            name: person.name,
            text: [
                .firstName: person.firstName ?? "",
                .lastName: person.lastName ?? "",
                .jobTitle: person.jobTitle ?? "",
                .department: person.department ?? "",
                .email: person.email,
                .phone: person.phone ?? "",
                .mobile: person.mobile ?? "",
                .linkedinUrl: person.linkedinUrl ?? "",
                .notes: person.notes ?? "",
            ],
            ownerId: person.ownerId,
            accountManagerId: person.accountManagerId,
            status: person.status,
            lifecycleStage: person.lifecycleStage,
            language: person.language,
            tags: person.tags,
            address: person.address,
            isLead: person.isLead,
            isSupplier: person.isSupplier,
            customFields: person.customFields,
            archivedAt: person.archivedAt,
            createdAt: person.createdAt,
            updatedAt: person.updatedAt
        )
    }
}

/// What the Details form edits (custom fields live in a `CustomFieldEdits` beside it).
struct RecordForm: Hashable, Sendable {
    var text: [RecordTextField: String]
    var ownerId: String?
    var accountManagerId: String?
    var status: String
    var lifecycleStage: String?
    var language: String
    var tags: [String]
    var address: Address
    var isLead: Bool
    var isSupplier: Bool

    func text(_ field: RecordTextField) -> String {
        text[field] ?? ""
    }

    func with(_ field: RecordTextField, _ value: String) -> RecordForm {
        var copy = self
        copy.text[field] = value
        return copy
    }

    static func of(_ record: RecordModel) -> RecordForm {
        RecordForm(
            text: record.text,
            ownerId: record.ownerId,
            accountManagerId: record.accountManagerId,
            status: record.status ?? "",
            lifecycleStage: record.lifecycleStage,
            language: record.language ?? "",
            tags: record.tags,
            address: record.address ?? Address(),
            isLead: record.isLead,
            isSupplier: record.isSupplier
        )
    }
}

/// The same checks the API makes, so a save isn't refused for something the form can see.
func validateRecordForm(_ kind: RecordKind, _ form: RecordForm) -> [String: FieldError] {
    if kind == .company {
        return CRMLogic.validateCompanyDetails(
            name: form.text(.name),
            email: form.text(.email),
            website: form.text(.website),
            employees: form.text(.employeeCount)
        )
    }
    return CRMLogic.validatePerson(firstName: form.text(.firstName), lastName: form.text(.lastName), email: form.text(.email))
}

/// The address to send: the form's, null to clear a stored one, or nothing.
private func addressChange(_ form: RecordForm, _ record: RecordModel) -> Change<Address>? {
    if !form.address.isEmpty { return Change(form.address) }
    if record.address != nil { return Change(nil) }
    return nil
}

/// Only a changed stage: the API checks it against the current list, and a legacy value on the row would fail every other save.
private func lifecycleChange(_ form: RecordForm, _ record: RecordModel) -> Change<String>? {
    form.lifecycleStage == record.lifecycleStage ? nil : Change(form.lifecycleStage)
}

/// The API takes no null language: a cleared one is saved as an empty string.
private func languageToSave(_ form: RecordForm, _ record: RecordModel) -> String? {
    if !form.language.isEmpty { return form.language }
    return record.language != nil ? "" : nil
}

/// Everything the form edits, as a company update. `customFields` is the whole
/// merged map (the API replaces the stored set), nil when the definitions
/// didn't load, so a failed load can't wipe the values.
func companyInput(_ form: RecordForm, _ record: RecordModel, _ customFields: CustomFieldValues?) -> CompanyInput {
    CompanyInput(
        name: form.text(.name),
        industry: form.text(.industry),
        website: form.text(.website),
        email: form.text(.email),
        phone: form.text(.phone),
        mobile: form.text(.mobile),
        description: form.text(.description),
        status: form.status.isEmpty ? nil : form.status,
        lifecycleStage: lifecycleChange(form, record),
        ownerId: form.ownerId.map { Change($0) },
        accountManagerId: Change(form.accountManagerId),
        tags: form.tags,
        vatNumber: form.text(.vatNumber),
        registrationNumber: form.text(.registrationNumber),
        employeeCount: form.text(.employeeCount),
        language: languageToSave(form, record),
        address: addressChange(form, record),
        isLead: form.isLead,
        isSupplier: form.isSupplier,
        customFields: customFields
    )
}

/// Everything the form edits, as a person update (see `companyInput`).
func personInput(_ form: RecordForm, _ record: RecordModel, _ customFields: CustomFieldValues?) -> PersonInput {
    PersonInput(
        firstName: form.text(.firstName),
        lastName: form.text(.lastName),
        jobTitle: form.text(.jobTitle),
        department: form.text(.department),
        email: form.text(.email),
        phone: form.text(.phone),
        mobile: form.text(.mobile),
        notes: form.text(.notes),
        status: form.status.isEmpty ? nil : form.status,
        lifecycleStage: lifecycleChange(form, record),
        ownerId: form.ownerId.map { Change($0) },
        accountManagerId: Change(form.accountManagerId),
        tags: form.tags,
        language: languageToSave(form, record),
        linkedinUrl: form.text(.linkedinUrl),
        address: addressChange(form, record),
        isLead: form.isLead,
        isSupplier: form.isSupplier,
        customFields: customFields
    )
}

/// The links that open the phone's dialer, mail app, browser or a file
/// (`RecordIntents` in the Android app). Pass them to `openURL`; nothing
/// happens when no app can open one.
enum RecordLinks {
    static func dial(_ number: String) -> URL? {
        let digits = number.trimmed.filter { ($0.isASCII && $0.isNumber) || "+*#,;".contains($0) }
        guard !digits.isEmpty else { return nil }
        return URL(string: "tel:\(digits)")
    }

    static func email(_ address: String) -> URL? {
        let text = address.trimmed
        guard !text.isEmpty else { return nil }
        var parts = URLComponents()
        parts.scheme = "mailto"
        parts.path = text
        return parts.url
    }

    /// A website as typed (`acme.com`) gets `https://` in front.
    static func web(_ url: String) -> URL? {
        let text = url.trimmed
        guard !text.isEmpty else { return nil }
        let full = text.range(of: "^https?://", options: [.regularExpression, .caseInsensitive]) != nil ? text : "https://\(text)"
        return view(full)
    }

    static func view(_ url: String) -> URL? {
        URL(string: url.trimmed)
    }
}

// MARK: - Labels

func recordFieldLabel(_ field: RecordTextField, _ kind: RecordKind) -> String {
    let company = kind == .company
    switch field {
    case .name: return CRMStrings.companyName
    case .firstName: return CRMStrings.personFirstName
    case .lastName: return CRMStrings.personLastName
    case .jobTitle: return CRMStrings.personJobTitle
    case .department: return CRMStrings.recordsDepartment
    case .website: return CRMStrings.companyWebsite
    case .linkedinUrl: return CRMStrings.recordsLinkedin
    case .email: return company ? CRMStrings.companyEmail : CRMStrings.personEmail
    case .phone: return company ? CRMStrings.companyPhone : CRMStrings.personPhone
    case .mobile: return CRMStrings.personMobile
    case .industry: return CRMStrings.companyIndustry
    case .vatNumber: return CRMStrings.recordsVatNumber
    case .registrationNumber: return CRMStrings.recordsRegistrationNumber
    case .employeeCount: return CRMStrings.recordsEmployees
    case .description: return CRMStrings.companyDescription
    case .notes: return CRMStrings.personNotes
    }
}

/// A status's label: the option's, else the built-in one's; empty for none.
func recordStatusLabel(_ value: String?, _ options: [SheetOption]) -> String {
    guard let value, !value.isEmpty else { return "" }
    return options.first { $0.value == value }?.label ?? builtInStatusLabel(value)
}

/// A member's name, "Unknown" for one who left; empty for none.
func recordMemberLabel(_ userId: String?, _ members: [Member]?) -> String {
    guard let userId, !userId.isEmpty else { return "" }
    return members?.first { $0.userId == userId }?.name ?? CRMStrings.commonUnknown
}

/// A group's title on the Details tab.
struct RecordSectionTitle: View {
    let text: String

    init(_ text: String) {
        self.text = text
    }

    var body: some View {
        Text(text)
            .font(.inter(.subheadline, weight: .semibold))
            .foregroundStyle(Tokens.Palette.foreground)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.top, Tokens.Spacing.s)
            .padding(.bottom, Tokens.Spacing.xs)
            .accessibilityAddTraits(.isHeader)
    }
}

// MARK: - Read-only

/// Every field of the record, in the platform's order: contact, details,
/// about, custom fields, dates. One list row.
struct RecordDetailsView: View {
    let record: RecordModel
    let defs: [CustomFieldDefinition]?
    let members: [Member]?
    let statusOptions: [SheetOption]

    @Environment(\.openURL) private var openURL

    private var company: Bool { record.kind == .company }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            RecordSectionTitle(CRMStrings.recordsContact)
            let email = record.email
            DetailRow(
                recordFieldLabel(.email, record.kind),
                value: email,
                tag: "detail-email",
                onClick: email.trimmed.isEmpty ? nil : { open(RecordLinks.email(email)) }
            )
            let phone = record.text(.phone)
            DetailRow(
                recordFieldLabel(.phone, record.kind),
                value: phone,
                tag: "detail-phone",
                onClick: phone.trimmed.isEmpty ? nil : { open(RecordLinks.dial(phone)) }
            )
            let mobile = record.text(.mobile)
            DetailRow(
                recordFieldLabel(.mobile, record.kind),
                value: mobile,
                tag: "detail-mobile",
                onClick: mobile.trimmed.isEmpty ? nil : { open(RecordLinks.dial(mobile)) }
            )
            let webField: RecordTextField = company ? .website : .linkedinUrl
            let web = record.text(webField)
            DetailRow(
                recordFieldLabel(webField, record.kind),
                value: web,
                tag: company ? "detail-website" : "detail-linkedin-url",
                onClick: web.trimmed.isEmpty ? nil : { open(RecordLinks.web(web)) }
            )

            Spacer().frame(height: 20)
            RecordSectionTitle(CRMStrings.recordsDetails)
            if !company {
                DetailRow(recordFieldLabel(.jobTitle, record.kind), value: record.text(.jobTitle), tag: "detail-job-title")
                DetailRow(recordFieldLabel(.department, record.kind), value: record.text(.department), tag: "detail-department")
            } else {
                DetailRow(recordFieldLabel(.industry, record.kind), value: record.text(.industry), tag: "detail-industry")
            }
            DetailRow(CRMStrings.recordsOwner, value: recordMemberLabel(record.ownerId, members), tag: "detail-owner")
            DetailRow(CRMStrings.recordsManager, value: recordMemberLabel(record.accountManagerId, members), tag: "detail-account-manager")
            DetailRow(
                company ? CRMStrings.companyStatus : CRMStrings.personStatus,
                value: recordStatusLabel(record.status, statusOptions),
                tag: "detail-status"
            )
            DetailRow(CRMStrings.recordsLifecycleStage, value: lifecycleLabel(record.lifecycleStage), tag: "detail-lifecycle-stage")
            DetailRow(CRMStrings.recordsLanguage, value: CRMLogic.languageName(record.language), tag: "detail-language")
            DetailRow(CRMStrings.recordsTags, value: record.tags.joined(separator: ", "), tag: "detail-tags")
            if company {
                DetailRow(recordFieldLabel(.vatNumber, record.kind), value: record.text(.vatNumber), tag: "detail-vat-number")
                DetailRow(recordFieldLabel(.registrationNumber, record.kind), value: record.text(.registrationNumber), tag: "detail-registration-number")
                DetailRow(recordFieldLabel(.employeeCount, record.kind), value: record.text(.employeeCount), tag: "detail-employee-count")
            }
            DetailRow(CRMStrings.recordsFlags, value: flags.joined(separator: ", "), tag: "detail-flags")
            DetailRow(CRMStrings.recordsAddress, value: CRMLogic.formatAddress(record.address), tag: "detail-address")

            let aboutField: RecordTextField = company ? .description : .notes
            let about = record.text(aboutField)
            if !about.trimmed.isEmpty {
                Spacer().frame(height: 20)
                RecordSectionTitle(recordFieldLabel(aboutField, record.kind))
                Text(about)
                    .font(.inter(.subheadline))
                    .foregroundStyle(Tokens.Palette.foreground)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.vertical, Tokens.Spacing.xs)
            }

            if let defs, !defs.isEmpty {
                Spacer().frame(height: 20)
                RecordSectionTitle(CRMStrings.recordsCustomFields)
                CustomFieldsView(defs: defs, values: record.customFields, members: members)
            }

            Spacer().frame(height: 20)
            DetailRow(
                company ? CRMStrings.companyCreated : CRMStrings.personCreated,
                value: timestampDay(record.createdAt),
                tag: "detail-created"
            )
            DetailRow(
                company ? CRMStrings.companyLastUpdated : CRMStrings.personLastUpdated,
                value: timestampDay(record.updatedAt),
                tag: "detail-updated"
            )
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private var flags: [String] {
        var flags: [String] = []
        if record.isLead { flags.append(CRMStrings.recordsIsLead) }
        if record.isSupplier { flags.append(CRMStrings.recordsIsSupplier) }
        return flags
    }

    private func open(_ url: URL?) {
        if let url { openURL(url) }
    }
}

// MARK: - Object panel

/// The Details tab as the platform's object panel has it (`company-panel.tsx`,
/// `person-panel.tsx`): one `PropertyRow` per field in the panel's order, a
/// Lucide icon and the label in a 120-point column, the value beside it, an
/// empty one as the muted "Set …" placeholder. A link opens (mail, phone,
/// website); any other row opens the edit form (`onEdit`), where the platform
/// edits the value in place.
struct RecordPropertiesView: View {
    let record: RecordModel
    let defs: [CustomFieldDefinition]?
    let members: [Member]?
    let statusOptions: [SheetOption]
    let onEdit: () -> Void

    @Environment(\.openURL) private var openURL

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            if record.kind == .company {
                companyRows
            } else {
                personRows
            }
            if let defs {
                ForEach(defs) { def in
                    let shown = customValueText(def, record.customFields[def.slug], members: members)
                    let text = shown == CRMStrings.commonDash ? "" : shown
                    PropertyRow(icon: "lucide-file-text", label: def.name, tag: "custom-\(def.slug)", onTap: onEdit) {
                        valueText(text, label: def.name)
                    }
                }
            }
        }
        .padding(.horizontal, Tokens.Spacing.l)
        .padding(.vertical, Tokens.Spacing.l)
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    @ViewBuilder
    private var companyRows: some View {
        linkRow("lucide-globe", CRMStrings.recordsPanelWebsite, record.text(.website), tag: "detail-website") { RecordLinks.web($0) }
        textRow("lucide-bookmark", CRMStrings.recordsPanelName, record.text(.name), tag: "detail-name")
        linkRow("lucide-mail", CRMStrings.recordsPanelEmail, record.email, tag: "detail-email") { RecordLinks.email($0) }
        linkRow("lucide-phone", CRMStrings.recordsPanelPhone, record.text(.phone), tag: "detail-phone") { RecordLinks.dial($0) }
        linkRow("lucide-phone", CRMStrings.recordsPanelMobile, record.text(.mobile), tag: "detail-mobile") { RecordLinks.dial($0) }
        memberRow("lucide-user", CRMStrings.recordsPanelOwner, record.ownerId, tag: "detail-owner")
        memberRow("lucide-briefcase", CRMStrings.recordsPanelManager, record.accountManagerId, tag: "detail-account-manager")
        tagsRow
        textRow("lucide-building", CRMStrings.recordsPanelIndustry, record.text(.industry), tag: "detail-industry")
        statusRow
        textRow("lucide-receipt", CRMStrings.recordsPanelVat, record.text(.vatNumber), tag: "detail-vat-number")
        textRow("lucide-diamond", CRMStrings.recordsPanelRegistrationNumber, record.text(.registrationNumber), tag: "detail-registration-number")
        textRow("lucide-users", CRMStrings.recordsPanelEmployees, record.text(.employeeCount), tag: "detail-employee-count")
        textRow("lucide-smile", CRMStrings.recordsPanelLifecycle, record.lifecycleStage == nil ? "" : lifecycleLabel(record.lifecycleStage), tag: "detail-lifecycle-stage")
        textRow("lucide-languages", CRMStrings.recordsPanelLanguage, CRMLogic.languageName(record.language), tag: "detail-language")
        textRow("lucide-map-pin", CRMStrings.recordsPanelAddress, CRMLogic.formatAddress(record.address), tag: "detail-address")
    }

    @ViewBuilder
    private var personRows: some View {
        textRow("lucide-bookmark", CRMStrings.recordsPanelFirstName, record.text(.firstName), tag: "detail-first-name")
        textRow("lucide-bookmark", CRMStrings.recordsPanelLastName, record.text(.lastName), tag: "detail-last-name")
        textRow("lucide-briefcase", CRMStrings.recordsPanelTitle, record.text(.jobTitle), tag: "detail-job-title")
        textRow("lucide-briefcase", CRMStrings.recordsPanelDepartment, record.text(.department), tag: "detail-department")
        textRow("lucide-sticky-note", CRMStrings.recordsPanelNotes, record.text(.notes), tag: "detail-notes")
        linkRow("lucide-mail", CRMStrings.recordsPanelEmail, record.email, tag: "detail-email") { RecordLinks.email($0) }
        linkRow("lucide-phone", CRMStrings.recordsPanelPhone, record.text(.phone), tag: "detail-phone") { RecordLinks.dial($0) }
        linkRow("lucide-phone", CRMStrings.recordsPanelMobile, record.text(.mobile), tag: "detail-mobile") { RecordLinks.dial($0) }
        memberRow("lucide-user", CRMStrings.recordsPanelOwner, record.ownerId, tag: "detail-owner")
        memberRow("lucide-briefcase", CRMStrings.recordsPanelManager, record.accountManagerId, tag: "detail-account-manager")
        tagsRow
        statusRow
        textRow("lucide-smile", CRMStrings.recordsPanelLifecycle, record.lifecycleStage == nil ? "" : lifecycleLabel(record.lifecycleStage), tag: "detail-lifecycle-stage")
        textRow("lucide-languages", CRMStrings.recordsPanelLanguage, CRMLogic.languageName(record.language), tag: "detail-language")
        linkRow("lucide-external-link", CRMStrings.recordsPanelLinkedin, record.text(.linkedinUrl), tag: "detail-linkedin-url") { RecordLinks.web($0) }
        textRow("lucide-map-pin", CRMStrings.recordsPanelAddress, CRMLogic.formatAddress(record.address), tag: "detail-address")
    }

    private func textRow(_ icon: String, _ label: String, _ value: String, tag: String) -> some View {
        PropertyRow(icon: icon, label: label, tag: tag, onTap: onEdit) {
            valueText(value, label: label)
        }
    }

    /// Email, phone and website: the value opens it, as the platform's link does; empty, the row edits.
    private func linkRow(_ icon: String, _ label: String, _ value: String, tag: String, url: @escaping (String) -> URL?) -> some View {
        let link = value.trimmed.isEmpty ? nil : url(value)
        return PropertyRow(icon: icon, label: label, tag: tag, onTap: link.map { target in { openURL(target) } } ?? onEdit) {
            valueText(value, label: label, link: link != nil)
        }
    }

    private func memberRow(_ icon: String, _ label: String, _ userId: String?, tag: String) -> some View {
        let name = recordMemberLabel(userId, members)
        return PropertyRow(icon: icon, label: label, tag: tag, onTap: onEdit) {
            if name.isEmpty {
                placeholder(label)
            } else {
                HStack(spacing: 6) {
                    TableAvatar(initials: AvatarView.initials(of: name), size: 18)
                    Text(name)
                        .font(.inter(size: 14))
                        .foregroundStyle(Tokens.Palette.foreground)
                        .lineLimit(1)
                }
            }
        }
    }

    private var tagsRow: some View {
        PropertyRow(icon: "lucide-tag", label: CRMStrings.recordsPanelTags, tag: "detail-tags", onTap: onEdit) {
            if record.tags.isEmpty {
                placeholder(CRMStrings.recordsPanelTags)
            } else {
                FlowTags(tags: record.tags)
            }
        }
    }

    private var statusRow: some View {
        PropertyRow(icon: "lucide-flag", label: CRMStrings.recordsPanelStatus, tag: "detail-status", onTap: onEdit) {
            if let status = record.status, !status.isEmpty {
                TableStatusChip(status: status, label: recordStatusLabel(status, statusOptions))
            } else {
                placeholder(CRMStrings.recordsPanelStatus)
            }
        }
    }

    @ViewBuilder
    private func valueText(_ value: String, label: String, link: Bool = false) -> some View {
        if value.trimmed.isEmpty {
            placeholder(label)
        } else {
            Text(value)
                .font(.inter(size: 14))
                .foregroundStyle(link ? Tokens.Palette.primary : Tokens.Palette.foreground)
                .fixedSize(horizontal: false, vertical: true)
        }
    }

    private func placeholder(_ label: String) -> some View {
        Text(CRMStrings.recordsPanelSetField(label: label))
            .font(.inter(size: 14))
            .foregroundStyle(Tokens.Palette.mutedForeground.opacity(0.7))
            .lineLimit(1)
    }
}

/// One row of the panel: `[icon label | value]`, 120 points for the label,
/// at least 32 high; the whole row is the tap target.
struct PropertyRow<Value: View>: View {
    let icon: String
    let label: String
    let tag: String
    let onTap: () -> Void
    @ViewBuilder let value: () -> Value

    var body: some View {
        Button(action: onTap) {
            HStack(alignment: .center, spacing: 8) {
                HStack(spacing: 8) {
                    LucideIcon(icon)
                        .font(.system(size: 16))
                        .frame(width: 16, height: 16)
                    Text(label)
                        .font(.inter(size: 14))
                        .lineLimit(1)
                }
                .foregroundStyle(Tokens.Palette.mutedForeground)
                .frame(width: 120, alignment: .leading)
                value()
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            .frame(minHeight: 32)
            .contentShape(Rectangle())
        }
        .buttonStyle(PropertyRowStyle())
        .accessibilityElement(children: .combine)
        .tagged(tag)
    }
}

/// The row lights up under the finger, like the platform's hover box.
struct PropertyRowStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .padding(.horizontal, 8)
            .background(
                RoundedRectangle(cornerRadius: 9, style: .continuous)
                    .fill(configuration.isPressed ? Tokens.Palette.muted : Color.clear)
            )
            .padding(.horizontal, -8)
    }
}

/// Tags as small bordered chips that wrap onto the next line.
struct FlowTags: View {
    let tags: [String]

    var body: some View {
        WrapLayout(spacing: 4) {
            ForEach(tags, id: \.self) { tag in
                Text(tag)
                    .font(.inter(size: 12, weight: .medium))
                    .foregroundStyle(Tokens.Palette.foreground)
                    .padding(.horizontal, 6)
                    .frame(height: 20)
                    .overlay(RoundedRectangle(cornerRadius: 4).strokeBorder(Tokens.Palette.border, lineWidth: 1))
            }
        }
        .padding(.vertical, 4)
    }
}

// MARK: - Edit

private let companyFields: [RecordTextField] = [.name, .website, .email, .phone, .mobile, .industry]
private let personFields: [RecordTextField] = [.firstName, .lastName, .jobTitle, .department, .email, .phone, .mobile, .linkedinUrl]
private let companyRegistration: [RecordTextField] = [.vatNumber, .registrationNumber, .employeeCount]

private func keyboardOf(_ field: RecordTextField) -> UIKeyboardType {
    switch field {
    case .website, .linkedinUrl: return .URL
    case .email: return .emailAddress
    case .phone, .mobile: return .phonePad
    default: return .default
    }
}

private func capitalizationOf(_ field: RecordTextField) -> TextInputAutocapitalization {
    switch field {
    case .name, .firstName, .lastName: return .words
    case .employeeCount: return .never
    default: return .sentences
    }
}

/// The address lines, in the platform's order, with their labels and tags.
private struct AddressLine: Identifiable {
    let label: String
    let tag: String
    let path: WritableKeyPath<Address, String?>

    var id: String { tag }

    static var all: [AddressLine] {
        [
            AddressLine(label: CRMStrings.recordsAddressFieldsLine1, tag: "field-address-line1", path: \.line1),
            AddressLine(label: CRMStrings.recordsAddressFieldsLine2, tag: "field-address-line2", path: \.line2),
            AddressLine(label: CRMStrings.recordsAddressFieldsPostalCode, tag: "field-address-postal-code", path: \.postalCode),
            AddressLine(label: CRMStrings.recordsAddressFieldsCity, tag: "field-address-city", path: \.city),
            AddressLine(label: CRMStrings.recordsAddressFieldsState, tag: "field-address-state", path: \.state),
            AddressLine(label: CRMStrings.recordsAddressFieldsCountry, tag: "field-address-country", path: \.country),
        ]
    }
}

/// The Details form: every built-in field in the platform's order, the
/// pickers' fields, tags, flags, the address, and the custom fields.
/// `serverErrors` holds messages the server gave for a field (a taken email).
struct RecordDetailsEdit: View {
    let store: CRMStore
    let kind: RecordKind
    @Binding var form: RecordForm
    let errors: [String: FieldError]
    let serverErrors: [String: String]
    let defs: [CustomFieldDefinition]?
    let storedCustomFields: CustomFieldValues
    let customEdits: CustomFieldEdits?
    let members: [Member]?
    let statusOptions: [SheetOption]
    let onOpenPicker: (RecordDetailsPicker) -> Void

    private var company: Bool { kind == .company }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            ForEach(company ? companyFields : personFields, id: \.self) { field in
                textField(field, required: field == .name || field == .firstName)
            }
            SelectField(CRMStrings.recordsOwner, value: recordMemberLabel(form.ownerId, members), tag: "field-owner") {
                onOpenPicker(.owner)
            }
            SelectField(
                CRMStrings.recordsManager,
                value: recordMemberLabel(form.accountManagerId, members),
                onClear: { form.accountManagerId = nil },
                tag: "field-account-manager"
            ) {
                onOpenPicker(.manager)
            }
            SelectField(
                company ? CRMStrings.companyStatus : CRMStrings.personStatus,
                value: recordStatusLabel(form.status, statusOptions),
                color: statusOptions.first { $0.value == form.status }?.color,
                tag: "field-status"
            ) {
                onOpenPicker(.status)
            }
            SelectField(
                CRMStrings.recordsLifecycleStage,
                value: lifecycleLabel(form.lifecycleStage),
                onClear: { form.lifecycleStage = nil },
                tag: "field-lifecycle-stage"
            ) {
                onOpenPicker(.lifecycle)
            }
            SelectField(
                CRMStrings.recordsLanguage,
                value: CRMLogic.languageName(form.language),
                onClear: { form.language = "" },
                tag: "field-language"
            ) {
                onOpenPicker(.language)
            }
            TagInput(CRMStrings.recordsTags, tags: $form.tags, placeholder: CRMStrings.recordsTagsPlaceholder)
            if company {
                ForEach(companyRegistration, id: \.self) { field in
                    textField(field)
                }
            }
            SwitchRow(CRMStrings.recordsIsLead, isOn: $form.isLead, tag: "field-is-lead")
            SwitchRow(CRMStrings.recordsIsSupplier, isOn: $form.isSupplier, tag: "field-is-supplier")

            Spacer().frame(height: Tokens.Spacing.m)
            RecordSectionTitle(CRMStrings.recordsAddress)
            ForEach(AddressLine.all) { line in
                FormField(
                    line.label,
                    text: Binding(
                        get: { form.address[keyPath: line.path] ?? "" },
                        set: { form.address[keyPath: line.path] = $0 }
                    ),
                    capitalization: line.tag == "field-address-postal-code" ? .characters : .words,
                    tag: line.tag
                )
            }

            textField(company ? .description : .notes, multiline: true)

            if let defs, !defs.isEmpty, let customEdits {
                Spacer().frame(height: Tokens.Spacing.m)
                RecordSectionTitle(CRMStrings.recordsCustomFields)
                CustomFieldsEdit(store: store, defs: defs, stored: storedCustomFields, edits: customEdits, members: members)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func textField(_ field: RecordTextField, required: Bool = false, multiline: Bool = false) -> some View {
        let label = recordFieldLabel(field, kind)
        let error = field.errorKey.flatMap { key in serverErrors[key] ?? errorText(errors[key], field: label) }
        return FormField(
            label,
            text: Binding(get: { form.text(field) }, set: { form = form.with(field, $0) }),
            required: required,
            error: error,
            keyboard: keyboardOf(field),
            capitalization: capitalizationOf(field),
            multiline: multiline,
            tag: field.tag
        )
    }
}
