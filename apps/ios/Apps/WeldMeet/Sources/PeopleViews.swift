import QuickLook
import SwiftUI
import WeldCore
import WeldUI

/// The workspace's contacts (WeldCRM), as on the web's People page; search is in the header.
struct PeopleView: View {
    let account: MeetAccount
    @State private var paged: Paged<Contact>
    @State private var filter = PeopleFilter()

    init(account: MeetAccount, store: MeetStore) {
        self.account = account
        _paged = State(initialValue: Paged<Contact> { query, cursor in
            let page = try await store.people(search: query, cursor: cursor)
            return Page(items: page.contacts, hasMore: page.hasMore, cursor: page.cursor)
        })
    }

    var body: some View {
        PagedList(paged: paged, identifier: "people-list") {
            EmptyStateView(systemImage: "person.2", title: MeetStrings.peopleEmpty, description: MeetStrings.peopleEmptyDescription)
        } content: { contacts in
            let shown = contacts.filter(filter.matches)
            if shown.isEmpty {
                FilteredEmptyView(title: MeetStrings.peopleFilterNoResults) { filter = PeopleFilter() }
            } else {
                ForEach(shown) { contact in
                    ContactListRow(contact: contact)
                        .meetListRow(first: contact.id == shown.first?.id)
                        .onAppear { if contact.id == shown.last?.id { paged.reachedEnd() } }
                }
            }
            PagedFill(paged: paged, shown: shown.count)
        }
        .environment(\.defaultMinListRowHeight, 0)
        .meetHeader(account) {
            HeaderFilterMenu(active: filter.active, identifier: "people-filter") {
                FilterPicker(options: PersonReach.allCases, selection: $filter.reach, label: reachLabel)
                // The roles of the people loaded so far, A to Z, in a submenu.
                Picker(selection: $filter.role) {
                    Text(MeetStrings.peopleFilterAllRoles).tag(String?.none)
                    ForEach(roles, id: \.self) { role in
                        Text(role).tag(String?.some(role))
                    }
                } label: {
                    Label(MeetStrings.peopleFilterRole, image: "lucide-briefcase")
                    Text(filter.role ?? MeetStrings.peopleFilterAllRoles)
                }
                .pickerStyle(.menu)
                .accessibilityIdentifier("people-filter-role")
            }
        }
        .task { await paged.refresh() }
    }

    private var roles: [String] {
        Array(Set((paged.items ?? []).compactMap(\.jobTitle))).sorted { $0.localizedStandardCompare($1) == .orderedAscending }
    }

    private func reachLabel(_ reach: PersonReach) -> String {
        switch reach {
        case .everyone: MeetStrings.peopleFilterEveryone
        case .withEmail: MeetStrings.peopleFilterWithEmail
        case .withPhone: MeetStrings.peopleFilterWithPhone
        }
    }
}

/// A contact in a list: avatar and name; tapping opens them on the tab's stack.
struct ContactListRow: View {
    let contact: Contact

    @Environment(MeetNavigator.self) private var nav

    var body: some View {
        Button {
            nav.push(.person(contact.id))
        } label: {
            HStack(spacing: Tokens.Spacing.m) {
                AvatarView(name: contact.name, url: contact.avatar.flatMap(URL.init(string:)), size: 36)
                Text(contact.name)
                    .font(.inter(.subheadline, weight: .medium))
                    .foregroundStyle(Tokens.Palette.foreground)
                    .lineLimit(1)
                Spacer(minLength: 0)
            }
            .padding(.horizontal, Tokens.Spacing.l)
            .padding(.vertical, 10)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("person-row")
    }
}

/// A contact, drawn as WeldCRM draws a person: their name beside the back
/// button, a meeting with them now and a ⋮ (write, call) on the right, then
/// the platform's person panel (`person-panel.tsx`): Details with every field
/// in the panel's order, their companies, and their meetings.
struct PersonView: View {
    let store: MeetStore
    let id: String
    let onMeetNow: (Contact) async throws -> Void

    @Environment(MeetNavigator.self) private var nav
    @Environment(Toaster.self) private var toaster
    @Environment(\.openURL) private var openURL
    @State private var person: Contact?
    @State private var personError: APIError?
    @State private var companies: [PersonCompany]?
    @State private var statuses: [ContactStatus] = []
    @State private var members: [WorkspaceMember] = []
    @State private var meetings: [Meeting]?
    @State private var error: APIError?
    @State private var starting = false
    @State private var activeTab = "details"
    @State private var others: PersonTabsModel

