import SwiftUI
import UniformTypeIdentifiers
import WeldCore
import WeldUI

// The tabs under a company or person: `ui/RecordPanels.kt` in the Android app
// (the Expo app's `record-panels.tsx`): Activity, People / Companies, Deals,
// Notes, Tasks, Emails, Calls, Meetings, Files, Audit log and Chat. Each panel
// loads its own data while shown, again quietly when the store records a
// change, and on the screen's pull to refresh (`refreshTick`).
//
// A panel is a `Section` of the record's list: its rows, under the record's
// tabs as the pinned header. The panel's loads, sheets and dialogs hang on
// that header, the one view of a panel that is always on screen (a modifier on
// the rows would apply to every row, and a row scrolled away can't present).

/// The open tab's panel. `RecordPanel(tab, repository, record, …)` on Android.
struct RecordPanel: View {
    let tab: String
    let store: CRMStore
    let record: RecordRef
    let email: String
    let phone: String
    let currency: String
    let members: [Member]?
    let refreshTick: Int
    let tabs: ScrollTabs
    let nav: CRMNav

    var body: some View {
        switch tab {
        case "activity":
            ActivityPanel(store: store, record: record, members: members, refreshTick: refreshTick, tabs: tabs, nav: nav)
        case "links":
            LinksPanel(store: store, record: record, refreshTick: refreshTick, tabs: tabs, nav: nav)
        case "deals":
            DealsPanel(store: store, record: record, currency: currency, refreshTick: refreshTick, tabs: tabs, nav: nav)
        case "notes":
            NotesPanel(store: store, record: record, refreshTick: refreshTick, tabs: tabs, nav: nav)
        case "tasks":
            TasksPanel(store: store, record: record, refreshTick: refreshTick, tabs: tabs, nav: nav)
        case "emails":
            EmailsPanel(store: store, email: email, refreshTick: refreshTick, tabs: tabs)
        case "calls":
            CallsPanel(store: store, record: record, phone: phone, refreshTick: refreshTick, tabs: tabs)
        case "meetings":
            MeetingsPanel(store: store, record: record, refreshTick: refreshTick, tabs: tabs)
        case "files":
            FilesPanel(store: store, record: record, refreshTick: refreshTick, tabs: tabs, nav: nav)
        case "audit":
            AuditPanel(store: store, record: record, refreshTick: refreshTick, tabs: tabs)
        case "chat":
            ChatPanel(store: store, record: record, refreshTick: refreshTick, tabs: tabs, nav: nav)
        default:
            Section {
                EmptyView()
            } header: {
                RecordTabsHeader(tabs: tabs)
            }
        }
    }
}

/// The record's tabs as the pinned header over its Details or a panel.
struct RecordTabsHeader: View {
    let tabs: ScrollTabs

    var body: some View {
        tabs
            // Each panel has its own header, so the strip is new after a tab
            // change: open it around the active tab, not at the first one.
            .defaultScrollAnchor(anchor)
            .frame(maxWidth: .infinity)
            .background(Tokens.Palette.background)
            .listRowInsets(EdgeInsets())
            .textCase(nil)
    }

    private var anchor: UnitPoint {
        let index = tabs.tabs.firstIndex { $0.key == tabs.active } ?? 0
        return UnitPoint(x: (CGFloat(index) + 0.5) / CGFloat(max(tabs.tabs.count, 1)), y: 0.5)
    }
}

// MARK: - Building blocks

/// What a panel's loads are keyed by: the record.
private func panelKey(_ record: RecordRef) -> AnyHashable {
    AnyHashable("\(record.kind.rawValue):\(record.id)")
}

private extension View {
    /// `.loads`, and a load again when the screen is pulled to refresh (not when the panel first shows).
    func panelLoads<Value>(
        _ loader: Loader<Value>,
        store: CRMStore,
        id: AnyHashable,
        refreshTick: Int,
        fetch: @escaping @MainActor () async throws -> Value
    ) -> some View {
        loads(loader, store: store, id: id, fetch: fetch)
            .onChange(of: refreshTick) { _, _ in
                Task { await loader.load() }
            }
    }
}

private struct PanelSpinner: View {
    var body: some View {
        ProgressView()
            .controlSize(.regular)
            .frame(maxWidth: .infinity)
            .padding(.vertical, Tokens.Spacing.xl)
            .crmRow()
            .listRowSeparator(.hidden)
    }
}

private struct PanelEmpty: View {
    let text: String

