import SwiftUI
import WeldCore
import WeldUI

// A company or a person as the platform's object panel draws it
// (`company-panel.tsx`, `person-panel.tsx`): the avatar and name in the bar
// and the ⋮ menu (mail, call, edit, archive, delete), the panel's tabs with
// their icons, and the Details tab as property rows. The record chat, the
// platform's chat sidebar, is the last tab. `ui/RecordScreen.kt` in the
// Android app.

/// The panel's tabs in the platform's order (`company-tabs.ts`,
/// `person-tabs.ts`), then the record chat; `links` is People (a company) or
/// Companies (a person).
private let recordTabs = ["details", "activity", "links", "emails", "calls", "deals", "notes", "meetings", "tasks", "files", "audit", "chat"]

/// The tab a route asked for (`?tab=`), Details for none or one the screen doesn't have.
private func initialTab(_ tab: String?) -> String {
    if tab == "people" || tab == "companies" { return "links" }
    if let tab, recordTabs.contains(tab) { return tab }
    return "details"
}

/// Each tab's Lucide icon, the platform's.
private func recordTabIcon(_ key: String, _ kind: RecordKind) -> String {
    switch key {
    case "activity": return "lucide-square-activity"
    case "links": return kind == .company ? "lucide-user" : "lucide-building"
    case "emails": return "lucide-mail"
    case "calls": return "lucide-phone"
    case "deals": return "lucide-square-kanban"
    case "notes": return "lucide-sticky-note"
    case "meetings": return "lucide-video"
    case "tasks": return "lucide-square-check"
    case "files": return "lucide-folder"
    case "audit": return "lucide-history"
    case "chat": return "lucide-message-circle"
    default: return "lucide-chart-no-axes-gantt"
    }
}

/// The record and what its screen needs beside it. `defs` is nil when it didn't load: then a save must not send custom fields.
private struct RecScreenData: Sendable {
    let record: RecordModel
    let defs: [CustomFieldDefinition]?
    let statuses: [StatusOption]
    let currency: String
    /// How many people a company has, or companies a person: the count on the People / Companies tab.
    let linkCount: Int?

    func with(record: RecordModel) -> RecScreenData {
        RecScreenData(record: record, defs: defs, statuses: statuses, currency: currency, linkCount: linkCount)
    }
}

/// The count on the People / Companies tab; nil when it can't be read.
@MainActor
private func recordLinkCount(_ store: CRMStore, kind: RecordKind, id: String) async -> Int? {
    if kind == .person {
        return try? await store.personCompanies(id).count
    }
    return try? await store.companyPeople(id).count
}

/// The record, and beside it the reads that may fail without failing the screen.
@MainActor
private func loadRecord(_ store: CRMStore, kind: RecordKind, id: String) async throws -> RecScreenData {
    async let defs = try? await store.customFields(kind.rawValue)
    async let statuses = try? await store.customerStatuses()
    async let currency = store.workspaceCurrency()
    async let linkCount = recordLinkCount(store, kind: kind, id: id)
    let record: RecordModel
    if kind == .company {
        record = RecordModel.of(try await store.company(id))
    } else {
        record = RecordModel.of(try await store.person(id))
    }
    return RecScreenData(
        record: record,
        defs: await defs,
        statuses: await statuses ?? [],
        currency: await currency,
        linkCount: await linkCount
    )
}

/// A company or person: its profile, the Details form, and the tabs below.
/// `RecordScreen(repository, kind, id, name, tab, startEditing, nav)`.
struct RecordView: View {
    let store: CRMStore
    let kind: RecordKind
    let id: String
    let name: String?
    let tab: String?
    let startEditing: Bool
    let nav: CRMNav

    @State private var loader = Loader<RecScreenData>()
    @State private var membersLoader = Loader<[Member]>()
    @State private var activeTab: String
    @State private var editing: Bool
    @State private var form: RecordForm?
    @State private var customEdits: CustomFieldEdits?
    @State private var errors: [String: FieldError] = [:]
    @State private var serverErrors: [String: String] = [:]
    @State private var saving = false
    @State private var picker: RecordDetailsPicker?
    @State private var confirmDelete = false
    @State private var refreshTick = 0

    @Environment(\.openURL) private var openURL

    init(store: CRMStore, kind: RecordKind, id: String, name: String?, tab: String?, startEditing: Bool, nav: CRMNav) {
        self.store = store
        self.kind = kind
        self.id = id
        self.name = name
        self.tab = tab
        self.startEditing = startEditing
        self.nav = nav
        _activeTab = State(initialValue: initialTab(tab))
        _editing = State(initialValue: startEditing)
    }