    init(store: MeetStore, id: String, onMeetNow: @escaping (Contact) async throws -> Void) {
        self.store = store
        self.id = id
        self.onMeetNow = onMeetNow
        _others = State(initialValue: PersonTabsModel(store: store, personID: id))
    }

    var body: some View {
        let contact = person ?? store.cachedContact(id)
        page(contact)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(Tokens.Palette.background)
            // The name sits beside the back button (the panel's header), not in the middle.
            .navigationTitle("")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                if let contact {
                    identityItem(contact)
                    ToolbarItemGroup(placement: .topBarTrailing) {
                        if contact.email != nil {
                            meetNowButton(contact)
                        }
                        if contact.email != nil || contact.phone != nil {
                            actionsMenu(contact)
                        }
                    }
                }
            }
            .accessibilityIdentifier("person")
            .task { await load() }
            // Again when the contact arrives: the Emails tab searches by their address.
            .task(id: TabLoad(tab: activeTab, loaded: contact != nil, email: contact?.email)) {
                if activeTab == "emails", contact == nil { return }
                await others.load(activeTab, email: contact?.email)
            }
    }

    // MARK: Header

    @ToolbarContentBuilder
    private func identityItem(_ contact: Contact) -> some ToolbarContent {
        if #available(iOS 26.0, *) {
            ToolbarItem(placement: .topBarLeading) { identity(contact) }
                .sharedBackgroundVisibility(.hidden)
        } else {
            ToolbarItem(placement: .topBarLeading) { identity(contact) }
        }
    }

    /// Their initials in a glass circle the size of the back button, the name beside it.
    private func identity(_ contact: Contact) -> some View {
        RecordNameWidth(cap: 180) {
            HStack(spacing: Tokens.Spacing.s) {
                RecordAvatar(initials: AvatarView.initials(of: contact.name), size: 30, extraRounding: 3, letterScale: 0.42)
                    .frame(width: 44, height: 44)
                    .avatarGlass()
                Text(contact.name)
                    .font(.inter(size: 15, weight: .semibold))
                    .foregroundStyle(Tokens.Palette.foreground)
                    .lineLimit(1)
            }
        }
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isHeader)
        .accessibilityIdentifier("person-name")
    }

    /// A meeting with them now: starts one and mails them the link.
    private func meetNowButton(_ contact: Contact) -> some View {
        Button {
            meetNow(contact)
        } label: {
            LucideIcon("lucide-video")
        }
        .disabled(starting)
        .accessibilityLabel(MeetStrings.peopleMeetNow)
        .accessibilityHint(MeetStrings.peopleMeetNowHint)
        .accessibilityIdentifier("person-meet-now")
    }

    /// One glass ⋮, as WeldCRM's: write to them, call them.
    private func actionsMenu(_ contact: Contact) -> some View {
        Menu {
            Section {
                if let link = contact.email.flatMap(RecordLinks.mail) {
                    Button {
                        openURL(link)
                    } label: {
                        Label(MeetStrings.peopleWriteEmail, image: "lucide-mail")
                    }
                    .accessibilityIdentifier("person-write-email")
                }
                if let link = contact.phone.flatMap(RecordLinks.phone) {
                    Button {
                        openURL(link)
                    } label: {
                        Label(MeetStrings.peopleCall, image: "lucide-phone")
                    }
                    .accessibilityIdentifier("person-call")
                }
            }
        } label: {
            LucideIcon("lucide-ellipsis-vertical")
        }
        .accessibilityLabel(MeetStrings.meetingMoreActions)
        .accessibilityIdentifier("person-actions")
    }

    // MARK: Page

    /// The person panel's tabs, in its order.
    private func tabs() -> [RecordTab] {
        [
            RecordTab(key: "details", label: MeetStrings.meetingDetails, icon: "lucide-chart-no-axes-gantt"),
            RecordTab(key: "activity", label: MeetStrings.peopleTabsActivity, icon: "lucide-square-activity", count: others.activity?.count),
            RecordTab(key: "companies", label: MeetStrings.peopleCompanies, icon: "lucide-building", count: companies.map(\.count)),
            RecordTab(key: "emails", label: MeetStrings.peopleTabsEmails, icon: "lucide-mail", count: others.emails?.count),
            RecordTab(key: "calls", label: MeetStrings.peopleTabsCalls, icon: "lucide-phone", count: others.calls?.count),
            RecordTab(key: "deals", label: MeetStrings.peopleTabsDeals, icon: "lucide-square-kanban", count: others.deals?.count),
            RecordTab(key: "notes", label: MeetStrings.peopleTabsNotes, icon: "lucide-sticky-note", count: others.notes?.count),
            RecordTab(key: "meetings", label: MeetStrings.peopleMeetings, icon: "lucide-video", count: meetings.map(\.count)),
            RecordTab(key: "tasks", label: MeetStrings.peopleTabsTasks, icon: "lucide-square-check", count: others.tasks?.count),
            RecordTab(key: "files", label: MeetStrings.peopleTabsFiles, icon: "lucide-folder", count: others.files?.count),
            RecordTab(key: "history", label: MeetStrings.peopleTabsHistory, icon: "lucide-history"),
        ]
    }

    private func page(_ contact: Contact?) -> some View {
        List {
            // The tabs draw the line under them: no second one above the first row.
            Section {
                switch activeTab {
                case "details": detailsTab(contact)
                case "companies": companiesTab()
                case "meetings": meetingsTab()
                default: PersonTabRows(tab: activeTab, model: others, email: contact?.email)
                }
            }
            .listSectionSeparator(.hidden, edges: .top)
        }
        .listStyle(.plain)
        .scrollContentBackground(.hidden)
        .background(Tokens.Palette.background)
        .environment(\.defaultMinListRowHeight, 0)
        .recordTabsOnTop(RecordTabs(tabs: tabs(), active: activeTab) { activeTab = $0 })
        .quickLookPreview($others.preview)
        .sheet(item: $others.openTask) { task in
            MeetTaskSheet(model: others, task: task) { record in
                // Its company opens as the other records do; this contact is already open.
                if record.isCompany {
                    nav.push(.record(.company(record.id)))
                } else if record.id != id {
                    nav.push(.person(record.id))
                }
            }
        }
        .contentMargins(.bottom, 40, for: .scrollContent)
        .refreshable {
            await load()
            await others.load(activeTab, email: (person ?? store.cachedContact(id))?.email, force: true)
        }
    }

    // MARK: Details

    /// Every field of the platform's person panel, in its order; an empty one shows a dash.
    @ViewBuilder
    private func detailsTab(_ contact: Contact?) -> some View {
        if let contact {
            VStack(alignment: .leading, spacing: 4) {
                textRow("lucide-bookmark", MeetStrings.peopleFirstName, contact.firstName, tag: "detail-first-name")
                textRow("lucide-bookmark", MeetStrings.peopleLastName, contact.lastName, tag: "detail-last-name")
                textRow("lucide-briefcase", MeetStrings.peopleJobTitle, contact.jobTitle, tag: "detail-job-title")
                textRow("lucide-briefcase", MeetStrings.peopleDepartment, contact.department, tag: "detail-department")
                textRow("lucide-sticky-note", MeetStrings.peopleNotes, contact.notes, tag: "detail-notes", wraps: true)
                linkRow("lucide-mail", MeetStrings.peopleEmail, contact.email, tag: "detail-email", url: RecordLinks.mail)
                linkRow("lucide-phone", MeetStrings.peoplePhone, contact.directPhone, tag: "detail-phone", url: RecordLinks.phone)
                linkRow("lucide-phone", MeetStrings.peopleMobile, contact.mobilePhone, tag: "detail-mobile", url: RecordLinks.phone)
                memberRow("lucide-user", MeetStrings.peopleOwner, contact.ownerID, tag: "detail-owner")
                memberRow("lucide-briefcase", MeetStrings.peopleManager, contact.accountManagerID, tag: "detail-account-manager")
                tagsRow(contact.tags)
                statusRow(contact.status)
                textRow("lucide-smile", MeetStrings.peopleLifecycle, RecordLabels.lifecycle(contact.lifecycleStage), tag: "detail-lifecycle-stage")
                textRow("lucide-languages", MeetStrings.peopleLanguage, MeetLogic.languageName(contact.language), tag: "detail-language")
                linkRow("lucide-external-link", MeetStrings.peopleLinkedin, contact.linkedinURL, tag: "detail-linkedin-url", url: RecordLinks.web)
                textRow("lucide-map-pin", MeetStrings.peopleAddress, MeetLogic.formatAddress(contact.address), tag: "detail-address", wraps: true)
            }
            .padding(Tokens.Spacing.l)
            .frame(maxWidth: .infinity, alignment: .leading)
            .recordRow(insets: EdgeInsets())
            .listRowSeparator(.hidden)
        } else if personError != nil {
            LoadErrorView(error: personError) { await load() }
                .listRowSeparator(.hidden)
        } else {
            loading()
        }
    }

    private func textRow(_ icon: String, _ label: String, _ text: String?, tag: String, wraps: Bool = false) -> some View {
        PropertyRow(icon: icon, label: label, tag: tag) {
            value(text, wraps: wraps)
        }
    }

    /// Email, phone and LinkedIn: the value opens it.
    private func linkRow(_ icon: String, _ label: String, _ text: String?, tag: String, url: (String) -> URL?) -> some View {
        let link = text.flatMap(url)
        return PropertyRow(icon: icon, label: label, tag: tag, onTap: link.map { target in { openURL(target) } }) {
            value(text, link: link != nil)
        }
    }

    /// The owner or account manager: their picture and name.
    private func memberRow(_ icon: String, _ label: String, _ userID: String?, tag: String) -> some View {
        let member = userID.flatMap { id in members.first { $0.userID == id } }
        return PropertyRow(icon: icon, label: label, tag: tag) {
            if let member, !member.name.isEmpty {
                HStack(spacing: 6) {
                    AvatarView(name: member.name, url: member.picture.flatMap(URL.init(string:)), size: 18)
                    value(member.name)
                }
            } else {
                value(nil)
            }
        }
    }

    private func tagsRow(_ tags: [String]) -> some View {
        PropertyRow(icon: "lucide-tag", label: MeetStrings.peopleTags, tag: "detail-tags") {
            if tags.isEmpty {
                value(nil)
            } else {
                TagFlow(spacing: 4) {
                    ForEach(tags, id: \.self) { tag in
                        Text(tag)
                            .font(.inter(size: 12, weight: .medium))
                            .foregroundStyle(Tokens.Palette.foreground)
                            .lineLimit(1)
                            .padding(.horizontal, 8)
                            .frame(height: 22)
                            .background(Tokens.Palette.muted, in: RoundedRectangle(cornerRadius: 4, style: .continuous))
                    }
                }
                .padding(.vertical, 5)
            }
        }
    }

    private func statusRow(_ status: String?) -> some View {
        PropertyRow(icon: "lucide-flag", label: MeetStrings.peopleStatus, tag: "detail-status") {
            if let status {
                let own = statuses.first { $0.slug == status }
                StatusBadge(own?.name ?? RecordLabels.status(status), color: RecordLabels.statusTint(status, own: own))
                    .lineLimit(1)
            } else {
                value(nil)
            }
        }
    }

    private func value(_ text: String?, link: Bool = false, wraps: Bool = false) -> some View {
        PropertyText(text, link: link, wraps: wraps)
    }

    // MARK: Companies

    @ViewBuilder
    private func companiesTab() -> some View {
        if let companies {
            if companies.isEmpty {
                emptyNote(MeetStrings.peopleNoCompanies)
            }
            ForEach(companies) { company in
                Button {
                    nav.push(.record(.company(company.companyID)))
                } label: {
                    companyRow(company)
                }
                .buttonStyle(.plain)
                .meetListRow(first: company.id == companies.first?.id)
            }
        } else {
            loading()
        }
    }

    private func companyRow(_ company: PersonCompany) -> some View {
        HStack(spacing: Tokens.Spacing.m) {
            AvatarView(name: company.name, url: company.avatar.flatMap(URL.init(string:)), size: 36)
            VStack(alignment: .leading, spacing: 4) {
                Text(company.name)
                    .font(.inter(.subheadline, weight: .medium))
                    .foregroundStyle(Tokens.Palette.foreground)
                    .lineLimit(1)
                let supporting = [company.role, company.industry].compactMap { $0 }.joined(separator: " · ")
                if !supporting.isEmpty {
                    Text(supporting)
                        .font(.inter(.footnote))
                        .foregroundStyle(Tokens.Palette.mutedForeground)
                        .lineLimit(1)
                }
            }
            Spacer(minLength: 0)
            if company.isPrimary {
                StatusBadge(MeetStrings.peoplePrimary, color: Tokens.Status.info)
                    .lineLimit(1)
            }
        }
        .padding(.horizontal, Tokens.Spacing.l)
        .padding(.vertical, 14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("person-company")
    }

    // MARK: Meetings

    @ViewBuilder
    private func meetingsTab() -> some View {
        if let meetings {
            if meetings.isEmpty {
                emptyNote(MeetStrings.peopleNoMeetings)
            }
            ForEach(meetings) { meeting in
                MeetingListRow(meeting: meeting, supporting: whenText(meeting)) {
                    MeetingStatusBadge(status: meeting.status)
                }
                .meetListRow(first: meeting.id == meetings.first?.id)
            }
        } else if error != nil {
            LoadErrorView(error: error) { await load() }
                .listRowSeparator(.hidden)
        } else {
            loading()
        }
    }

    // MARK: Helpers

    private func emptyNote(_ text: String) -> some View {
        Text(text)
            .font(.inter(.subheadline))
            .foregroundStyle(Tokens.Palette.mutedForeground)
            .frame(maxWidth: .infinity, alignment: .leading)
            .recordRow(insets: EdgeInsets(top: Tokens.Spacing.l, leading: Tokens.Spacing.l, bottom: Tokens.Spacing.l, trailing: Tokens.Spacing.l))
            .listRowSeparator(.hidden)
    }

    private func loading() -> some View {
        ProgressView()
            .frame(maxWidth: .infinity)
            .padding(.vertical, Tokens.Spacing.xl)
            .listRowSeparator(.hidden)
    }

    private func load() async {
        async let full: Contact? = try? store.person(id)
        async let links: [PersonCompany]? = try? store.personCompanies(id)
        async let statusList = store.contactStatuses()
        async let memberList = store.workspaceMembers()
        do {
            meetings = try await store.meetings(view: nil, personID: id).meetings
            error = nil
        } catch {
            if !Task.isCancelled { self.error = APIError.from(error) }
        }
        if let found = await full {
            person = found
            personError = nil
        } else if person == nil, store.cachedContact(id) == nil, !Task.isCancelled {
            personError = APIError(status: nil, code: nil)
        }
        companies = await links ?? companies ?? []
        statuses = await statusList
        members = await memberList
    }

    private func meetNow(_ contact: Contact) {
        starting = true
        Task {
            do {
                try await onMeetNow(contact)
            } catch {
                toaster.show(MeetStrings.meetingActionFailed)
            }
            starting = false
        }
    }
}