    var body: some View {
        Text(text)
            .font(.inter(.subheadline))
            .foregroundStyle(Tokens.Palette.mutedForeground)
            .frame(maxWidth: .infinity, alignment: .leading)
            .tagged("panel-empty")
            .crmRow(insets: EdgeInsets(top: Tokens.Spacing.l, leading: Tokens.Spacing.l, bottom: Tokens.Spacing.l, trailing: Tokens.Spacing.l))
            .listRowSeparator(.hidden)
    }
}

/// Loading failed: the error and "Try again" (tag `retry`).
private struct PanelFailed: View {
    let error: APIError?
    let retry: () -> Void

    var body: some View {
        LoadErrorView(error: error) { retry() }
            .frame(maxWidth: .infinity)
            .padding(.vertical, Tokens.Spacing.xl)
            .crmRow()
            .listRowSeparator(.hidden)
    }
}

/// A panel's list: a spinner, the error with "Try again", the empty text, or `rows`. A failed reload keeps the rows.
private struct PanelRows<Item, Rows: View>: View {
    let loader: Loader<[Item]>
    let emptyText: String
    @ViewBuilder let rows: ([Item]) -> Rows

    init(_ loader: Loader<[Item]>, emptyText: String, @ViewBuilder rows: @escaping ([Item]) -> Rows) {
        self.loader = loader
        self.emptyText = emptyText
        self.rows = rows
    }

    var body: some View {
        let state = loader.state
        if let data = state.data {
            if data.isEmpty {
                PanelEmpty(text: emptyText)
            } else {
                rows(data)
            }
        } else if state.error != nil {
            PanelFailed(error: state.error) { loader.retry() }
        } else {
            PanelSpinner()
        }
    }
}

/// A panel row: an icon tile, a title, a muted line, an optional body and a
/// value on the right; a hairline under it. `actions` (Android's long press)
/// become swipe actions and a context menu.
private struct PanelItem<Trailing: View>: View {
    let icon: String
    let title: String
    var subtitle: String?
    var detail: String?
    var meta: String?
    var iconTint: Color?
    var tag: String?
    var actions: [SheetAction]
    var onClick: (() -> Void)?
    @ViewBuilder var trailing: () -> Trailing

    init(
        icon: String,
        title: String,
        subtitle: String? = nil,
        detail: String? = nil,
        meta: String? = nil,
        iconTint: Color? = nil,
        tag: String? = nil,
        actions: [SheetAction] = [],
        onClick: (() -> Void)? = nil,
        @ViewBuilder trailing: @escaping () -> Trailing
    ) {
        self.icon = icon
        self.title = title
        self.subtitle = subtitle
        self.detail = detail
        self.meta = meta
        self.iconTint = iconTint
        self.tag = tag
        self.actions = actions
        self.onClick = onClick
        self.trailing = trailing
    }

    var body: some View {
        HStack(alignment: .top, spacing: Tokens.Spacing.m) {
            main
            trailing()
        }
        .accessibilityElement(children: .contain)
        .tagged(tag)
        .crmRow()
        .modifier(PanelRowActions(actions: actions))
    }

    @ViewBuilder
    private var main: some View {
        if let onClick {
            Button(action: onClick) { content }
                .buttonStyle(.plain)
                .accessibilityElement(children: .combine)
        } else {
            content
                .accessibilityElement(children: .combine)
        }
    }

    private var content: some View {
        HStack(alignment: .top, spacing: Tokens.Spacing.m) {
            Image(systemName: icon)
                .font(.system(size: 14))
                .foregroundStyle(iconTint ?? Tokens.Palette.foreground)
                .frame(width: 32, height: 32)
                .background(Tokens.Palette.muted, in: RoundedRectangle(cornerRadius: Tokens.Radius.small))
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                Text(title)
                    .font(.inter(.subheadline, weight: .medium))
                    .foregroundStyle(Tokens.Palette.foreground)
                    .lineLimit(2)
                if let subtitle, !subtitle.isEmpty {
                    Text(subtitle)
                        .font(.inter(.caption))
                        .foregroundStyle(Tokens.Palette.mutedForeground)
                        .lineLimit(1)
                }
                if let detail, !detail.isEmpty {
                    Text(detail)
                        .font(.inter(.subheadline))
                        .foregroundStyle(Tokens.Palette.foreground)
                        .lineLimit(3)
                        .padding(.top, Tokens.Spacing.xs)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            if let meta, !meta.isEmpty {
                Text(meta)
                    .font(.inter(.caption2))
                    .foregroundStyle(Tokens.Palette.mutedForeground)
                    .lineLimit(1)
            }
        }
        .contentShape(Rectangle())
    }
}

extension PanelItem where Trailing == EmptyView {
    init(
        icon: String,
        title: String,
        subtitle: String? = nil,
        detail: String? = nil,
        meta: String? = nil,
        iconTint: Color? = nil,
        tag: String? = nil,
        actions: [SheetAction] = [],
        onClick: (() -> Void)? = nil
    ) {
        self.init(
            icon: icon,
            title: title,
            subtitle: subtitle,
            detail: detail,
            meta: meta,
            iconTint: iconTint,
            tag: tag,
            actions: actions,
            onClick: onClick,
            trailing: { EmptyView() }
        )
    }
}

/// A panel row's menu: trailing swipe actions (a destructive one tinted red,
/// without the destructive role, which would slide the row away before its
/// confirmation) and the same as a context menu (the long press).
private struct PanelRowActions: ViewModifier {
    let actions: [SheetAction]

