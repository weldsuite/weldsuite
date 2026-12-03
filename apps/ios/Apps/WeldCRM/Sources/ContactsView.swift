import SwiftUI
import WeldCore
import WeldUI

// The Companies and People tabs: `ui/ContactsScreen.kt` in the Android app.

/// The web's People/Companies `filter`: a lead or a supplier is a flag on the record.
private let contactFilters = ["all", "leads", "suppliers"]

/// A company or a person as a row of the list shows it and its actions need it.
private struct ContactListItem: Identifiable, Hashable {
    let id: String
    let name: String
    /// The job title or the industry.
    let detail: String?
    /// The third line: an email address, a phone number or the website.
    let meta: String?
    let status: String?
    let isLead: Bool
    let isSupplier: Bool
    let archived: Bool
    let email: String?
    let phone: String?

    init(person: PersonRecord) {
        id = person.id
        name = person.name
        detail = CRMLogic.text(person.jobTitle)
        meta = CRMLogic.text(person.email) ?? CRMLogic.text(person.phone) ?? CRMLogic.text(person.mobile)
        status = CRMLogic.text(person.status)
        isLead = person.isLead
        isSupplier = person.isSupplier
        archived = person.archivedAt != nil
        email = CRMLogic.text(person.email)
        phone = CRMLogic.text(person.phone) ?? CRMLogic.text(person.mobile)
    }

    init(company: CompanyRecord) {
        id = company.id
        name = company.name
        detail = CRMLogic.text(company.industry)
        meta = CRMLogic.text(company.email) ?? CRMLogic.text(company.phone) ?? CRMLogic.text(company.website)
        status = CRMLogic.text(company.status)
        isLead = company.isLead
        isSupplier = company.isSupplier
        archived = company.archivedAt != nil
        email = CRMLogic.text(company.email)
        phone = CRMLogic.text(company.phone) ?? CRMLogic.text(company.mobile)
    }
}

/// A status pill's colour, as the Expo list colours them.
private func contactStatusColor(_ status: String) -> Color {
    switch status.lowercased() {
    case "active", "customer": return Color(argb: 0xFF10_B981)
    case "lead": return Color(argb: 0xFF3B_82F6)
    case "prospect": return Color(argb: 0xFFF5_9E0B)
    case "inactive": return Color(argb: 0xFF9C_A3AF)
    case "churned": return Color(argb: 0xFFEF_4444)
    default: return Color(argb: 0xFF6B_7280)
    }
}

/// The Companies and People tabs (the Expo app's `ContactsList`): a search,
/// the web's All / Leads / Suppliers filter, the rows, more as the list
/// scrolls, and swipe actions (and a context menu) for call, email, edit,
/// archive and delete. Another screen can open it on a filter
/// (`TabRequests`). Tags `contacts-search`, `filter-all|leads|suppliers`,
/// `company-row` / `person-row`, `add-company` / `add-person`, `row-call`,
/// `row-email`, `row-edit`, `row-archive`, `row-delete`.
struct ContactsView: View {
    let store: CRMStore
    let kind: RecordKind
    let requests: TabRequests
    let nav: CRMNav

    @State private var filter: String
    @State private var list = PagedList<ContactListItem>()
    @State private var deleting: ContactListItem? = nil
    @Environment(\.openURL) private var openURL

    @MainActor
    init(store: CRMStore, kind: RecordKind, requests: TabRequests, nav: CRMNav) {
        self.store = store
        self.kind = kind
        self.requests = requests
        self.nav = nav
        let requested = kind == .person ? requests.peopleFilter : requests.companiesFilter
        _filter = State(initialValue: requested.flatMap { contactFilters.contains($0) ? $0 : nil } ?? "all")
    }

    private var isPeople: Bool { kind == .person }

    /// The filter another screen asked for.
    private var requested: String? {
        isPeople ? requests.peopleFilter : requests.companiesFilter
    }

