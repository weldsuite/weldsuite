import SwiftUI
import UIKit
import WeldCore
import WeldUI

// The customers and suppliers invoices and bills are issued to (Android `ui/ContactScreens.kt`).

/// "Customer", "Supplier" or "Customer & supplier", in the country's words.
private func contactRoleLabel(_ role: String, labels: Labels) -> String {
    switch role {
    case "customer": return BooksStrings.contactsCustomer
    case "supplier": return labels.supplier
    case "both": return BooksStrings.contactsBoth(supplier: labels.supplierLower)
    default: return role
    }
}

/// A contact in a list: its tile, its name, its role and e-mail address; the caller wraps it in a link.
/// Held, it offers to call, to write and to edit it.
struct ContactRow: View {
    let contact: Contact

    @Environment(Books.self) private var books
    @Environment(BooksNavigator.self) private var navigator
    @Environment(\.openURL) private var openURL

    var body: some View {
        let name = contact.name.isBlank ? BooksStrings.contactsUnnamed : contact.name
        RecordRow(title: name, subtitle: contactRoleLabel(contact.role, labels: books.labels), meta: contact.email) {
            ContactTile(name: name, kind: contact.kind)
        }
        .accessibilityElement(children: .combine)
        .contextMenu {
            if let phone = contact.phone, let url = URL(string: "tel:\(phone.filter { $0.isNumber || $0 == "+" })") {
                Button { openURL(url) } label: { Label(BooksStrings.contactDetailCall, image: "lucide-phone") }
            }
            if let email = contact.email, let url = URL(string: "mailto:\(email)") {
                Button { openURL(url) } label: { Label(BooksStrings.contactDetailSendEmail, image: "lucide-mail") }
            }
            Button { navigator.open(.editContact(contact)) } label: {
                Label(BooksStrings.contactDetailEditContact, image: "lucide-pencil")
            }
        }
    }
}

// MARK: - Contacts

/// The customers and suppliers, filtered by role. Searching is the header's search page.
struct ContactsView: View {
    @Environment(Books.self) private var books
    @Environment(BooksNavigator.self) private var navigator
    @State private var filter = "all"
    @State private var loaded = Loaded<[Contact]>()

    init() {}

    private var role: String? {
        switch filter {
        case "customer": return "customer"
        case "vendor": return "supplier"
        default: return nil
        }
    }

    private var filters: [Choice] {
        [
            Choice("all", BooksStrings.contactsFilterAll),
            Choice("customer", BooksStrings.contactsFilterCustomers),
            Choice("vendor", books.labels.suppliers),
        ]
    }

    var body: some View {
        let role = role
        LoadedContent(loaded, loadError: BooksStrings.contactsLoadError, id: filter) {
            try await books.store.contacts(search: nil, role: role)
        } content: { contacts in
            ContactsList(contacts: contacts, filtering: role != nil)
        }
        .groupedBackground()
        .realtimeRefresh(books.env, topics: BooksTopics.contacts) { await loaded.load() }
        .navigationTitle(BooksStrings.contactsTitle)
        .toolbar {
            ToolbarItem(placement: .topBarLeading) {
                AddButton(label: BooksStrings.contactsNewContact, tag: "contacts-new") { navigator.open(.newContact) }
            }
            ToolbarItem(placement: .topBarTrailing) { FilterMenu(choices: filters, selected: $filter) }
            HeaderGap()
            ToolbarItem(placement: .topBarTrailing) { SearchButton(kind: .contacts).environment(navigator) }
        }
    }
}

private struct ContactsList: View {
    let contacts: [Contact]
    let filtering: Bool

    @Environment(Books.self) private var books
    @Environment(BooksNavigator.self) private var navigator

    var body: some View {
        List {
            ForEach(contacts) { contact in
                NavigationLink(value: Route.contact(id: contact.id)) { ContactRow(contact: contact) }
                    .navigationLinkIndicatorVisibility(.hidden)
                    .platformRow(last: contact.id == contacts.last?.id)
                    .tagged("contact-row")
            }
        }
        .platformList()
        .overlay {
            if contacts.isEmpty { emptyState }
        }
        .tagged("contacts")
    }