    func body(content: Content) -> some View {
        if actions.isEmpty {
            content
        } else {
            content
                .swipeActions(edge: .trailing, allowsFullSwipe: false) {
                    ForEach(actions.reversed()) { action in
                        Button(action: action.onClick) { label(action) }
                            .tint(action.destructive ? Tokens.Status.danger : Tokens.Palette.mutedForeground)
                            .tagged(action.tag)
                    }
                }
                .contextMenu {
                    ForEach(actions) { action in
                        Button(role: action.destructive ? .destructive : nil, action: action.onClick) { label(action) }
                            .tagged(action.tag)
                    }
                }
        }
    }

    @ViewBuilder
    private func label(_ action: SheetAction) -> some View {
        if let image = action.systemImage {
            Label(action.label, systemImage: image)
        } else {
            Text(action.label)
        }
    }
}

private func joined(_ parts: String?...) -> String {
    parts.compactMap { $0 }.filter { !$0.trimmed.isEmpty }.joined(separator: " · ")
}

/// The deal-create route for this record: the company or person filled in.
private func newDealFor(_ record: RecordRef) -> CRMRoute {
    if record.kind == .company {
        return .newDeal(NewDealRoute(companyId: record.id, companyName: record.name))
    }
    return .newDeal(NewDealRoute(personId: record.id, personName: record.name))
}

// MARK: - Activity

private func activityIcon(_ type: String) -> String {
    switch type {
    case "call": return "phone"
    case "email": return "envelope"
    case "meeting": return "video"
    case "note": return "doc.text"
    case "task": return "checkmark.square"
    default: return "bubble.left"
    }
}

private struct ActivityPanel: View {
    let store: CRMStore
    let record: RecordRef
    let members: [Member]?
    let refreshTick: Int
    let tabs: ScrollTabs
    let nav: CRMNav

    @State private var loader = Loader<[Activity]>()

    var body: some View {
        Section {
            AddRow(CRMStrings.activityTitle, tag: "add-activity") {
                nav.open(.newActivity(record: record))
            }
            PanelRows(loader, emptyText: CRMStrings.recordsNoActivity) { items in
                ForEach(items) { item in
                    let isNote = item.type == "note"
                    PanelItem(
                        icon: activityIcon(item.type),
                        title: isNote ? item.subject : "\(activityTypeLabel(item.type)) · \(item.subject)",
                        subtitle: joined(timestampText(item.createdAt), item.assignedToId.flatMap { id in members?.first { $0.userId == id }?.name }),
                        detail: item.description.map { CRMLogic.htmlToText($0) },
                        tag: "activity-row",
                        onClick: isNote ? { nav.open(.note(id: item.id, record: record)) } : nil
                    )
                }
            }
        } header: {
            RecordTabsHeader(tabs: tabs)
                .panelLoads(loader, store: store, id: panelKey(record), refreshTick: refreshTick) { [store, record] in
                    try await store.activities(record: record, limit: 50).items
                }
        }
    }
}

// MARK: - Notes

private struct NotesPanel: View {
    let store: CRMStore
    let record: RecordRef
    let refreshTick: Int
    let tabs: ScrollTabs
    let nav: CRMNav

    @State private var loader = Loader<[Note]>()

    /// The favourite star's amber.
    private static let starColor = Color(argb: 0xFFF5_9E0B)