    var body: some View {
        // A search or a filter drops the "add your first" hint.
        let narrowed = !list.searchText.trimmed.isEmpty || filter != "all"
        CRMPage(
            isPeople ? CRMStrings.contactsPeople : CRMStrings.contactsCompanies,
            large: true,
            onRefresh: { await list.refresh() }
        ) {
            SearchField(
                text: list.searchBinding,
                placeholder: isPeople ? CRMStrings.contactsSearchPeople : CRMStrings.contactsSearchCompanies,
                tag: "contacts-search"
            )
            FilterChips(
                [
                    Choice("all", CRMStrings.contactsFiltersAll),
                    Choice("leads", CRMStrings.contactsFiltersLeads),
                    Choice("suppliers", CRMStrings.contactsFiltersSuppliers),
                ],
                selected: filter,
                tagPrefix: "filter"
            ) { key in
                filter = key
            }
        } content: {
            PagedRows(
                list,
                emptyTitle: isPeople ? CRMStrings.contactsEmptyPeople : CRMStrings.contactsEmptyCompanies,
                emptyDescription: narrowed ? nil : (isPeople ? CRMStrings.contactsEmptyPeopleHint : CRMStrings.contactsEmptyCompaniesHint)
            ) { item in
                ContactRow(
                    item: item,
                    round: isPeople,
                    subtitle: subtitle(item),
                    tag: isPeople ? "person-row" : "company-row",
                    actions: actions(item)
                ) {
                    openRecord(item, edit: false)
                }
                .onAppear {
                    // The last row on display loads the next page, as the Expo list does on reaching its end.
                    if item.id == list.items.last?.id {
                        Task { await list.loadMore() }
                    }
                }
            }
        }
        .toolbar {
            ToolbarItem(placement: .primaryAction) {
                Button {
                    nav.open(isPeople ? .newPerson() : .newCompany)
                } label: {
                    Image(systemName: "plus")
                }
                .accessibilityLabel(isPeople ? CRMStrings.contactsAddPerson : CRMStrings.contactsAddCompany)
                .tagged(isPeople ? "add-person" : "add-company")
            }
        }
        .pages(list, store: store, id: AnyHashable([kind.rawValue, filter])) { search, cursor in
            let leads = filter == "leads"
            let suppliers = filter == "suppliers"
            if isPeople {
                let page = try await store.people(search: search, cursor: cursor, isLead: leads, isSupplier: suppliers)
                return Page(items: page.items.map { ContactListItem(person: $0) }, totalCount: page.totalCount, hasMore: page.hasMore, cursor: page.cursor)
            }
            let page = try await store.companies(search: search, cursor: cursor, isLead: leads, isSupplier: suppliers)
            return Page(items: page.items.map { ContactListItem(company: $0) }, totalCount: page.totalCount, hasMore: page.hasMore, cursor: page.cursor)
        }
        // Other screens can land here with a filter (`?filter=leads`); take it once.
        .onChange(of: requested, initial: true) { _, value in
            guard let value else { return }
            if contactFilters.contains(value) { filter = value }
            if isPeople {
                requests.peopleFilter = nil
            } else {
                requests.companiesFilter = nil
            }
        }
        .onChange(of: list.error) { _, error in
            if error != nil { nav.notify(CRMStrings.contactsLoadFailed) }
        }
        .confirmDialog(
            item: $deleting,
            title: { _ in isPeople ? CRMStrings.personDeleteTitle : CRMStrings.companyDeleteTitle },
            message: { item in isPeople ? CRMStrings.personDeleteMessage(name: item.name) : CRMStrings.companyDeleteMessage(name: item.name) },
            confirm: CRMStrings.commonDelete,
            destructive: true
        ) { item in
            remove(item)
        }
    }

    /// The title or industry with the record's flags: "CEO · Lead · Archived".
    private func subtitle(_ item: ContactListItem) -> String? {
        let parts = [
            item.detail,
            item.isLead ? CRMStrings.recordsIsLead : nil,
            item.isSupplier ? CRMStrings.recordsIsSupplier : nil,
            item.archived ? CRMStrings.recordsArchived : nil,
        ].compactMap { $0 }
        return parts.isEmpty ? nil : parts.joined(separator: " · ")
    }

