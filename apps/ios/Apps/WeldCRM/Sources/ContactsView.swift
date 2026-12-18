import SwiftUI
import WeldCore
import WeldUI

// The Companies and People tabs: `ui/ContactsScreen.kt` in the Android app.


/// A company or a person as a row of the list shows it and its actions need it.
private struct ContactListItem: Identifiable, Hashable {
    let id: String
    let name: String
    /// The job title or the industry.
    let detail: String?
    let status: String?
    let archived: Bool
    let email: String?
    /// The Phone column: the direct number, as the web grid shows it.
    let directPhone: String?
    /// The number to call: the direct one, else the mobile.
    let phone: String?
    /// The website as a domain: `https://acme.nl/` → `acme.nl`.
    let domain: String?
    /// The primary location: "City, State, Country".
    let location: String?

    init(person: PersonRecord) {
        id = person.id
        name = person.name
        detail = CRMLogic.text(person.jobTitle)
        status = CRMLogic.text(person.status)
        archived = person.archivedAt != nil
        email = CRMLogic.text(person.email)
        directPhone = CRMLogic.text(person.phone)
        phone = CRMLogic.text(person.phone) ?? CRMLogic.text(person.mobile)
        domain = nil
        location = Self.location(person.address)
    }

    /// A member of a list: what the list's answer carries (no status or flags).
    init(member: ListMember) {
        id = member.id
        name = member.name
        // The answer falls back to the email when there is no title or industry.
        detail = member.subtitle == member.email ? nil : member.subtitle
        status = nil
        archived = false
        email = member.email
        directPhone = nil
        phone = nil
        domain = nil
        location = nil
    }

    init(company: CompanyRecord) {
        id = company.id
        name = company.name
        detail = CRMLogic.text(company.industry)
        status = CRMLogic.text(company.status)
        archived = company.archivedAt != nil
        email = CRMLogic.text(company.email)
        directPhone = CRMLogic.text(company.phone)
        phone = CRMLogic.text(company.phone) ?? CRMLogic.text(company.mobile)
        domain = CRMLogic.text(company.website.map(Self.domain))
        location = Self.location(company.address)
    }

    /// `https://acme.nl/` → `acme.nl`, the way the web grid lists domains.
    private static func domain(_ website: String) -> String {
        var text = website.trimmingCharacters(in: .whitespaces)
        for scheme in ["https://", "http://"] where text.lowercased().hasPrefix(scheme) {
            text = String(text.dropFirst(scheme.count))
        }
        return text.hasSuffix("/") ? String(text.dropLast()) : text
    }

    private static func location(_ address: Address?) -> String? {
        guard let address else { return nil }
        let parts = [address.city, address.state, address.country].compactMap { CRMLogic.text($0) }
        return parts.isEmpty ? nil : parts.joined(separator: ", ")
    }
}

/// The Companies and People tabs: a search, the list on display in the
/// header's filter, and the records as the platform's grid (its default
/// columns), more as the table scrolls, with a context menu for call, email,
/// edit, archive and delete. Tags `contacts-search`, `company-row` / `person-row`, `add-company` / `add-person`, `row-call`,
/// `row-email`, `row-edit`, `row-archive`, `row-delete`.
struct ContactsView: View {
    let store: CRMStore
    let kind: RecordKind
    let requests: TabRequests
    let nav: CRMNav
    /// The tab's search screen: the search field in the header.
    let searching: Bool

    @State private var list = PagedList<ContactListItem>()
    @State private var deleting: ContactListItem? = nil
    /// The workspace's lists of this kind, for the select box in the header.
    @State private var lists: [CRMList] = []
    /// The list on display; nil shows every company or person.
    @State private var chosenList: CRMList? = nil
    @Environment(\.openURL) private var openURL

    @MainActor
    init(store: CRMStore, kind: RecordKind, requests: TabRequests, nav: CRMNav, searching: Bool = false) {
        self.store = store
        self.kind = kind
        self.requests = requests
        self.nav = nav
        self.searching = searching
    }

    private var isPeople: Bool { kind == .person }

    /// The filter another screen asked for.
    private var requested: String? {
        isPeople ? requests.peopleFilter : requests.companiesFilter
    }