    var body: some View {
        Section {
            AddRow(CRMStrings.notesAdd, tag: "add-note") {
                nav.open(.note(id: nil, record: record))
            }
            PanelRows(loader, emptyText: CRMStrings.notesEmptyRecord) { notes in
                ForEach(notes) { note in
                    PanelItem(
                        icon: "doc.text",
                        title: note.subject,
                        subtitle: timestampText(note.updatedAt),
                        detail: CRMLogic.htmlToText(note.html).components(separatedBy: "\n").dropFirst().joined(separator: " ").trimmed,
                        tag: "note-row",
                        onClick: { nav.open(.note(id: note.id, record: record)) }
                    ) {
                        if note.isFavorite {
                            Image(systemName: "star.fill")
                                .font(.system(size: 14))
                                .foregroundStyle(Self.starColor)
                                .accessibilityHidden(true)
                        }
                    }
                }
            }
        } header: {
            RecordTabsHeader(tabs: tabs)
                .panelLoads(loader, store: store, id: panelKey(record), refreshTick: refreshTick) { [store, record] in
                    try await store.notes(search: nil, record: record, limit: 50).items
                }
        }
    }
}

// MARK: - Tasks

/// The task sheet to show: a task (to read or edit) or a new one (`task` nil).
private struct RecTaskSheet: Identifiable {
    let task: CRMTask?
    let editing: Bool

    var id: String { task?.id ?? "" }
}

private struct TasksPanel: View {
    let store: CRMStore
    let record: RecordRef
    let refreshTick: Int
    let tabs: ScrollTabs
    let nav: CRMNav

    @State private var loader = Loader<[CRMTask]>()
    @State private var sheet: RecTaskSheet?

    var body: some View {
        Section {
            AddRow(CRMStrings.tasksNewTitle, tag: "add-task") {
                sheet = RecTaskSheet(task: nil, editing: true)
            }
            PanelRows(loader, emptyText: CRMStrings.recordsNoTasks) { tasks in
                ForEach(tasks) { task in
                    TaskItem(task: task, showRecord: false, onToggle: { toggle(task) }, onClick: { sheet = RecTaskSheet(task: task, editing: false) })
                }
            }
        } header: {
            RecordTabsHeader(tabs: tabs)
                .panelLoads(loader, store: store, id: panelKey(record), refreshTick: refreshTick) { [store, record] in
                    try await store.tasks(limit: 100, record: record).items
                }
                .sheet(item: $sheet) { request in
                    TaskSheet(
                        store: store,
                        userId: nil,
                        task: request.task,
                        startEditing: request.editing,
                        defaultRecord: record,
                        onDismiss: { sheet = nil },
                        nav: nav
                    )
                }
        }
    }

    private func toggle(_ task: CRMTask) {
        Task {
            do {
                let updated = try await store.updateTask(task.id, TaskInput(status: task.completed ? "todo" : "done"))
                if let list = loader.data {
                    loader.set(list.map { $0.id == updated.id ? updated : $0 })
                }
            } catch {
                nav.notify(CRMStrings.tasksUpdateFailed)
            }
        }
    }
}

// MARK: - Deals

private struct DealsPanel: View {
    let store: CRMStore
    let record: RecordRef
    let currency: String
    let refreshTick: Int
    let tabs: ScrollTabs
    let nav: CRMNav

    @State private var loader = Loader<[Deal]>()

    var body: some View {
        Section {
            AddRow(CRMStrings.dealsNewDeal, tag: "add-deal") {
                nav.open(newDealFor(record))
            }
            PanelRows(loader, emptyText: CRMStrings.companyNoDeals) { deals in
                ForEach(deals) { deal in
                    let amount = CRMLogic.toNumber(deal.value)
                    RecordRow(
                        deal.name,
                        subtitle: joined(dealStatusLabel(deal.status), CRMLogic.dueDay(deal.expectedCloseDate).map { dayText($0) }),
                        amount: amount != 0 ? formatMoney(amount, currency: deal.currency ?? currency, compact: true) : nil,
                        tag: "deal-row",
                        onClick: { nav.open(.deal(id: deal.id, name: deal.name)) }
                    )
                }
            }
        } header: {
            RecordTabsHeader(tabs: tabs)
                .panelLoads(loader, store: store, id: panelKey(record), refreshTick: refreshTick) { [store, record] in
                    try await store.recordDeals(record)
                }
        }
    }
}

// MARK: - People at a company / companies of a person

/// A link between a person and a company, seen from the record.
private struct RecLinkRow: Identifiable, Hashable {
    let linkId: String
    let targetId: String
    let name: String
    let subtitle: String?
    let isPrimary: Bool

    var id: String { linkId }
}

private struct LinksPanel: View {
    let store: CRMStore
    let record: RecordRef
    let refreshTick: Int
    let tabs: ScrollTabs
    let nav: CRMNav

    @State private var loader = Loader<[RecLinkRow]>()
    @State private var picking = false
    @State private var actionsFor: RecLinkRow?