    /// Android's long-press sheet: call and email when the record has them, edit, archive and delete.
    private func actions(_ item: ContactListItem) -> [SheetAction] {
        var actions: [SheetAction] = []
        if let phone = item.phone {
            actions.append(SheetAction(CRMStrings.commonCall, tag: "row-call", systemImage: "phone") {
                let digits = phone.filter { $0.isNumber || $0 == "+" }
                if let url = URL(string: "tel:\(digits)") { openURL(url) }
            })
        }
        if let email = item.email {
            actions.append(SheetAction(CRMStrings.commonEmail, tag: "row-email", systemImage: "envelope") {
                if let url = URL(string: "mailto:\(email)") { openURL(url) }
            })
        }
        actions.append(SheetAction(CRMStrings.commonEdit, tag: "row-edit", systemImage: "pencil") {
            openRecord(item, edit: true)
        })
        actions.append(SheetAction(
            item.archived ? CRMStrings.recordsUnarchive : CRMStrings.recordsArchive,
            tag: "row-archive",
            systemImage: item.archived ? "tray.and.arrow.up" : "archivebox"
        ) {
            archive(item)
        })
        actions.append(SheetAction(CRMStrings.commonDelete, tag: "row-delete", destructive: true, systemImage: "trash") {
            deleting = item
        })
        return actions
    }

    private func openRecord(_ item: ContactListItem, edit: Bool) {
        nav.open(isPeople ? .person(id: item.id, name: item.name, edit: edit) : .company(id: item.id, name: item.name, edit: edit))
    }

    @MainActor
    private func archive(_ item: ContactListItem) {
        let next = !item.archived
        Task {
            do {
                if isPeople {
                    try await store.setPersonArchived(item.id, archived: next)
                } else {
                    try await store.setCompanyArchived(item.id, archived: next)
                }
                nav.notify(next ? CRMStrings.recordsArchivedToast : CRMStrings.recordsUnarchivedToast)
            } catch is CancellationError {
                // Nothing to tell.
            } catch {
                nav.notify(CRMStrings.recordsArchiveFailed)
            }
        }
    }

    @MainActor
    private func remove(_ item: ContactListItem) {
        Task {
            do {
                if isPeople {
                    try await store.deletePerson(item.id)
                } else {
                    try await store.deleteCompany(item.id)
                }
                list.remove { $0.id == item.id }
                nav.notify(isPeople ? CRMStrings.personDeletedToast : CRMStrings.companyDeletedToast)
            } catch is CancellationError {
                // Nothing to tell.
            } catch {
                nav.notify(CRMFailure.from(error).text(fallback: CRMStrings.contactsDeleteFailed))
            }
        }
    }
}

/// One company or person: the initials tile, the name, the title or industry
/// with its flags, the email (or phone or website) and the status pill. Its
/// actions are trailing swipe actions and a context menu.
private struct ContactRow: View {
    let item: ContactListItem
    let round: Bool
    let subtitle: String?
    let tag: String
    let actions: [SheetAction]
    let onClick: () -> Void

    var body: some View {
        Button(action: onClick) {
            HStack(spacing: Tokens.Spacing.m) {
                InitialsTile(name: item.name, round: round)
                VStack(alignment: .leading, spacing: 2) {
                    Text(item.name)
                        .font(.inter(.subheadline, weight: .semibold))
                        .foregroundStyle(Tokens.Palette.foreground)
                        .lineLimit(1)
                    if let subtitle {
                        Text(subtitle)
                            .font(.inter(.caption))
                            .foregroundStyle(Tokens.Palette.mutedForeground)
                            .lineLimit(1)
                    }
                    if let meta = item.meta {
                        Text(meta)
                            .font(.inter(.caption, weight: .medium))
                            .foregroundStyle(Tokens.Palette.mutedForeground)
                            .lineLimit(1)
                    }
                }
                Spacer(minLength: 0)
                if let status = item.status {
                    Pill(builtInStatusLabel(status), color: contactStatusColor(status))
                }
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
        .accessibilityLabel([item.name, subtitle].compactMap { $0 }.joined(separator: ", "))
        .tagged(tag)
        .crmRow()
        // A destructive action is tinted red without the destructive role, which
        // would slide the row away before its confirmation.
        .swipeActions(edge: .trailing, allowsFullSwipe: false) {
            ForEach(actions.reversed()) { action in
                Button(action: action.onClick) {
                    actionLabel(action)
                }
                .tint(action.destructive ? Tokens.Status.danger : Tokens.Palette.mutedForeground)
                .tagged(action.tag)
            }
        }
        .contextMenu {
            ForEach(actions) { action in
                Button(role: action.destructive ? .destructive : nil, action: action.onClick) {
                    actionLabel(action)
                }
                .tagged(action.tag)
            }
        }
    }

    @ViewBuilder
    private func actionLabel(_ action: SheetAction) -> some View {
        if let image = action.systemImage {
            Label(action.label, systemImage: image)
        } else {
            Text(action.label)
        }
    }
}