    private var company: Bool { kind == .company }

    private var members: [Member]? { membersLoader.data ?? store.cachedMembers() }

    private var displayName: String {
        if let recordName = loader.data?.record.name, !recordName.trimmed.isEmpty { return recordName }
        return name ?? (company ? CRMStrings.companyTitle : CRMStrings.personTitle)
    }

    private var statusChoices: [SheetOption] { statusOptions(loader.data?.statuses) }

    /// Opened with `?edit=true` and the record is there: time for the form.
    private var needsForm: Bool { editing && form == nil && loader.data != nil }

    var body: some View {
        content
            // Reading, the name sits beside the back button (the panel's header), not in the middle.
            .navigationTitle(editing ? (company ? CRMStrings.companyEditTitle : CRMStrings.personEditTitle) : "")
            .navigationBarTitleDisplayMode(.inline)
            // Back while editing cancels the edit (Android's BackHandler): the bar's Cancel does that here.
            .navigationBarBackButtonHidden(editing)
            .toolbar {
                if !editing {
                    identityItem
                }
                if let data = loader.data {
                    ToolbarItemGroup(placement: .topBarTrailing) {
                        if editing {
                            RecordHeaderActions(
                                editing: true,
                                saving: saving,
                                onCancel: { cancelEdit() },
                                onSave: { save() },
                                onEdit: {},
                                onDelete: {}
                            )
                        } else {
                            headerButtons(data.record)
                        }
                    }
                }
            }
            .loads(loader, store: store, id: AnyHashable("\(kind.rawValue):\(id)")) { [store, kind, id] in
                try await loadRecord(store, kind: kind, id: id)
            }
            .loads(membersLoader, store: store) { [store] in
                try await store.members()
            }
            .onChange(of: needsForm, initial: true) { _, needs in
                if needs, let current = loader.data { beginEdit(current) }
            }
            .sheet(item: $picker) { which in
                pickerSheet(which)
            }
            .confirmDialog(
                company ? CRMStrings.companyDeleteTitle : CRMStrings.personDeleteTitle,
                isPresented: $confirmDelete,
                message: company ? CRMStrings.companyDeleteMessage(name: displayName) : CRMStrings.personDeleteMessage(name: displayName),
                confirm: CRMStrings.commonDelete,
                destructive: true
            ) {
                remove()
            }
    }

    @ViewBuilder
    private var content: some View {
        if let data = loader.data {
            if editing, let values = form {
                editView(data, values)
            } else {
                readView(data)
            }
        } else if loader.state.error != nil {
            LoadErrorView(error: loader.state.error) { loader.retry() }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .background(Tokens.Palette.background)
        } else {
            ProgressView()
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .background(Tokens.Palette.background)
        }
    }