    @ViewBuilder
    private var emptyState: some View {
        if filtering {
            BooksEmptyState(
                icon: "lucide-search-x",
                title: BooksStrings.contactsNoMatchTitle,
                description: BooksStrings.contactsNoMatchDescription
            )
        } else {
            BooksEmptyState(
                icon: "lucide-users",
                title: BooksStrings.contactsEmptyTitle,
                description: BooksStrings.contactsEmptyDescription(suppliers: books.labels.suppliersLower),
                action: BooksStrings.contactsNewContact,
                actionTag: "contacts-empty-new",
                onAction: { navigator.open(.newContact) }
            )
        }
    }
}

// MARK: - One contact

private struct ContactPage {
    var contact: Contact
    var balance: ContactBalance?
    var invoices: [Invoice]
    var bills: [Bill]
}

/// The contact gates the screen; its balance and documents are best effort, loaded at the same time.
private enum ContactLoader {
    @MainActor
    static func page(_ store: BooksStore, id: String) async throws -> ContactPage {
        async let contact = store.contact(id: id)
        async let balance = orNil { try await store.contactBalance(id: id) }
        async let invoices = orNil { try await store.contactInvoices(id: id) }
        async let bills = orNil { try await store.contactBills(id: id) }
        let found = try await contact
        return ContactPage(contact: found, balance: await balance, invoices: await invoices ?? [], bills: await bills ?? [])
    }

    static func orNil<T>(_ work: () async throws -> T) async -> T? {
        do {
            return try await work()
        } catch {
            return nil
        }
    }
}

/// One contact, as the platform's object panel: its fields with the open balance, and the documents issued to it.
struct ContactView: View {
    let id: String

    @Environment(Books.self) private var books
    @Environment(BooksNavigator.self) private var navigator
    @Environment(Toaster.self) private var toaster
    @Environment(\.dismiss) private var dismiss
    @State private var loaded = Loaded<ContactPage>()
    @State private var mutations = Mutations()
    @State private var confirming = false

    init(id: String) {
        self.id = id
    }

    var body: some View {
        let contact = loaded.data?.contact
        let store = books.store
        LoadedContent(loaded, loadError: BooksStrings.contactDetailLoadError, id: id) {
            try await ContactLoader.page(store, id: id)
        } content: { page in
            ContactBody(page: page)
        }
        .realtimeRefresh(books.env, topics: BooksTopics.contacts) { await loaded.load() }
        .groupedBackground()
        .navigationTitle("")
        .toolbarRole(.editor)
        .toolbar {
            if let contact {
                RecordIdentityItem(name: contact.name, tag: "contact-name", placement: .principal) { ContactTile(name: contact.name, kind: contact.kind, size: 30) }
                ToolbarItem(placement: .topBarTrailing) {
                    MoreMenu(tag: "contact-actions") {
                        Button { navigator.open(.editContact(contact)) } label: {
                            Label(BooksStrings.contactDetailEditContact, image: "lucide-pencil")
                        }
                        .accessibilityIdentifier("edit-contact")
                        Button(role: .destructive) { confirming = true } label: {
                            Label(BooksStrings.contactDetailDeleteContact, image: "lucide-trash-2")
                        }
                        .accessibilityIdentifier("delete-contact")
                    }
                    .disabled(mutations.busy)
                }
            }
        }
        .confirmDialog(
            BooksStrings.contactDetailDeleteTitle,
            isPresented: $confirming,
            message: BooksStrings.contactDetailDeleteMessage,
            confirm: CoreStrings.commonDelete,
            destructive: true
        ) {
            delete()
        }
    }

    private func delete() {
        guard let contact = loaded.data?.contact else { return }
        let store = books.store
        mutations.remove(
            toaster,
            success: BooksStrings.contactDetailDeleted,
            failMessage: BooksStrings.contactDetailDeleteFailed,
            leave: { dismiss() }
        ) {
            try await store.deleteContact(id: contact.id)
        }
    }
}

private struct ContactBody: View {
    let page: ContactPage

    @State private var tab = "details"

    private var tabs: [RecordTab] {
        [
            RecordTab("details", BooksStrings.contactDetailDetails, icon: "lucide-chart-no-axes-gantt"),
            RecordTab("invoices", BooksStrings.contactDetailInvoices, icon: "lucide-receipt-text", count: page.invoices.count),
            RecordTab("bills", BooksStrings.tabsExpenses, icon: "lucide-credit-card", count: page.bills.count),
        ]
    }

