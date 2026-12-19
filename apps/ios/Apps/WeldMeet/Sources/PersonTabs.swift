import SwiftUI
import WeldCore
import WeldUI

/// What a contact's tab is loaded for: the tab, and whether the contact (and
/// so their email address, which the Emails tab searches by) has arrived.
struct TabLoad: Hashable {
    let tab: String
    let loaded: Bool
    let email: String?
}

/// The tabs of a contact's page that other apps fill, as the platform's
/// person panel has them (`person-tabs.ts`): their activity, emails, calls,
/// deals, notes, tasks, files and history. Each tab is read the first time
/// it opens and kept while the page is open.
@MainActor
@Observable
final class PersonTabsModel {
    private let store: MeetStore
    let personID: String

    var activity: [PersonActivity]?
    var notes: [PersonActivity]?
    var deals: [PersonDeal]?
    var tasks: [PersonTask]?
    var emails: [PersonEmail]?
    var calls: [PersonCall]?
    var files: [PersonFile]?
    var history: [HistoryEntry]?
    var errors: [String: APIError] = [:]
    /// The task whose sheet is open.
    var openTask: PersonTask?
    /// The file being downloaded, and the copy Quick Look shows.
    var opening: String?
    var preview: URL?

    init(store: MeetStore, personID: String) {
        self.store = store
        self.personID = personID
    }

    /// Downloads a file and shows it in Quick Look; false when it couldn't.
    func open(_ file: PersonFile) async -> Bool {
        opening = file.id
        defer { opening = nil }
        do {
            preview = try await store.fileCopy(file)
            return true
        } catch {
            return false
        }
    }

    /// Ticks a task done, or open again: shown at once, put back if the
    /// server refuses (WeldCRM's tick). False when it did.
    func toggle(_ task: PersonTask) async -> Bool {
        let next = task.completed ? "todo" : "done"
        replace(task.with(status: next))
        do {
            if let saved = try await store.updateTask(task.id, status: next) { replace(saved) }
            return true
        } catch {
            replace(task)
            return false
        }
    }

    /// The task sheet's status picker; nil when the server refused.
    func setStatus(_ task: PersonTask, _ status: String) async -> PersonTask? {
        do {
            let updated = try await store.updateTask(task.id, status: status) ?? task.with(status: status)
            replace(updated)
            return updated
        } catch {
            return nil
        }
    }

    func delete(_ task: PersonTask) async -> Bool {
        do {
            try await store.deleteTask(task.id)
            tasks?.removeAll { $0.id == task.id }
            return true
        } catch {
            return false
        }
    }

    private func replace(_ task: PersonTask) {
        tasks = tasks?.map { $0.id == task.id ? task : $0 }
    }

    /// Reads `tab` unless it's read already (`force` reads it again).
    func load(_ tab: String, email: String?, force: Bool = false) async {
        do {
            switch tab {
            case "activity" where force || activity == nil:
                activity = try await store.personActivity(personID)
            case "notes" where force || notes == nil:
                notes = try await store.personActivity(personID, notes: true)
            case "deals" where force || deals == nil:
                deals = try await store.personDeals(personID)
            case "tasks" where force || tasks == nil:
                tasks = try await store.personTasks(personID)
            case "emails" where force || emails == nil:
                if let email { emails = try await store.personEmails(email) } else { emails = [] }
            case "calls" where force || calls == nil:
                calls = try await store.personCalls(personID)
            case "files" where force || files == nil:
                files = try await store.personFiles(personID)
            case "history" where force || history == nil:
                history = try await store.personHistory(personID)
            default:
                return
            }
            errors[tab] = nil
        } catch {
            if !Task.isCancelled { errors[tab] = APIError.from(error) }
        }
    }
}

/// One of those tabs as list rows, each the full width with its hairline.
struct PersonTabRows: View {
    let tab: String
    let model: PersonTabsModel
    let email: String?

    @Environment(MeetNavigator.self) private var nav
    @Environment(Toaster.self) private var toaster