    private var company: Bool { record.kind == .company }
    private var targetKind: RecordKind { company ? .person : .company }

    var body: some View {
        Section {
            AddRow(company ? CRMStrings.recordsLinkPerson : CRMStrings.recordsLinkCompany, tag: "add-link") {
                picking = true
            }
            PanelRows(loader, emptyText: company ? CRMStrings.companyNoPeople : CRMStrings.personNoCompanies) { rows in
                ForEach(rows) { row in
                    LinkRow(
                        row: row,
                        round: targetKind == .person,
                        actions: actions(for: row),
                        onOpen: {
                            nav.open(targetKind == .company ? .company(id: row.targetId, name: row.name) : .person(id: row.targetId, name: row.name))
                        },
                        onActions: { actionsFor = row }
                    )
                }
            }
        } header: {
            RecordTabsHeader(tabs: tabs)
                .panelLoads(loader, store: store, id: panelKey(record), refreshTick: refreshTick) { [store, record] in
                    if record.kind == .company {
                        return try await store.companyPeople(record.id).map {
                            RecLinkRow(linkId: $0.linkId, targetId: $0.personId, name: $0.name, subtitle: $0.role ?? $0.email, isPrimary: $0.isPrimary)
                        }
                    }
                    return try await store.personCompanies(record.id).map {
                        RecLinkRow(linkId: $0.linkId, targetId: $0.companyId, name: $0.name, subtitle: $0.role ?? $0.industry, isPrimary: $0.isPrimary)
                    }
                }
                .sheet(isPresented: $picking) {
                    let links = loader.data ?? []
                    RecordPickerSheet(store: store, kind: targetKind, excludeIds: Set(links.map(\.targetId))) { picked in
                        picking = false
                        link(picked, firstLink: links.isEmpty)
                    }
                }
                .actionsDialog(
                    actionsFor?.name,
                    isPresented: Binding(get: { actionsFor != nil }, set: { if !$0 { actionsFor = nil } }),
                    actions: actionsFor.map { actions(for: $0) } ?? []
                )
        }
    }

    private func actions(for row: RecLinkRow) -> [SheetAction] {
        var actions: [SheetAction] = []
        if !row.isPrimary, !company {
            actions.append(SheetAction(CRMStrings.recordsMakePrimary, tag: "link-make-primary") {
                write(nil) { try await store.setPrimaryCompanyLink(row.linkId) }
            })
        }
        actions.append(SheetAction(CRMStrings.recordsUnlink, tag: "link-unlink", destructive: true) {
            write(CRMStrings.recordsUnlinkedToast) { try await store.unlinkPersonFromCompany(row.linkId) }
        })
        return actions
    }

    private func link(_ picked: PickedRecord, firstLink: Bool) {
        write(CRMStrings.recordsLinkedToast) {
            if record.kind == .company {
                try await store.linkPersonToCompany(personId: picked.ref.id, companyId: record.id, isPrimary: false)
            } else {
                // A person's first company becomes their primary one.
                try await store.linkPersonToCompany(personId: record.id, companyId: picked.ref.id, isPrimary: firstLink)
            }
        }
    }

    private func write(_ success: String?, _ block: @escaping @MainActor () async throws -> Void) {
        Task {
            do {
                try await block()
                if let success { nav.notify(success) }
            } catch {
                nav.notify(CRMFailure.from(error).text(fallback: CRMStrings.recordsLinkFailed))
            }
        }
    }
}

/// A linked person or company: its tile, name and role, "Primary", and a
/// button with its actions (tag `link-actions`); the same actions on a swipe
/// and a long press.
private struct LinkRow: View {
    let row: RecLinkRow
    let round: Bool
    let actions: [SheetAction]
    let onOpen: () -> Void
    let onActions: () -> Void

    var body: some View {
        HStack(spacing: Tokens.Spacing.s) {
            Button(action: onOpen) {
                HStack(spacing: Tokens.Spacing.m) {
                    InitialsTile(name: row.name, round: round, size: 32)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(row.name)
                            .font(.inter(.subheadline, weight: .semibold))
                            .foregroundStyle(Tokens.Palette.foreground)
                            .lineLimit(1)
                        if let subtitle = row.subtitle, !subtitle.isEmpty {
                            Text(subtitle)
                                .font(.inter(.caption))
                                .foregroundStyle(Tokens.Palette.mutedForeground)
                                .lineLimit(1)
                        }
                    }
                    Spacer(minLength: 0)
                    if row.isPrimary {
                        StatusBadge(CRMStrings.personPrimary, color: Tokens.Status.info)
                            .lineLimit(1)
                    }
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityElement(children: .combine)
            Button(action: onActions) {
                Image(systemName: "ellipsis")
                    .font(.system(size: 16, weight: .medium))
                    .foregroundStyle(Tokens.Palette.mutedForeground)
                    .frame(width: 32, height: 32)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.borderless)
            .accessibilityLabel(CRMStrings.contactsActionsFor(name: row.name))
            .tagged("link-actions")
        }
        .accessibilityElement(children: .contain)
        .tagged("link-row")
        .crmRow()
        .modifier(PanelRowActions(actions: actions))
    }
}

// MARK: - Emails, calls, meetings

private struct EmailsPanel: View {
    let store: CRMStore
    let email: String
    let refreshTick: Int
    let tabs: ScrollTabs