    var body: some View {
        RecordPage(tabs: tabs, active: $tab, tag: "contact-detail") { key in
            switch key {
            case "invoices":
                if page.invoices.isEmpty {
                    BooksEmptyState(icon: "lucide-receipt-text", title: BooksStrings.invoicesEmptyTitle)
                }
                ForEach(page.invoices) { invoice in
                    NavigationLink(value: Route.invoice(id: invoice.id)) { InvoiceRow(invoice: invoice, showsContact: false) }
                        .buttonStyle(FormPressStyle())
                        .pageRow(last: invoice.id == page.invoices.last?.id)
                        .tagged("contact-invoice")
                }
            case "bills":
                if page.bills.isEmpty {
                    BooksEmptyState(icon: "lucide-credit-card", title: BooksStrings.expensesEmptyTitle)
                }
                ForEach(page.bills) { bill in
                    NavigationLink(value: Route.bill(id: bill.id)) { BillRow(bill: bill, showsContact: false) }
                        .buttonStyle(FormPressStyle())
                        .pageRow(last: bill.id == page.bills.last?.id)
                        .tagged("contact-bill")
                }
            default:
                ContactFields(contact: page.contact, balance: page.balance)
            }
        }
    }
}

/// What they owe and are owed, who they are and how to reach them.
private struct ContactFields: View {
    let contact: Contact
    let balance: ContactBalance?

    @Environment(Books.self) private var books
    @Environment(\.openURL) private var openURL

    private var billing: [String] { Addresses.lines(contact.billingAddress) }
    private var shipping: [String] { Addresses.lines(contact.shippingAddress) }

    private var person: String? {
        guard let person = contact.contactPerson else { return nil }
        return [person.name, person.email, person.phone].compactMap { $0 }.joined(separator: "\n").nilIfEmpty
    }

    private var tinType: String {
        switch contact.tinType ?? "" {
        case "ein": return BooksStrings.contactDetailTinTypesEin
        case "ssn": return BooksStrings.contactDetailTinTypesSsn
        case "itin": return BooksStrings.contactDetailTinTypesItin
        default: return ""
        }
    }

    var body: some View {
        FieldList {
            if let balance {
                FieldRow(BooksStrings.contactDetailReceivable, books.money(balance.receivable), tag: "contact-receivable")
                FieldRow(BooksStrings.contactDetailPayable, books.money(balance.payable), tag: "contact-payable")
            }
            FieldRow(BooksStrings.contactNewRole, contactRoleLabel(contact.role, labels: books.labels))
            if let kind = contact.kind {
                FieldRow(BooksStrings.contactNewKind, kind == "person" ? BooksStrings.contactsKindsPerson : BooksStrings.contactsKindsCompany)
            }
            if let person { FieldRow(BooksStrings.contactDetailContactPerson, person) }
            if let email = contact.email {
                FieldRow(BooksStrings.contactDetailEmail, email) { open("mailto", email) }
            }
            if let phone = contact.phone {
                FieldRow(BooksStrings.contactDetailPhone, phone) { open("tel", phone.filter { $0.isNumber || $0 == "+" }) }
            }
            if let vat = contact.vatNumber { FieldRow(books.labels.taxId, vat) }
            addresses
            // US: whether the contact gets a 1099, and which taxpayer ID is on file (last four only; entered on the web).
            if books.isUs {
                if contact.is1099Vendor { FieldRow(BooksStrings.contactDetailVendor1099, BooksStrings.contactDetailYes) }
                if let last4 = contact.tinLast4 {
                    FieldRow(BooksStrings.contactDetailTaxpayerId, BooksStrings.contactDetailTinOnFile(type: tinType, last4: last4).trimmed)
                }
            }
        }
    }

    /// The billing and (when different) shipping address; the city when there is no more.
    @ViewBuilder
    private var addresses: some View {
        if !billing.isEmpty {
            FieldRow(BooksStrings.contactDetailBillingAddress, billing.joined(separator: "\n"))
        } else if let city = contact.city, !city.isBlank {
            FieldRow(BooksStrings.contactDetailCity, city)
        }
        if !shipping.isEmpty, shipping != billing {
            FieldRow(BooksStrings.contactDetailShippingAddress, shipping.joined(separator: "\n"))
        }
    }

    private func open(_ scheme: String, _ address: String) {
        if let url = URL(string: "\(scheme):\(address)") { openURL(url) }
    }
}

// MARK: - New contact, edit a contact