    var body: some View {
        switch tab {
        case "activity":
            rows(model.activity, empty: MeetStrings.peopleNoActivity) { item in
                opens(.record(.activity(item.id))) { ActivityRow(item: item) }
            }
        case "notes":
            rows(model.notes, empty: MeetStrings.peopleNoNotes) { item in
                opens(.record(.activity(item.id))) { NoteRow(item: item) }
            }
        case "deals":
            rows(model.deals, empty: MeetStrings.peopleNoDeals) { item in
                opens(.record(.deal(item.id))) { DealRow(item: item) }
            }
        case "tasks":
            // WeldCRM's task rows, without hairlines; one opens its task sheet.
            if let tasks = model.tasks, !tasks.isEmpty {
                ForEach(tasks) { task in
                    MeetTaskItem(
                        task: task,
                        showRecord: !(task.record.map { !$0.isCompany && $0.id == model.personID } ?? false),
                        onToggle: {
                            Task {
                                if await !model.toggle(task) { toaster.show(MeetStrings.crmTasksUpdateFailed) }
                            }
                        },
                        onClick: { model.openTask = task }
                    )
                }
            } else {
                rows(model.tasks, empty: MeetStrings.peopleNoTasks) { (task: PersonTask) in EmptyView() }
            }
        case "emails":
            // An email opens as WeldMail shows it, with Reply in WeldMail.
            rows(model.emails, empty: email == nil ? MeetStrings.peopleNoEmailAddress : MeetStrings.peopleNoEmails) { item in
                opens(.email(item.id)) { EmailRow(item: item) }
            }
        case "calls":
            rows(model.calls, empty: MeetStrings.peopleNoCalls) { item in
                opens(.record(.call(item.id))) { CallRow(item: item) }
            }
        case "files":
            // A file opens in Quick Look, over the page.
            rows(model.files, empty: MeetStrings.peopleNoFiles) { file in
                Button {
                    Task {
                        if await !model.open(file) { toaster.show(MeetStrings.emailDownloadFailed(name: file.name)) }
                    }
                } label: {
                    FileRow(item: file, opening: model.opening == file.id)
                }
                .buttonStyle(.plain)
                .disabled(model.opening != nil || file.url == nil)
            }
        case "history":
            rows(model.history, empty: MeetStrings.peopleNoHistory) { item in
                opens(.record(.change(item))) { HistoryRow(item: item) }
            }
        default:
            EmptyView()
        }
    }

    /// A row that opens `screen` on the tab's stack.
    private func opens<Row: View>(_ screen: MeetPath, @ViewBuilder row: () -> Row) -> some View {
        Button {
            nav.push(screen)
        } label: {
            row()
        }
        .buttonStyle(.plain)
    }

    @ViewBuilder
    private func rows<Item: Identifiable, Row: View>(_ items: [Item]?, empty: String, @ViewBuilder row: @escaping (Item) -> Row) -> some View {
        if let items {
            if items.isEmpty {
                Text(empty)
                    .font(.inter(.subheadline))
                    .foregroundStyle(Tokens.Palette.mutedForeground)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .recordRow(insets: EdgeInsets(top: Tokens.Spacing.l, leading: Tokens.Spacing.l, bottom: Tokens.Spacing.l, trailing: Tokens.Spacing.l))
                    .listRowSeparator(.hidden)
            }
            ForEach(items) { item in
                row(item)
                    .meetListRow(first: item.id == items.first?.id)
            }
        } else if let error = model.errors[tab] {
            LoadErrorView(error: error) { await model.load(tab, email: email, force: true) }
                .listRowSeparator(.hidden)
        } else {
            ProgressView()
                .frame(maxWidth: .infinity)
                .padding(.vertical, Tokens.Spacing.xl)
                .listRowSeparator(.hidden)
        }
    }
}

// MARK: - Rows

/// A tab's row: what leads (an icon or avatar), a title, a line or two under
/// it, and what trails (a date, an amount).
private struct TabRow<Leading: View, Trailing: View>: View {
    let title: String
    var titleLines = 1
    var strong = false
    var struck = false
    var subtitle: String?
    var subtitleTint: Color = Tokens.Palette.mutedForeground
    var detail: String?
    var detailLines = 1
    @ViewBuilder var leading: () -> Leading
    @ViewBuilder var trailing: () -> Trailing

    var body: some View {
        HStack(alignment: .top, spacing: Tokens.Spacing.m) {
            leading()
            VStack(alignment: .leading, spacing: 4) {
                Text(title)
                    .font(.inter(.subheadline, weight: strong ? .semibold : .medium))
                    .foregroundStyle(struck ? Tokens.Palette.mutedForeground : Tokens.Palette.foreground)
                    .strikethrough(struck)
                    .lineLimit(titleLines)
                if let subtitle {
                    Text(subtitle)
                        .font(.inter(.footnote))
                        .foregroundStyle(subtitleTint)
                        .lineLimit(1)
                }
                if let detail {
                    Text(detail)
                        .font(.inter(.footnote))
                        .foregroundStyle(Tokens.Palette.mutedForeground)
                        .lineLimit(detailLines)
                }
            }
            Spacer(minLength: 0)
            trailing()
        }
        .padding(.horizontal, Tokens.Spacing.l)
        .padding(.vertical, 14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }
}

/// A Lucide icon on the house's rounded square, the size of a row avatar.
private struct IconTile: View {
    let icon: String
    var tint: Color = Tokens.Palette.mutedForeground