    private func editView(_ data: RecScreenData, _ values: RecordForm) -> some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                RecordProfileHeader(name: displayName, subtitle: nil, archived: data.record.archivedAt != nil, phone: nil, email: nil)
                RecordDetailsEdit(
                    store: store,
                    kind: kind,
                    form: Binding(get: { form ?? values }, set: { form = $0 }),
                    errors: errors,
                    serverErrors: serverErrors,
                    defs: data.defs,
                    storedCustomFields: data.record.customFields,
                    customEdits: customEdits,
                    members: members,
                    statusOptions: statusChoices,
                    onOpenPicker: { picker = $0 }
                )
                BottomSpace()
            }
            .padding(.horizontal, Tokens.Spacing.l)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .scrollDismissesKeyboard(.interactively)
        .background(Tokens.Palette.background)
    }

    private func readView(_ data: RecScreenData) -> some View {
        let record = data.record
        let tabs = ScrollTabs(
            recordTabs.map { key in
                Choice(key, recordTabLabel(key, kind), icon: recordTabIcon(key, kind), count: key == "links" ? data.linkCount : nil)
            },
            active: activeTab
        ) { activeTab = $0 }
        return List {
            if record.archivedAt != nil {
                StatusBadge(CRMStrings.recordsArchived, color: Tokens.Palette.mutedForeground)
                    .tagged("record-archived")
                    .crmRow()
                    .listRowSeparator(.hidden)
            }
            if activeTab == "details" {
                Section {
                    RecordPropertiesView(
                        record: record,
                        defs: data.defs,
                        members: members,
                        statusOptions: statusChoices,
                        onEdit: { beginEdit(data) }
                    )
                    .crmRow(insets: EdgeInsets())
                    .listRowSeparator(.hidden)
                } header: {
                    RecordTabsHeader(tabs: tabs)
                }
            } else {
                RecordPanel(
                    tab: activeTab,
                    store: store,
                    record: record.ref,
                    email: record.email,
                    phone: record.callNumber,
                    currency: data.currency,
                    members: members,
                    refreshTick: refreshTick,
                    tabs: tabs,
                    nav: nav
                )
            }
        }
        .crmList()
        // A plain list keeps 22 points above a section header until it pins.
        // A hair of negative margin has the tabs' header count as pinned from
        // the start: at the top of the page the tabs sit where they stay when
        // it's scrolled, right under the header's buttons.
        .contentMargins(.top, -1, for: .scrollContent)
        .contentMargins(.bottom, 40, for: .scrollContent)
        .refreshable {
            refreshTick += 1
            await loader.refresh()
        }
    }

    // MARK: Header

    /// The panel's header beside the back button, as WeldChat's chat header:
    /// the avatar in its own glass circle the size of the back button's, the
    /// name beside it without glass.
    @ToolbarContentBuilder
    private var identityItem: some ToolbarContent {
        if #available(iOS 26.0, *) {
            ToolbarItem(placement: .topBarLeading) { identity }
                .sharedBackgroundVisibility(.hidden)
        } else {
            ToolbarItem(placement: .topBarLeading) { identity }
        }
    }

    private var identity: some View {
        // The bar proposes no width: cap the name so the buttons keep their room.
        RecordNameWidth(cap: 230) {
            HStack(spacing: Tokens.Spacing.s) {
                // WeldChat's chat header: 30 points, its rounding plus 3, the letters at 42 %.
                TableAvatar(
                    initials: company ? String(displayName.prefix(1)).uppercased() : AvatarView.initials(of: displayName),
                    size: 30,
                    extraRounding: 3,
                    letterScale: 0.42
                )
                .frame(width: 44, height: 44)
                .avatarGlass()
                Text(displayName)
                    .font(.inter(size: 15, weight: .semibold))
                    .foregroundStyle(Tokens.Palette.foreground)
                    .lineLimit(1)
            }
        }
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isHeader)
        .tagged("record-name")
    }

    /// One glass ⋮ button. Its menu: mail and call (only with an address or a
    /// number, as the platform's header buttons), then edit, log activity,
    /// archive and delete.
    @ViewBuilder
    private func headerButtons(_ record: RecordModel) -> some View {
        Menu {
            let mail = record.email.trimmed.isEmpty ? nil : RecordLinks.email(record.email)
            let dial = RecordLinks.dial(record.callNumber)
            if mail != nil || dial != nil {
                Section {
                    if let mail {
                        Button {
                            open(mail)
                        } label: {
                            Label(CRMStrings.recordsPanelComposeEmail, image: "lucide-mail")
                        }
                        .tagged("record-email")
                    }
                    if let dial {
                        Button {
                            open(dial)
                        } label: {
                            Label(CRMStrings.commonCall, image: "lucide-phone")
                        }
                        .tagged("record-call")
                    }
                }
            }
            Button {
                if let data = loader.data { beginEdit(data) }
            } label: {
                Label(CRMStrings.commonEdit, image: "lucide-pencil")
            }
            .tagged("record-edit")
            Button {
                nav.open(.newActivity(record: record.ref))
            } label: {
                Label(CRMStrings.activityTitle, image: "lucide-square-activity")
            }
            .tagged("record-log-activity")
            Button {
                toggleArchive()
            } label: {
                Label(
                    record.archivedAt != nil ? CRMStrings.recordsUnarchive : CRMStrings.recordsArchive,
                    image: record.archivedAt != nil ? "lucide-archive-restore" : "lucide-archive"
                )
            }
            .tagged("record-archive")
            Divider()
            Button(role: .destructive) {
                confirmDelete = true
            } label: {
                Label(CRMStrings.commonDelete, image: "lucide-trash-2")
            }
            .tagged("record-delete")
        } label: {
            LucideIcon("lucide-ellipsis-vertical")
        }
        .accessibilityLabel(CRMStrings.recordsPanelMoreActions)
        .tagged("record-actions")
    }

    /// The Details form's pickers.
    @ViewBuilder
    private func pickerSheet(_ which: RecordDetailsPicker) -> some View {
        if let values = form {
            switch which {
            case .owner:
                MemberPickerSheet(store: store, title: CRMStrings.recordsOwner, selected: Set([values.ownerId].compactMap { $0 }), multiple: false) { ids in
                    form?.ownerId = ids.first
                    picker = nil
                }
            case .manager:
                MemberPickerSheet(store: store, title: CRMStrings.recordsManager, selected: Set([values.accountManagerId].compactMap { $0 }), multiple: false) { ids in
                    form?.accountManagerId = ids.first
                    picker = nil
                }
            case .status:
                OptionSheet(
                    company ? CRMStrings.companyStatus : CRMStrings.personStatus,
                    options: statusChoices,
                    selected: values.status.isEmpty ? [] : [values.status]
                ) { value in
                    form?.status = value ?? ""
                    picker = nil
                }
            case .lifecycle:
                OptionSheet(
                    CRMStrings.recordsLifecycleStage,
                    options: CRMLogic.lifecycleStages.map { SheetOption(value: $0, label: lifecycleLabel($0)) },
                    selected: Set([values.lifecycleStage].compactMap { $0 }),
                    allowNone: true
                ) { value in
                    form?.lifecycleStage = value
                    picker = nil
                }
            case .language:
                OptionSheet(
                    CRMStrings.recordsLanguage,
                    options: CRMLogic.languageOptions().map { SheetOption(value: $0.code, label: $0.name) },
                    selected: values.language.isEmpty ? [] : [values.language],
                    allowNone: true
                ) { value in
                    form?.language = value ?? ""
                    picker = nil
                }
            }
        }
    }

    // MARK: Actions

    private func beginEdit(_ current: RecScreenData) {
        form = RecordForm.of(current.record)
        customEdits = CustomFieldEdits(defs: current.defs ?? [], stored: current.record.customFields)
        errors = [:]
        serverErrors = [:]
        activeTab = "details"
        editing = true
    }

    private func cancelEdit() {
        errors = [:]
        serverErrors = [:]
        editing = false
        form = nil
        customEdits = nil
    }

    private func save() {
        guard let current = loader.data, let values = form else { return }
        let found = validateRecordForm(kind, values)
        var custom: CustomFieldValues?
        var customInvalid = false
        if let defs = current.defs, let edits = customEdits {
            custom = edits.result(defs: defs, stored: current.record.customFields)
            customInvalid = custom == nil
        }
        errors = found
        serverErrors = [:]
        guard found.isEmpty, !customInvalid else { return }
        saving = true
        Task {
            do {
                let updated: RecordModel
                if company {
                    updated = RecordModel.of(try await store.updateCompany(id, companyInput(values, current.record, custom)))
                } else {
                    updated = RecordModel.of(try await store.updatePerson(id, personInput(values, current.record, custom)))
                }
                loader.set(current.with(record: updated))
                cancelEdit()
                nav.notify(company ? CRMStrings.companySavedToast : CRMStrings.personSavedToast)
            } catch {
                let failure = CRMFailure.from(error)
                let message = failure.text(fallback: company ? CRMStrings.companySaveFailed : CRMStrings.personSaveFailed)
                // Another person already has this email: say so under the field.
                if !company, failure.api.status == 409 {
                    serverErrors = ["email": message]
                } else {
                    nav.notify(message)
                }
            }
            saving = false
        }
    }

    private func toggleArchive() {
        guard let current = loader.data?.record else { return }
        let archive = current.archivedAt == nil
        Task {
            do {
                if company {
                    try await store.setCompanyArchived(id, archived: archive)
                } else {
                    try await store.setPersonArchived(id, archived: archive)
                }
                nav.notify(archive ? CRMStrings.recordsArchivedToast : CRMStrings.recordsUnarchivedToast)
            } catch {
                nav.notify(CRMStrings.recordsArchiveFailed)
            }
        }
    }

    private func remove() {
        Task {
            do {
                if company {
                    try await store.deleteCompany(id)
                } else {
                    try await store.deletePerson(id)
                }
                nav.notify(company ? CRMStrings.companyDeletedToast : CRMStrings.personDeletedToast)
                nav.back()
                store.changed()
            } catch {
                nav.notify(CRMFailure.from(error).text(fallback: CRMStrings.contactsDeleteFailed))
            }
        }
    }

    private func open(_ url: URL?) {
        if let url { openURL(url) }
    }
}