    var body: some View {
        if email.trimmed.isEmpty {
            Section {
                PanelEmpty(text: CRMStrings.recordsNoEmailAddress)
            } header: {
                RecordTabsHeader(tabs: tabs)
            }
        } else {
            EmailListPanel(store: store, email: email, refreshTick: refreshTick, tabs: tabs)
        }
    }
}

/// The emails to and from the record's address.
private struct EmailListPanel: View {
    let store: CRMStore
    let email: String
    let refreshTick: Int
    let tabs: ScrollTabs

    @State private var loader = Loader<[EmailItem]>()
    @State private var openId: String?
    @Environment(\.openURL) private var openURL

    var body: some View {
        Section {
            AddRow(CRMStrings.recordsComposeEmail, tag: "compose-email") {
                if let url = RecordLinks.email(email) { openURL(url) }
            }
            PanelRows(loader, emptyText: CRMStrings.recordsNoEmails) { emails in
                ForEach(emails) { mail in
                    PanelItem(
                        icon: mail.hasAttachments ? "paperclip" : "envelope",
                        title: mail.subject.trimmed.isEmpty ? CRMStrings.recordsNoSubject : mail.subject,
                        subtitle: joined(mail.fromName ?? mail.fromEmail, timestampText(mail.date)),
                        detail: openId == mail.id ? mail.preview : nil,
                        tag: "email-row",
                        onClick: { openId = openId == mail.id ? nil : mail.id }
                    )
                }
            }
        } header: {
            RecordTabsHeader(tabs: tabs)
                .panelLoads(loader, store: store, id: AnyHashable(email), refreshTick: refreshTick) { [store, email] in
                    try await store.emails(email)
                }
        }
    }
}

/// A call's length as `m:ss`; nil for none.
private func durationText(_ seconds: Int?) -> String? {
    guard let seconds, seconds > 0 else { return nil }
    return String(format: "%d:%02d", locale: Locale.current, seconds / 60, seconds % 60)
}

private struct CallsPanel: View {
    let store: CRMStore
    let record: RecordRef
    let phone: String
    let refreshTick: Int
    let tabs: ScrollTabs

    @State private var loader = Loader<[CallItem]>()
    @Environment(\.openURL) private var openURL

    var body: some View {
        Section {
            if !phone.trimmed.isEmpty {
                AddRow("\(CRMStrings.commonCall) \(phone)", tag: "call-number") {
                    if let url = RecordLinks.dial(phone) { openURL(url) }
                }
            }
            PanelRows(loader, emptyText: CRMStrings.recordsNoCalls) { calls in
                ForEach(calls) { call in
                    let incoming = call.direction == "inbound"
                    PanelItem(
                        icon: incoming ? "phone.arrow.down.left" : "phone.arrow.up.right",
                        title: call.number,
                        subtitle: joined(incoming ? CRMStrings.recordsInbound : CRMStrings.recordsOutbound, timestampText(call.startedAt)),
                        meta: durationText(call.duration) ?? call.status,
                        tag: "call-row"
                    )
                }
            }
        } header: {
            RecordTabsHeader(tabs: tabs)
                .panelLoads(loader, store: store, id: panelKey(record), refreshTick: refreshTick) { [store, record] in
                    try await store.calls(record)
                }
        }
    }
}

private struct MeetingsPanel: View {
    let store: CRMStore
    let record: RecordRef
    let refreshTick: Int
    let tabs: ScrollTabs

    @State private var loader = Loader<[MeetingItem]>()