/// A contact: a company (name, name on invoices, tax number) or a person
/// (first and last name), its role, and how to reach it. A US contact has an
/// address and no tax ID: a vendor's TIN is entered on the web, never here.
/// A company stays a company and a person a person, so editing doesn't ask;
/// it does show the address, which a new contact outside the US starts without.
struct ContactFormView: View {
    private let contact: Contact?

    @Environment(Books.self) private var books
    @Environment(BooksNavigator.self) private var navigator
    @Environment(Toaster.self) private var toaster
    @State private var identity: ContactIdentityDraft
    @State private var identityProblem: String?
    @State private var email: String
    @State private var phone: String
    @State private var role: String
    @State private var address: AddressDraft
    @State private var addressProblems = UsAddressProblems()
    @State private var submitting = false

    /// A new contact, or `contact` to change.
    init(editing contact: Contact? = nil) {
        self.contact = contact
        _identity = State(initialValue: contact.map { ContactIdentityDraft($0) } ?? ContactIdentityDraft())
        _email = State(initialValue: contact?.email ?? "")
        _phone = State(initialValue: contact?.phone ?? "")
        _role = State(initialValue: contact?.role ?? "customer")
        _address = State(initialValue: AddressDraft.of(contact?.billingAddress))
    }

    private var isCompany: Bool { identity.kind == "company" }
    private var addressChanged: Bool { address != AddressDraft.of(contact?.billingAddress) }

    private var typed: Bool {
        identity != (contact.map { ContactIdentityDraft($0) } ?? ContactIdentityDraft(kind: identity.kind))
            || email != (contact?.email ?? "") || phone != (contact?.phone ?? "")
            || (contact != nil && role != contact?.role) || addressChanged
    }

    private var roles: [String] {
        // A contact without a role keeps it until one is picked.
        ["customer", "supplier", "both"] + (contact?.role == "none" ? ["none"] : [])
    }

    private func field(_ path: WritableKeyPath<ContactIdentityDraft, String>) -> Binding<String> {
        Binding(get: { identity[keyPath: path] }, set: { value in edit { $0[keyPath: path] = value } })
    }

    private var addressText: Binding<AddressDraft> {
        Binding(get: { address }, set: { value in
            address = value
            addressProblems = UsAddressProblems()
        })
    }

    var body: some View {
        let isUs = books.isUs
        FormPage(tag: "contact-form") {
            FormGroup {
                if contact?.kind == nil {
                    Dropdown(
                        BooksStrings.contactNewKind,
                        value: identity.kind,
                        options: [
                            Choice("company", BooksStrings.contactsKindsCompany),
                            Choice("person", BooksStrings.contactsKindsPerson),
                        ],
                        helper: BooksStrings.contactNewKindHelp,
                        tag: "contact-kind"
                    ) { value in edit { $0.kind = value } }
                }
                identityFields(isUs: isUs)
                Dropdown(
                    BooksStrings.contactNewRole,
                    value: role,
                    options: roles.map { Choice($0, contactRoleLabel($0, labels: books.labels)) },
                    tag: "contact-role"
                ) { role = $0 }
            }
            FormGroup(BooksStrings.contactNewDetails) {
                FormField(
                    BooksStrings.contactNewEmail,
                    text: $email,
                    placeholder: isCompany ? BooksStrings.contactNewEmailPlaceholder : BooksStrings.contactNewEmailPlaceholderPerson,
                    keyboard: .emailAddress,
                    tag: "contact-email"
                )
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                FormField(
                    BooksStrings.contactNewPhone,
                    text: $phone,
                    placeholder: isUs ? BooksStrings.examplesPhoneUs : BooksStrings.contactNewPhonePlaceholder,
                    keyboard: .phonePad,
                    tag: "contact-phone"
                )
                // A person has no VAT or registration number; the server refuses one.
                if !isUs, isCompany {
                    FormField(
                        books.labels.taxId,
                        text: field(\.taxId),
                        placeholder: books.labels.taxIdPlaceholder,
                        tag: "contact-tax-id"
                    )
                }
            }
            if isUs {
                FormGroup(BooksStrings.contactNewAddress) {
                    AddressFields(value: addressText, problems: addressProblems)
                }
            } else if contact != nil {
                FormGroup(BooksStrings.contactNewAddress) { plainAddress }
            }
        }
        .navigationTitle(contact == nil ? BooksStrings.contactNewTitle : BooksStrings.contactDetailEditContact)
        .formSave(
            contact == nil ? BooksStrings.contactNewCreate : BooksStrings.contactDetailSave,
            tag: contact == nil ? "create-contact" : "save-contact", saving: submitting, action: save
        )
        .asksBeforeLeaving(typed: typed)
    }