private func recordTabLabel(_ key: String, _ kind: RecordKind) -> String {
    switch key {
    case "activity": return CRMStrings.recordsTabsActivity
    case "links": return kind == .company ? CRMStrings.recordsTabsPeople : CRMStrings.recordsTabsCompanies
    case "deals": return CRMStrings.recordsTabsDeals
    case "notes": return CRMStrings.recordsTabsNotes
    case "tasks": return CRMStrings.recordsTabsTasks
    case "emails": return CRMStrings.recordsTabsEmails
    case "calls": return CRMStrings.recordsTabsCalls
    case "meetings": return CRMStrings.recordsTabsMeetings
    case "files": return CRMStrings.recordsTabsFiles
    case "audit": return CRMStrings.recordsTabsAudit
    case "chat": return CRMStrings.recordsTabsChat
    default: return CRMStrings.recordsTabsDetails
    }
}

/// The avatar, the name, a line under it, an "Archived" badge, and the call
/// and email buttons (left out without a number or an address, and while
/// editing: `subtitle`, `phone` and `email` nil).
private struct RecordProfileHeader: View {
    let name: String
    let subtitle: String?
    let archived: Bool
    let phone: String?
    let email: String?
    var onCall: (String) -> Void = { _ in }
    var onEmail: (String) -> Void = { _ in }