    var body: some View {
        Section {
            PanelRows(loader, emptyText: CRMStrings.recordsNoMeetings) { meetings in
                ForEach(meetings) { meeting in
                    PanelItem(
                        icon: "calendar",
                        title: meeting.title,
                        subtitle: joined(timestampText(meeting.start), attendeesText(meeting.attendeeCount)),
                        meta: meetingStatusLabel(meeting.status),
                        tag: "meeting-row"
                    )
                }
            }
        } header: {
            RecordTabsHeader(tabs: tabs)
                .panelLoads(loader, store: store, id: panelKey(record), refreshTick: refreshTick) { [store, record] in
                    try await store.meetings(record)
                }
        }
    }
}

// MARK: - Files

private struct FilesPanel: View {
    let store: CRMStore
    let record: RecordRef
    let refreshTick: Int
    let tabs: ScrollTabs
    let nav: CRMNav

    @State private var loader = Loader<[FileItem]>()
    @State private var choosing = false
    @State private var uploading = false
    @State private var deleting: FileItem?
    @Environment(\.openURL) private var openURL

    var body: some View {
        Section {
            if uploading {
                PanelSpinner()
            } else {
                AddRow(CRMStrings.recordsUploadFile, tag: "upload-file") {
                    choosing = true
                }
            }
            PanelRows(loader, emptyText: CRMStrings.recordsNoFiles) { files in
                ForEach(files) { file in
                    PanelItem(
                        icon: "paperclip",
                        title: file.name,
                        subtitle: joined(sizeText(file.size), timestampDay(file.createdAt)),
                        tag: "file-row",
                        actions: [
                            SheetAction(CRMStrings.commonDelete, tag: "file-delete", destructive: true, systemImage: "trash") { deleting = file },
                        ],
                        onClick: opener(file.url)
                    ) {
                        Button {
                            deleting = file
                        } label: {
                            Image(systemName: "trash")
                                .font(.system(size: 16))
                                .foregroundStyle(Tokens.Palette.mutedForeground)
                                .frame(width: 32, height: 32)
                                .contentShape(Rectangle())
                        }
                        .buttonStyle(.borderless)
                        .accessibilityLabel("\(CRMStrings.commonDelete) \(file.name)")
                        .tagged("file-delete")
                    }
                }
            }
        } header: {
            RecordTabsHeader(tabs: tabs)
                .panelLoads(loader, store: store, id: panelKey(record), refreshTick: refreshTick) { [store, record] in
                    try await store.files(record)
                }
                .fileImporter(isPresented: $choosing, allowedContentTypes: [.item]) { result in
                    guard case let .success(url) = result else { return }
                    upload(url)
                }
                .confirmDialog(
                    item: $deleting,
                    title: { _ in CRMStrings.recordsDeleteFileTitle },
                    message: { CRMStrings.recordsDeleteFileMessage(name: $0.name) },
                    confirm: CRMStrings.commonDelete,
                    destructive: true
                ) { file in
                    delete(file)
                }
        }
    }

    /// Opening the file in the browser; nil (a row that doesn't open) without a link.
    private func opener(_ url: String?) -> (() -> Void)? {
        guard let url, let link = RecordLinks.view(url) else { return nil }
        return { openURL(link) }
    }

    /// A file's size as the phone writes it (`1,2 MB`); nil for none.
    private func sizeText(_ size: Int64?) -> String? {
        guard let size, size > 0 else { return nil }
        return ByteCountFormatter.string(fromByteCount: size, countStyle: .file)
    }

    private func upload(_ url: URL) {
        uploading = true
        Task {
            // Read off the main thread: it can be 50 MB.
            let read = await Task.detached { CRMStore.readFile(at: url) }.value
            do {
                switch read {
                case let .file(file):
                    try await store.uploadFile(record, file)
                    nav.notify(CRMStrings.recordsUploadedToast)
                case .failed:
                    nav.notify(CRMStrings.recordsUploadFailed)
                }
            } catch {
                nav.notify(CRMFailure.from(error).text(fallback: CRMStrings.recordsUploadFailed))
            }
            uploading = false
        }
    }

    private func delete(_ file: FileItem) {
        Task {
            do {
                try await store.deleteFile(file.id)
                nav.notify(CRMStrings.recordsFileDeletedToast)
            } catch {
                nav.notify(CRMStrings.recordsDeleteFileFailed)
            }
        }
    }
}

// MARK: - Audit log

private struct AuditPanel: View {
    let store: CRMStore
    let record: RecordRef
    let refreshTick: Int
    let tabs: ScrollTabs

    @State private var loader = Loader<[AuditItem]>()