    var body: some View {
        LucideIcon(icon)
            .font(.system(size: 15))
            .foregroundStyle(tint)
            .frame(width: 32, height: 32)
            .background(Tokens.Palette.muted, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
            .accessibilityHidden(true)
    }
}

private struct RowDate: View {
    let date: Date?

    var body: some View {
        if let date {
            Text(WeldDate.short(date))
                .font(.inter(.caption))
                .foregroundStyle(Tokens.Palette.mutedForeground)
                .monospacedDigit()
                .lineLimit(1)
        }
    }
}

private struct ActivityRow: View {
    let item: PersonActivity

    var body: some View {
        TabRow(title: item.subject, detail: item.detail) {
            IconTile(icon: RecordLabels.activityIcon(item.type))
        } trailing: {
            RowDate(date: item.date)
        }
        .accessibilityIdentifier("person-activity")
    }
}

private struct NoteRow: View {
    let item: PersonActivity

    var body: some View {
        TabRow(title: item.subject, detail: item.detail, detailLines: 3) {
            IconTile(icon: "lucide-sticky-note")
        } trailing: {
            RowDate(date: item.date)
        }
        .accessibilityIdentifier("person-note")
    }
}

private struct DealRow: View {
    let item: PersonDeal

    var body: some View {
        // A closed deal's stage often just repeats its status ("Won").
        let label = item.status.map(RecordLabels.dealStatus)
        let stage = item.stage.flatMap { $0.localizedCaseInsensitiveCompare(label ?? "") == .orderedSame || $0.localizedCaseInsensitiveCompare(item.status ?? "") == .orderedSame ? nil : $0 }
        let subtitle = [stage, item.company].compactMap { $0 }.joined(separator: " · ")
        TabRow(title: item.name, subtitle: subtitle.isEmpty ? nil : subtitle) {
            IconTile(icon: "lucide-square-kanban")
        } trailing: {
            VStack(alignment: .trailing, spacing: 4) {
                if let amount = item.amount {
                    Text(Money.format(amount, currency: item.currency))
                        .font(.inter(.subheadline, weight: .semibold))
                        .foregroundStyle(Tokens.Palette.foreground)
                        .monospacedDigit()
                        .lineLimit(1)
                }
                if let status = item.status {
                    StatusBadge(RecordLabels.dealStatus(status), color: RecordLabels.dealStatusTint(status))
                        .lineLimit(1)
                }
            }
        }
        .accessibilityIdentifier("person-deal")
    }
}

private struct EmailRow: View {
    let item: PersonEmail

    var body: some View {
        TabRow(title: item.from, strong: item.unread, subtitle: item.subject ?? MeetStrings.peopleNoSubject, subtitleTint: Tokens.Palette.foreground, detail: item.preview) {
            AvatarView(name: item.from, size: 32)
        } trailing: {
            HStack(spacing: 4) {
                if item.hasAttachments {
                    LucideIcon("lucide-paperclip")
                        .font(.system(size: 12))
                        .foregroundStyle(Tokens.Palette.mutedForeground)
                }
                RowDate(date: item.date)
            }
        }
        .accessibilityIdentifier("person-email")
    }
}

private struct CallRow: View {
    let item: PersonCall

    var body: some View {
        let direction = item.inbound ? MeetStrings.peopleInbound : MeetStrings.peopleOutbound
        let length = item.duration.flatMap { $0 > 0 ? Duration.seconds($0).formatted(.units(allowed: [.hours, .minutes, .seconds], width: .abbreviated, maximumUnitCount: 2)) : nil }
        TabRow(title: item.number ?? MeetStrings.peopleEmptyValue, subtitle: [direction, length].compactMap { $0 }.joined(separator: " · ")) {
            IconTile(icon: item.inbound ? "lucide-phone-incoming" : "lucide-phone-outgoing")
        } trailing: {
            RowDate(date: item.date)
        }
        .accessibilityIdentifier("person-call")
    }
}

private struct FileRow: View {
    let item: PersonFile
    var opening = false

    var body: some View {
        let size = item.size.map { ByteCountFormatter.string(fromByteCount: $0, countStyle: .file) }
        TabRow(title: item.name, subtitle: size) {
            IconTile(icon: "lucide-file-text")
        } trailing: {
            if opening {
                ProgressView().controlSize(.small)
            } else {
                RowDate(date: item.date)
            }
        }
        .accessibilityIdentifier("person-file")
    }
}

private struct HistoryRow: View {
    let item: HistoryEntry

    var body: some View {
        TabRow(title: item.text, titleLines: 2, subtitle: item.by) {
            if let by = item.by {
                AvatarView(name: by, size: 32)
            } else {
                IconTile(icon: "lucide-history")
            }
        } trailing: {
            RowDate(date: item.date)
        }
        .accessibilityIdentifier("person-history")
    }
}