    var body: some View {
        VStack(spacing: Tokens.Spacing.xs) {
            AvatarView(name: name, size: 72)
            Text(name)
                .font(.inter(.title3, weight: .semibold))
                .foregroundStyle(Tokens.Palette.foreground)
                .multilineTextAlignment(.center)
                .padding(.top, Tokens.Spacing.s)
                .tagged("record-name")
            if let subtitle, !subtitle.trimmed.isEmpty {
                Text(subtitle)
                    .font(.inter(.subheadline))
                    .foregroundStyle(Tokens.Palette.mutedForeground)
                    .multilineTextAlignment(.center)
            }
            if archived {
                StatusBadge(CRMStrings.recordsArchived, color: Tokens.Palette.mutedForeground)
                    .padding(.top, Tokens.Spacing.xs)
                    .tagged("record-archived")
            }
            if phone != nil || email != nil {
                HStack(spacing: Tokens.Spacing.m) {
                    if let phone {
                        contactButton(CRMStrings.commonCall, icon: "lucide-phone", tag: "record-call") { onCall(phone) }
                    }
                    if let email {
                        contactButton(CRMStrings.commonEmail, icon: "lucide-mail", tag: "record-email") { onEmail(email) }
                    }
                }
                .padding(.top, Tokens.Spacing.m)
            }
        }
        .frame(maxWidth: .infinity)
        .padding(.horizontal, Tokens.Spacing.l)
        .padding(.vertical, Tokens.Spacing.xl)
        .accessibilityElement(children: .contain)
        .tagged("record-profile")
    }

    /// The platform's outline button: an icon and a label.
    private func contactButton(_ label: String, icon: String, tag: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: Tokens.Spacing.s) {
                LucideIcon(icon)
                    .font(.system(size: 15, weight: .medium))
                Text(label)
                    .font(.inter(.subheadline, weight: .medium))
            }
            .foregroundStyle(Tokens.Palette.foreground)
            .padding(.horizontal, Tokens.Spacing.l)
            .frame(minHeight: 36)
            .background(Tokens.Palette.background, in: RoundedRectangle(cornerRadius: Tokens.Radius.medium))
            .overlay(
                RoundedRectangle(cornerRadius: Tokens.Radius.medium)
                    .strokeBorder(Tokens.Palette.input, lineWidth: 1)
            )
            .contentShape(Rectangle())
        }
        .buttonStyle(.borderless)
        .tagged(tag)
    }
}

/// Gives the bar's name its own width up to `cap`, then cuts it off: the bar
/// proposes no width to a toolbar item.
struct RecordNameWidth: Layout {
    let cap: CGFloat

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        guard let child = subviews.first else { return .zero }
        let width = min(child.sizeThatFits(.unspecified).width, cap)
        return child.sizeThatFits(ProposedViewSize(width: width, height: nil))
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        subviews.first?.place(at: bounds.origin, proposal: ProposedViewSize(width: bounds.width, height: bounds.height))
    }
}

extension View {
    /// The header avatar's glass circle, WeldChat's `headerGlass`.
    @ViewBuilder
    func avatarGlass() -> some View {
        if #available(iOS 26.0, *) {
            glassEffect(.regular.interactive(), in: Circle())
        } else {
            background(Tokens.Palette.secondary, in: Circle())
        }
    }
}