    var body: some View {
        Section {
            PanelRows(loader, emptyText: CRMStrings.recordsNoAudit) { entries in
                ForEach(entries) { entry in
                    PanelItem(
                        icon: "clock.arrow.circlepath",
                        title: entry.description.trimmed.isEmpty ? entry.action : entry.description,
                        subtitle: joined(entry.by, timestampText(entry.createdAt)),
                        detail: entry.changes.map { "\($0.field): \($0.from) → \($0.to)" }.joined(separator: "\n"),
                        tag: "audit-row"
                    )
                }
            }
        } header: {
            RecordTabsHeader(tabs: tabs)
                .panelLoads(loader, store: store, id: panelKey(record), refreshTick: refreshTick) { [store, record] in
                    try await store.auditLog(record)
                }
        }
    }
}

// MARK: - Chat

private struct ChatPanel: View {
    let store: CRMStore
    let record: RecordRef
    let refreshTick: Int
    let tabs: ScrollTabs
    let nav: CRMNav

    @State private var loader = Loader<RecordChat>()
    @State private var draft = ""
    @State private var sending = false
    @FocusState private var focused: Bool

    private var canSend: Bool { !draft.trimmed.isEmpty && !sending }

    var body: some View {
        Section {
            messages
            composer
        } header: {
            RecordTabsHeader(tabs: tabs)
                .panelLoads(loader, store: store, id: panelKey(record), refreshTick: refreshTick) { [store, record] in
                    try await store.chat(record)
                }
        }
    }

    @ViewBuilder
    private var messages: some View {
        let state = loader.state
        if let chat = state.data {
            if chat.messages.isEmpty {
                PanelEmpty(text: CRMStrings.recordsNoMessages)
            } else {
                ForEach(chat.messages) { message in
                    ChatMessageRow(message: message)
                }
            }
        } else if state.error != nil {
            PanelFailed(error: state.error) { loader.retry() }
        } else {
            PanelSpinner()
        }
    }

    private var composer: some View {
        HStack(alignment: .bottom, spacing: Tokens.Spacing.s) {
            TextField(CRMStrings.recordsMessagePlaceholder, text: $draft, axis: .vertical)
                .lineLimit(1 ... 5)
                .font(.inter(.subheadline))
                .foregroundStyle(Tokens.Palette.foreground)
                .focused($focused)
                .inputChrome(focused: focused)
                .accessibilityLabel(CRMStrings.recordsMessagePlaceholder)
                .tagged("chat-input")
            Button(action: send) {
                Group {
                    if sending {
                        ProgressView()
                    } else {
                        Image(systemName: "paperplane.fill")
                            .font(.system(size: 18))
                            .foregroundStyle(draft.trimmed.isEmpty ? Tokens.Palette.mutedForeground : Tokens.Palette.primary)
                    }
                }
                .frame(width: 44, height: 44)
                .contentShape(Rectangle())
            }
            .buttonStyle(.borderless)
            .disabled(!canSend)
            .accessibilityLabel(CRMStrings.recordsSend)
            .tagged("chat-send")
        }
        .crmRow(insets: EdgeInsets(top: Tokens.Spacing.s, leading: Tokens.Spacing.l, bottom: Tokens.Spacing.s, trailing: Tokens.Spacing.l))
        .listRowSeparator(.hidden)
    }

    private func send() {
        let content = draft.trimmed
        guard !content.isEmpty, !sending else { return }
        sending = true
        Task {
            do {
                _ = try await store.sendChat(record, content: content)
                draft = ""
            } catch {
                nav.notify(CRMStrings.recordsSendFailed)
            }
            sending = false
        }
    }
}

/// One message: its author and time over the text, on the card colour.
private struct ChatMessageRow: View {
    let message: ChatMessage

    var body: some View {
        VStack(alignment: .leading, spacing: Tokens.Spacing.xs) {
            HStack(spacing: Tokens.Spacing.s) {
                Text(message.authorName ?? CRMStrings.commonUnknown)
                    .font(.inter(.subheadline, weight: .semibold))
                    .foregroundStyle(Tokens.Palette.foreground)
                Text(timestampText(message.createdAt))
                    .font(.inter(.caption2))
                    .foregroundStyle(Tokens.Palette.mutedForeground)
            }
            Text(message.content)
                .font(.inter(.subheadline))
                .foregroundStyle(Tokens.Palette.foreground)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(10)
        .background(Tokens.Palette.card, in: RoundedRectangle(cornerRadius: Tokens.Radius.medium))
        .accessibilityElement(children: .combine)
        .tagged("chat-message")
        .crmRow(insets: EdgeInsets(top: Tokens.Spacing.xs, leading: Tokens.Spacing.l, bottom: Tokens.Spacing.xs, trailing: Tokens.Spacing.l))
        .listRowSeparator(.hidden)
    }
}
