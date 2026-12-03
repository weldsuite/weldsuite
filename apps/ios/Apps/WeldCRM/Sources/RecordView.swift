import SwiftUI
import WeldCore
import WeldUI

// A company or a person, like the platform's record panel: `ui/RecordScreen.kt`
// in the Android app (the Expo app's `record-screen.tsx` and `record.tsx`):
// the profile, every Details field (view and edit), archive and delete, and
// the tabs below it.

/// The tabs in the platform's order; `links` is People (a company) or Companies (a person).
private let recordTabs = ["details", "activity", "links", "deals", "notes", "tasks", "emails", "calls", "meetings", "files", "audit", "chat"]

/// The tab a route asked for (`?tab=`), Details for none or one the screen doesn't have.
private func initialTab(_ tab: String?) -> String {
    if tab == "people" || tab == "companies" { return "links" }
    if let tab, recordTabs.contains(tab) { return tab }
    return "details"
}

/// The record and what its screen needs beside it. `defs` is nil when it didn't load: then a save must not send custom fields.
private struct RecScreenData: Sendable {
    let record: RecordModel
    let defs: [CustomFieldDefinition]?
    let statuses: [StatusOption]
    let currency: String
    let primaryCompany: String?

    func with(record: RecordModel) -> RecScreenData {
        RecScreenData(record: record, defs: defs, statuses: statuses, currency: currency, primaryCompany: primaryCompany)
    }
}

/// A person's primary company (else their first one); nil for a company or when it can't be read.
@MainActor
private func primaryCompanyName(_ store: CRMStore, kind: RecordKind, id: String) async -> String? {
    guard kind == .person, let links = try? await store.personCompanies(id) else { return nil }
    return (links.first { $0.isPrimary } ?? links.first)?.name
}

/// The record, and beside it the reads that may fail without failing the screen.
@MainActor
private func loadRecord(_ store: CRMStore, kind: RecordKind, id: String) async throws -> RecScreenData {
    async let defs = try? await store.customFields(kind.rawValue)
    async let statuses = try? await store.customerStatuses()
    async let currency = store.workspaceCurrency()
    async let primaryCompany = primaryCompanyName(store, kind: kind, id: id)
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
        primaryCompany: await primaryCompany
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
    @State private var showActions = false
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
            .navigationTitle(editing ? (company ? CRMStrings.companyEditTitle : CRMStrings.personEditTitle) : displayName)
            .navigationBarTitleDisplayMode(.inline)
            // Back while editing cancels the edit (Android's BackHandler): the bar's Cancel does that here.
            .navigationBarBackButtonHidden(editing)
            .toolbar {
                if let data = loader.data {
                    ToolbarItemGroup(placement: .topBarTrailing) {
                        RecordHeaderActions(
                            editing: editing,
                            saving: saving,
                            onCancel: { cancelEdit() },
                            onSave: { save() },
                            onEdit: { beginEdit(data) },
                            onDelete: { confirmDelete = true }
                        )
                        if !editing {
                            Button {
                                showActions = true
                            } label: {
                                Image(systemName: "ellipsis.circle")
                            }
                            .accessibilityLabel(CRMStrings.recordsActions)
                            .tagged("record-actions")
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
            .actionsDialog(displayName, isPresented: $showActions, actions: recordActions)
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
        let subtitle: String
        if company {
            subtitle = record.text(.industry)
        } else {
            subtitle = [record.text(.jobTitle), data.primaryCompany ?? ""].filter { !$0.trimmed.isEmpty }.joined(separator: " · ")
        }
        let tabs = ScrollTabs(recordTabs.map { Choice($0, recordTabLabel($0, kind)) }, active: activeTab) { activeTab = $0 }
        return List {
            RecordProfileHeader(
                name: displayName,
                subtitle: subtitle,
                archived: record.archivedAt != nil,
                phone: record.callNumber.trimmed.isEmpty ? nil : record.callNumber,
                email: record.email.trimmed.isEmpty ? nil : record.email,
                onCall: { open(RecordLinks.dial($0)) },
                onEmail: { open(RecordLinks.email($0)) }
            )
            .crmRow(insets: EdgeInsets())
            .listRowSeparator(.hidden)
            if activeTab == "details" {
                Section {
                    RecordDetailsView(record: record, defs: data.defs, members: members, statusOptions: statusChoices)
                        .crmRow()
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
        .contentMargins(.bottom, 40, for: .scrollContent)
        .refreshable {
            refreshTick += 1
            await loader.refresh()
        }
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

    private var recordActions: [SheetAction] {
        guard let record = loader.data?.record else { return [] }
        return [
            SheetAction(CRMStrings.activityTitle, tag: "record-log-activity") {
                nav.open(.newActivity(record: record.ref))
            },
            SheetAction(record.archivedAt != nil ? CRMStrings.recordsUnarchive : CRMStrings.recordsArchive, tag: "record-archive") {
                toggleArchive()
            },
        ]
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
                        contactButton(CRMStrings.commonCall, systemImage: "phone", tag: "record-call") { onCall(phone) }
                    }
                    if let email {
                        contactButton(CRMStrings.commonEmail, systemImage: "envelope", tag: "record-email") { onEmail(email) }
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
    private func contactButton(_ label: String, systemImage: String, tag: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: Tokens.Spacing.s) {
                Image(systemName: systemImage)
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