    var body: some View {
        // A search or a list drops the "add your first" hint.
        let narrowed = !list.searchText.trimmed.isEmpty || chosenList != nil
        let title = isPeople ? CRMStrings.contactsPeople : CRMStrings.contactsCompanies
        Group {
            if list.items.isEmpty {
                // Loading, failed or empty: the page's usual state rows.
                CRMPage(title, onRefresh: { await list.refresh() }) {
                    PagedRows(
                        list,
                        emptyTitle: chosenList != nil
                            ? (isPeople ? CRMStrings.listsEmptyMembersPerson : CRMStrings.listsEmptyMembersCompany)
                            : (isPeople ? CRMStrings.contactsEmptyPeople : CRMStrings.contactsEmptyCompanies),
                        emptyDescription: narrowed ? nil : (isPeople ? CRMStrings.contactsEmptyPeopleHint : CRMStrings.contactsEmptyCompaniesHint)
                    ) { (_: ContactListItem) in EmptyView() }
                }
            } else {
                RecordTable(
                    nameTitle: isPeople ? CRMStrings.contactsColumnName : CRMStrings.contactsColumnCompany,
                    nameWidth: isPeople ? 260 : 280,
                    name: { $0.name },
                    // One letter for a company, first and last for a person, as on the web.
                    initials: { isPeople ? AvatarView.initials(of: $0.name) : String($0.name.prefix(1)).uppercased() },
                    columns: tableColumns,
                    rows: list.items,
                    loadingMore: list.loadingMore,
                    rowTag: isPeople ? "person-row" : "company-row",
                    actions: { actions($0) },
                    onOpen: { openRecord($0, edit: false) },
                    // The last row on display loads the next page.
                    onLastRow: { Task { await list.loadMore() } }
                )
                .refreshable { await list.refresh() }
                .navigationTitle(title)
                .navigationBarTitleDisplayMode(.inline)
            }
        }
        .crmSubtitle(chosenList?.name)
        .crmHeader(
            tab: isPeople ? .people : .companies,
            searching: searching,
            query: list.searchBinding,
            placeholder: isPeople ? CRMStrings.contactsSearchPeople : CRMStrings.contactsSearchCompanies,
            nav: nav,
            filterActive: chosenList != nil,
            add: CRMHeaderAdd(
                label: isPeople ? CRMStrings.contactsAddPerson : CRMStrings.contactsAddCompany,
                tag: isPeople ? "add-person" : "add-company"
            ) { nav.open(isPeople ? .newPerson() : .newCompany) }
        ) {
            listChoices
        }
        .pages(list, store: store, id: AnyHashable([kind.rawValue, chosenList?.id ?? ""])) { search, cursor in
            if let chosen = chosenList {
                let term = (search ?? "").trimmed.lowercased()
                let members = try await store.listMembers(chosen.id, kind: kind)
                    .filter { term.isEmpty || $0.name.lowercased().contains(term) || ($0.email ?? "").lowercased().contains(term) }
                return Page(items: members.map { ContactListItem(member: $0) }, totalCount: members.count, hasMore: false, cursor: nil)
            }
            if isPeople {
                let page = try await store.people(search: search, cursor: cursor)
                return Page(items: page.items.map { ContactListItem(person: $0) }, totalCount: page.totalCount, hasMore: page.hasMore, cursor: page.cursor)
            }
            let page = try await store.companies(search: search, cursor: cursor)
            return Page(items: page.items.map { ContactListItem(company: $0) }, totalCount: page.totalCount, hasMore: page.hasMore, cursor: page.cursor)
        }
        // Other screens can still ask for a leads or suppliers filter (`?filter=leads`);
        // the tab has no such filter any more, so it shows them all and drops the request.
        .onChange(of: requested, initial: true) { _, value in
            guard value != nil else { return }
            if isPeople {
                requests.peopleFilter = nil
            } else {
                requests.companiesFilter = nil
            }
        }
        .task(id: store.changes) {
            guard let page = try? await store.lists(search: nil, cursor: nil, kind: kind, limit: 50) else { return }
            lists = page.items
            // The chosen list was renamed or deleted elsewhere.
            if let chosen = chosenList { chosenList = page.items.first { $0.id == chosen.id } }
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

    /// The web grid's default columns after the name (`person-grid-config.ts`,
    /// `company-grid-config.ts`), with its widths and icons.
    private var tableColumns: [RecordTableColumn<ContactListItem>] {
        if isPeople {
            return [
                RecordTableColumn(id: "title", title: CRMStrings.contactsColumnTitle, icon: "lucide-briefcase", width: 180) { $0.detail },
                RecordTableColumn(id: "email", title: CRMStrings.contactsColumnEmail, icon: "lucide-mail", width: 220) { $0.email },
                RecordTableColumn(id: "phone", title: CRMStrings.contactsColumnPhone, icon: "lucide-phone", width: 150) { $0.directPhone },
                RecordTableColumn(id: "status", title: CRMStrings.contactsColumnStatus, icon: "lucide-circle-check", width: 140, style: .status) { $0.status },
            ]
        }
        return [
            RecordTableColumn(id: "email", title: CRMStrings.contactsColumnEmail, icon: "lucide-mail", width: 220) { $0.email },
            RecordTableColumn(id: "phone", title: CRMStrings.contactsColumnPhone, icon: "lucide-phone", width: 150) { $0.directPhone },
            RecordTableColumn(id: "industry", title: CRMStrings.contactsColumnIndustry, icon: "lucide-factory", width: 160) { $0.detail },
            RecordTableColumn(id: "status", title: CRMStrings.contactsColumnStatus, icon: "lucide-circle-check", width: 130, style: .status) { $0.status },
            RecordTableColumn(id: "website", title: CRMStrings.contactsColumnDomains, icon: "lucide-globe", width: 200, style: .link) { $0.domain },
            RecordTableColumn(id: "location", title: CRMStrings.contactsColumnLocation, icon: "lucide-map-pin", width: 180) { $0.location },
        ]
    }

    /// Android's long-press sheet: call and email when the record has them, edit, archive and delete.
    private func actions(_ item: ContactListItem) -> [SheetAction] {
        var actions: [SheetAction] = []
        if let phone = item.phone {
            actions.append(SheetAction(CRMStrings.commonCall, tag: "row-call", icon: "lucide-phone") {
                let digits = phone.filter { $0.isNumber || $0 == "+" }
                if let url = URL(string: "tel:\(digits)") { openURL(url) }
            })
        }
        if let email = item.email {
            actions.append(SheetAction(CRMStrings.commonEmail, tag: "row-email", icon: "lucide-mail") {
                if let url = URL(string: "mailto:\(email)") { openURL(url) }
            })
        }
        actions.append(SheetAction(CRMStrings.commonEdit, tag: "row-edit", icon: "lucide-pencil") {
            openRecord(item, edit: true)
        })
        if let chosen = chosenList {
            actions.append(SheetAction(CRMStrings.contactsRemoveFromList, tag: "row-remove-from-list", icon: "lucide-circle-minus") {
                removeFromList(item, chosen)
            })
            return actions
        }
        actions.append(SheetAction(
            item.archived ? CRMStrings.recordsUnarchive : CRMStrings.recordsArchive,
            tag: "row-archive",
            icon: item.archived ? "lucide-archive-restore" : "lucide-archive"
        ) {
            archive(item)
        })
        actions.append(SheetAction(CRMStrings.commonDelete, tag: "row-delete", destructive: true, icon: "lucide-trash-2") {
            deleting = item
        })
        return actions
    }

    /// The header's filter: every company (or person), or one of the workspace's lists of them.
    @ViewBuilder
    private var listChoices: some View {
        Button {
            chosenList = nil
        } label: {
            let all = isPeople ? CRMStrings.contactsAllPeople : CRMStrings.contactsAllCompanies
            if chosenList == nil { Label(all, image: "lucide-check") } else { Text(all) }
        }
        .tagged("list-all")
        if !lists.isEmpty {
            Section(CRMStrings.listsTitle) {
                ForEach(lists) { option in
                    Button {
                        chosenList = option
                    } label: {
                        let count = isPeople ? CRMStrings.listsMemberCountPerson(option.memberCount) : CRMStrings.listsMemberCountCompany(option.memberCount)
                        if chosenList?.id == option.id {
                            Label(option.name, image: "lucide-check")
                        } else {
                            Text(option.name)
                        }
                        Text(count)
                    }
                    .tagged("list-option")
                }
            }
        }
        Section {
            Button {
                nav.open(.lists)
            } label: {
                Label(CRMStrings.contactsManageLists, image: "lucide-list")
            }
            .tagged("list-manage")
        }
    }

    @MainActor
    private func removeFromList(_ item: ContactListItem, _ chosen: CRMList) {
        Task {
            do {
                try await store.removeListMember(chosen.id, entityId: item.id)
                list.remove { $0.id == item.id }
            } catch is CancellationError {
                // Nothing to tell.
            } catch {
                nav.notify(CRMFailure.from(error).text)
            }
        }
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