/// Tags side by side, onto the next line when they don't fit.
struct TagFlow: Layout {
    var spacing: CGFloat

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let rows = arrange(width: proposal.width ?? .infinity, subviews)
        let width = rows.map(\.width).max() ?? 0
        let height = rows.map(\.height).reduce(0, +) + spacing * CGFloat(max(rows.count - 1, 0))
        return CGSize(width: width, height: height)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        var y = bounds.minY
        for row in arrange(width: bounds.width, subviews) {
            var x = bounds.minX
            for index in row.items {
                let size = subviews[index].sizeThatFits(.unspecified)
                subviews[index].place(at: CGPoint(x: x, y: y), proposal: ProposedViewSize(size))
                x += size.width + spacing
            }
            y += row.height + spacing
        }
    }

    private struct Row {
        var items: [Int] = []
        var width: CGFloat = 0
        var height: CGFloat = 0
    }

    private func arrange(width: CGFloat, _ subviews: Subviews) -> [Row] {
        var rows: [Row] = [Row()]
        for index in subviews.indices {
            let size = subviews[index].sizeThatFits(.unspecified)
            let extra = rows[rows.count - 1].items.isEmpty ? size.width : rows[rows.count - 1].width + spacing + size.width
            if extra > width, !rows[rows.count - 1].items.isEmpty {
                rows.append(Row())
            }
            var row = rows[rows.count - 1]
            row.width = row.items.isEmpty ? size.width : row.width + spacing + size.width
            row.height = max(row.height, size.height)
            row.items.append(index)
            rows[rows.count - 1] = row
        }
        return rows
    }
}