    /// An address outside the US, as the company's own form asks it.
    @ViewBuilder
    private var plainAddress: some View {
        FormField(BooksStrings.addressLine1, text: addressText.line1, placeholder: BooksStrings.addressLine1Placeholder, tag: "contact-line1")
        SideBySide {
            FormField(
                BooksStrings.companyPostalCode, text: addressText.postalCode,
                placeholder: BooksStrings.companyPostalCodePlaceholder, tag: "contact-postal-code"
            )
            FormField(BooksStrings.addressCity, text: addressText.city, tag: "contact-city")
        }
    }

    @ViewBuilder
    private func identityFields(isUs: Bool) -> some View {
        if isCompany {
            FormField(
                BooksStrings.contactNewCompanyName,
                text: field(\.companyName),
                placeholder: isUs ? BooksStrings.examplesCompanyUs : BooksStrings.contactNewCompanyNamePlaceholder,
                error: identityProblem == "companyName" ? BooksStrings.contactNewCompanyNameError : nil,
                maxLength: ContactIdentityDraft.nameMax,
                tag: "contact-company-name"
            )
            FormField(
                BooksStrings.contactNewNameOnInvoices,
                text: field(\.nameOnInvoices),
                helper: BooksStrings.contactNewNameOnInvoicesHelp,
                maxLength: ContactIdentityDraft.nameMax,
                tag: "contact-name-on-invoices"
            )
        } else {
            FormField(
                BooksStrings.contactNewFirstName,
                text: field(\.firstName),
                placeholder: BooksStrings.contactNewFirstNamePlaceholder,
                error: identityProblem == "personName" ? BooksStrings.contactNewPersonNameError : nil,
                maxLength: ContactIdentityDraft.personNameMax,
                tag: "contact-first-name"
            )
            FormField(
                BooksStrings.contactNewLastName,
                text: field(\.lastName),
                placeholder: BooksStrings.contactNewLastNamePlaceholder,
                maxLength: ContactIdentityDraft.personNameMax,
                tag: "contact-last-name"
            )
        }
    }

    private func edit(_ change: (inout ContactIdentityDraft) -> Void) {
        var next = identity
        change(&next)
        identity = next
        identityProblem = nil
    }

    private func save() {
        let isUs = books.isUs
        identityProblem = identity.problem()
        if identityProblem != nil { return }
        if isUs {
            // A partly filled address is checked; a blank one is left out.
            let problems = Addresses.usProblems(address)
            addressProblems = problems
            if !problems.isEmpty { return }
        }
        let values = NewContact(
            identity: identity.payload(withTaxId: !isUs),
            email: email.trimmed.nilIfEmpty,
            phone: phone.trimmed.nilIfEmpty,
            role: role,
            billingAddress: savedAddress(isUs: isUs)
        )
        let store = books.store
        submitting = true
        if let contact {
            update(contact, values, withTaxId: !isUs)
            return
        }
        Task {
            do {
                let id = try await store.createContact(values)
                toaster.show(BooksStrings.contactNewCreated)
                submitting = false
                navigator.replace(with: .contact(id: id))
            } catch {
                toaster.show(ErrorTexts.describe(error, fallback: BooksStrings.contactNewCreateFailed))
                submitting = false
            }
        }
    }

    /// Nil for one that wasn't filled in, or (editing) that wasn't changed.
    private func savedAddress(isUs: Bool) -> Address? {
        guard addressChanged else { return nil }
        let stored = contact?.billingAddress
        let next = isUs ? Addresses.usAddress(address) : Addresses.genericAddress(address, country: stored?.country ?? books.code ?? Jurisdictions.defaultCode(), stored: stored)
        // Emptied: the stored one goes.
        return next ?? Address()
    }

    private func update(_ contact: Contact, _ values: NewContact, withTaxId: Bool) {
        let store = books.store
        Task {
            do {
                try await store.updateContact(id: contact.id, values, withTaxId: withTaxId)
                toaster.show(BooksStrings.contactDetailSaved)
                navigator.back()
            } catch {
                toaster.show(ErrorTexts.describe(error, fallback: BooksStrings.contactDetailSaveFailed))
            }
            submitting = false
        }
    }
}
