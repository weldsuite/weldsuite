import SwiftUI
import WeldCore
import WeldUI

/// The hub topics that change the inbox: the entity topics, and the legacy `helpdesk` one.
let inboxTopics = ["helpdesk", "desk_conversation", "desk_message", "helpdesk_conversation", "helpdesk_conversation_message"]

/// The agent inbox: filters, search, pages, and a silent reload when something changes.
@MainActor
@Observable
final class InboxModel {
    private(set) var query = InboxQuery()
    private(set) var items: [DeskConversation] = []
    /// Nothing shown yet for these filters.
    private(set) var loading = true
    private(set) var loadingMore = false
    /// The next page didn't load; the list offers to try again.
    private(set) var loadMoreFailed = false
    private(set) var error: APIError?
    private(set) var hasMore = false
    /// The team, for the assign menu a swipe opens.
    private(set) var members: [DeskMember]?
    private(set) var membersFailed = false
    /// Bumped by every swiped action that worked or failed, for the haptics.
    private(set) var successes = 0
    private(set) var failures = 0

    @ObservationIgnored private var cursor: String?
    @ObservationIgnored private let store: DeskStore
    @ObservationIgnored let userID: String?
    @ObservationIgnored private var membersLoading = false
    /// Bumped by every load from the first page: an older answer is dropped.
    @ObservationIgnored private var generation = 0
    @ObservationIgnored private var searchTask: Task<Void, Never>?
    @ObservationIgnored private var appearedBefore = false

    init(store: DeskStore, userID: String?) {
        self.store = store
        self.userID = userID
        members = store.cachedMembers
    }

    func setState(_ state: ConversationState) {
        var next = query
        next.state = state
        apply(next)
    }

    func setAssignee(_ assignee: AssigneeFilter) {
        var next = query
        next.assignee = assignee
        apply(next)
    }

    func setSort(_ sort: InboxSort) {
        var next = query
        next.sort = sort
        apply(next)
    }

    func cycleSort() {
        var next = query
        next.sort = query.sort.next
        apply(next)
    }

    /// The search field changed: the list follows after a pause.
    func searchChanged(_ text: String) {
        searchTask?.cancel()
        searchTask = Task { [weak self] in
            try? await Task.sleep(for: DeskLogic.searchDebounce)
            guard !Task.isCancelled, let self else { return }
            let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
            guard trimmed != self.query.search else { return }
            var next = self.query
            next.search = trimmed
            self.apply(next)
        }
    }

    /// The inbox is on screen: the first time a load, later (back from a thread) a quiet reload.
    func appeared() async {
        if appearedBefore {
            await reload()
        } else {
            appearedBefore = true
            await load(reset: true)
        }
    }

    /// Something changed (pull to refresh, realtime): the first page, the list stays while it loads.
    func reload() async {
        await load(reset: false)
    }

    func retry() async {
        await load(reset: true)
    }

    func loadMore() async {
        guard hasMore, !loadingMore, !loading, let cursor else { return }
        loadingMore = true
        loadMoreFailed = false
        let forGeneration = generation
        let request = DeskLogic.inboxRequest(query, userID: userID)
        let page = try? await store.inbox(request, cursor: cursor)
        guard forGeneration == generation else { return }
        loadingMore = false
        guard let page else {
            loadMoreFailed = true
            return
        }
        let known = Set(items.map(\.id))
        items += page.items.filter { !known.contains($0.id) }
        hasMore = page.hasMore
        self.cursor = page.cursor
    }

    /// A swiped row: closes, reopens or assigns its conversation. A row the
    /// change takes out of this view (closed in Open, taken in Unassigned)
    /// leaves at once and comes back if the server says no, unless the list
    /// was reloaded meanwhile (another filter, another search). Returns what
    /// to tell the agent when it failed.
    func manage(_ conversation: DeskConversation, _ action: ManageAction) async -> String? {
        let leaves: Bool
        switch action {
        case .close: leaves = !fits(state: .closed, assigneeID: conversation.assigneeID)
        case .reopen: leaves = !fits(state: .open, assigneeID: conversation.assigneeID)
        case let .assign(assignee): leaves = !fits(state: conversation.state, assigneeID: assignee)
        }
        let index = items.firstIndex { $0.id == conversation.id }
        let forGeneration = generation
        if leaves, let index {
            _ = withAnimation { items.remove(at: index) }
        }
        do {
            let change = try await store.manage(conversation.id, action: action)
            successes += 1
            let updated = change.conversation
            if let at = items.firstIndex(where: { $0.id == updated.id }) {
                if fits(state: updated.state, assigneeID: updated.assigneeID) {
                    items[at] = updated
                } else {
                    _ = withAnimation { items.remove(at: at) }
                }
            }
            return nil
        } catch {
            failures += 1
            // Back where it was, if this is still the list it left and it
            // still belongs in it.
            if leaves, let index, forGeneration == generation,
               fits(state: conversation.state, assigneeID: conversation.assigneeID),
               !items.contains(where: { $0.id == conversation.id }) {
                withAnimation { items.insert(conversation, at: min(index, items.count)) }
            }
            if case .assign = action { return DeskStrings.conversationAssignError }
            return DeskStrings.conversationManageError
        }
    }

    /// Whether a conversation in this state, with this assignee, belongs in the view.
    private func fits(state: ConversationState, assigneeID: String?) -> Bool {
        guard state == query.state else { return false }
        let assignee = assigneeID.flatMap { $0.isEmpty ? nil : $0 }
        switch query.assignee {
        case .all: return true
        case .mine: return assignee != nil && assignee == userID
        case .unassigned: return assignee == nil
        }
    }

    func loadMembers(force: Bool) async {
        guard !membersLoading else { return }
        membersLoading = true
        membersFailed = false
        do {
            members = try await store.members(force: force)
        } catch {
            membersFailed = true
        }
        membersLoading = false
    }

    private func apply(_ next: InboxQuery) {
        guard next != query else { return }
        query = next
        Task { await self.load(reset: true) }
    }

    private func load(reset: Bool) async {
        generation += 1
        let forGeneration = generation
        if reset {
            items = []
            loading = true
            error = nil
            hasMore = false
            cursor = nil
        }
        let request = DeskLogic.inboxRequest(query, userID: userID)
        do {
            let page = try await store.inbox(request, cursor: nil)
            guard forGeneration == generation else { return }
            items = page.items
            hasMore = page.hasMore
            cursor = page.cursor
            error = nil
        } catch {
            guard forGeneration == generation else { return }
            self.error = APIError.from(error)
        }
        // A next page asked for before this load was dropped with it.
        loadingMore = false
        loading = false
    }
}

struct InboxView: View {
    let env: AppEnvironment
    let model: InboxModel
    let person: Person
    let workspace: WorkspaceRef
    let workspaces: [WorkspaceRef]

    @Environment(DeskNavigator.self) private var nav
    /// The conversation whose assign menu a swipe opened.
    @State private var assigning: DeskConversation?

    var body: some View {
        // The current time, read again every 30 seconds, so SLA countdowns move without a reload.
        TimelineView(.periodic(from: .now, by: 30)) { context in
            list(now: context.date)
        }
        .refreshable { await model.reload() }
        .task { await model.appeared() }
        .realtimeRefresh(env, topics: inboxTopics) { await model.reload() }
        .conversationActions(assigning: $assigning, model: model)
        // Whose conversations, as glass chips floating over the list, as WeldMail's filters.
        .topBar { quickFilters }
        .navigationTitle(model.query.state == .closed ? DeskStrings.inboxClosed : DeskStrings.inboxTitle)
        .navigationBarTitleDisplayMode(.inline)
        .deskHeader(env: env, person: person, workspace: workspace, workspaces: workspaces) { filterMenu }
    }

    private func list(now: Date) -> some View {
        List {
            if model.loading && model.items.isEmpty {
                ProgressView()
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 56)
                    .listRowSeparator(.hidden)
                    .accessibilityIdentifier("inbox-loading")
            } else if model.items.isEmpty, model.error != nil {
                DeskLoadErrorView(title: DeskStrings.inboxLoadError, error: model.error) { await model.retry() }
                    .listRowSeparator(.hidden)
            } else if model.items.isEmpty {
                emptyState
                    .listRowSeparator(.hidden)
            } else {
                let groups = DeskLogic.groupByDate(model.items, now: now)
                ForEach(groups) { group in
                    // As WeldMail's, today's conversations at the top have no header.
                    if group.group != .today {
                        GroupHeaderRow(label: groupLabel(group.group), count: group.items.count)
                            .listRowInsets(EdgeInsets())
                            .listRowSeparator(.hidden)
                    }
                    ForEach(group.items) { conversation in
                        ConversationButton(conversation: conversation, now: now, model: model) { assigning = conversation }
                            // No line above the first conversation, under the filters.
                            .listRowSeparator(conversation.id == groups.first?.items.first?.id ? .hidden : .automatic, edges: .top)
                            .onAppear {
                                if conversation.id == model.items.last?.id { Task { await model.loadMore() } }
                            }
                    }
                }
                if model.loadMoreFailed {
                    Button(DeskStrings.inboxLoadMoreError) { Task { await model.loadMore() } }
                        .font(.inter(.footnote))
                        .frame(maxWidth: .infinity)
                        .listRowSeparator(.hidden)
                        .accessibilityIdentifier("inbox-load-more")
                }
                if model.loadingMore {
                    ProgressView().frame(maxWidth: .infinity).listRowSeparator(.hidden)
                }
            }
        }
        .listStyle(.plain)
        // Rows as tall as their content: the 32pt date headers have no strip above and below.
        .environment(\.defaultMinListRowHeight, 0)
        .swipeRows()
        .accessibilityIdentifier("conversation-list")
    }

    /// Whose: everyone's, yours, nobody's.
    private var quickFilters: some View {
        QuickFilterRow {
            QuickFilter(title: DeskStrings.inboxAll, icon: "lucide-inbox", selected: model.query.assignee == .all) {
                model.setAssignee(.all)
            }
            .accessibilityIdentifier("filter-all")
            QuickFilter(title: DeskStrings.inboxMine, icon: "lucide-user", selected: model.query.assignee == .mine) {
                model.setAssignee(.mine)
            }
            .accessibilityIdentifier("filter-mine")
            QuickFilter(title: DeskStrings.inboxUnassigned, icon: "lucide-user-x", selected: model.query.assignee == .unassigned) {
                model.setAssignee(.unassigned)
            }
            .accessibilityIdentifier("filter-unassigned")
        }
    }

    /// Open or closed, and the order, in the header's filter menu; its icon
    /// blue while either is off its default, as WeldChat's list filter.
    private var filterMenu: some View {
        let active = model.query.state != .open || model.query.sort != .newest
        return Menu {
            Picker(selection: Binding(get: { model.query.state }, set: { model.setState($0) })) {
                Text(DeskStrings.inboxOpen).tag(ConversationState.open)
                Text(DeskStrings.inboxClosed).tag(ConversationState.closed)
            } label: {
                EmptyView()
            }
            .pickerStyle(.inline)
            Picker(selection: Binding(get: { model.query.sort }, set: { model.setSort($0) })) {
                ForEach(InboxSort.allCases, id: \.self) { sort in
                    Text(sortLabel(sort)).tag(sort)
                }
            } label: {
                EmptyView()
            }
            .pickerStyle(.inline)
        } label: {
            Image("lucide-list-filter")
                .renderingMode(.template)
                .foregroundStyle(active ? DeskColors.unread : Tokens.Palette.foreground)
        }
        .accessibilityLabel(DeskStrings.inboxSortHint(sort: sortLabel(model.query.sort)))
        .accessibilityValue(model.query.state == .closed ? DeskStrings.inboxClosed : DeskStrings.inboxOpen)
        .accessibilityIdentifier("inbox-filter")
    }

    @ViewBuilder
    private var emptyState: some View {
        if !model.query.search.isEmpty {
            DeskEmptyStateView(systemImage: "magnifyingglass", title: DeskStrings.inboxNoResults, description: DeskStrings.inboxNoResultsHint)
                .accessibilityIdentifier("inbox-empty")
        } else {
            DeskEmptyStateView(systemImage: "tray", title: DeskStrings.inboxEmpty, description: DeskStrings.inboxEmptyDescription)
                .accessibilityIdentifier("inbox-empty")
        }
    }
}

func sortLabel(_ sort: InboxSort) -> String {
    switch sort {
    case .newest: DeskStrings.inboxNewest
    case .oldest: DeskStrings.inboxOldest
    case .waitingLongest: DeskStrings.inboxWaitingLongest
    }
}

/// A date group's header text, in the phone's language.
func groupLabel(_ group: DeskLogic.DateGroup, calendar: Calendar = .current) -> String {
    switch group {
    case .today:
        return CoreStrings.commonToday
    case .yesterday:
        return CoreStrings.commonYesterday
    case let .weekday(weekday):
        let symbols = calendar.standaloneWeekdaySymbols
        return capitalized(symbols.indices.contains(weekday - 1) ? symbols[weekday - 1] : "")
    case .lastWeek:
        return DeskStrings.inboxLastWeek
    case let .weeksAgo(weeks):
        return DeskStrings.inboxWeeksAgo(count: weeks)
    case let .month(year, month, withYear):
        guard let date = calendar.date(from: DateComponents(year: year, month: month, day: 1)) else { return "" }
        return capitalized(withYear ? date.formatted(.dateTime.month(.wide).year()) : date.formatted(.dateTime.month(.wide)))
    case let .later(day):
        return day.formatted(.dateTime.month(.wide).day())
    }
}

/// "maandag" → "Maandag": a month or weekday at the start of a header.
private func capitalized(_ text: String) -> String {
    text.prefix(1).uppercased() + text.dropFirst()
}

/// A row's date, as the platform's list: the time today, else the day (with the year once it isn't this year's).
func listDate(_ date: Date, now: Date, calendar: Calendar = .current) -> String {
    if calendar.isDate(date, inSameDayAs: now) { return date.formatted(date: .omitted, time: .shortened) }
    if calendar.component(.year, from: date) == calendar.component(.year, from: now) {
        return date.formatted(.dateTime.month(.abbreviated).day())
    }
    return date.formatted(.dateTime.month(.abbreviated).day().year())
}

extension InboxModel: AssigneeRoster {}

/// A conversation in a list: the row, tapped to open the conversation, and
/// swiped as WeldMail's: to the right to take it (or let it go again), to
/// the left to close or reopen it, or to pick who gets it.
struct ConversationButton: View {
    let conversation: DeskConversation
    let now: Date
    let model: InboxModel
    /// Opens the assign menu for this conversation.
    let onAssign: () -> Void

    @Environment(DeskNavigator.self) private var nav
    @Environment(Toaster.self) private var toaster

    var body: some View {
        Button {
            nav.open(.conversation(ConversationRoute(id: conversation.id)))
        } label: {
            ConversationRow(conversation: conversation, now: now)
                .padding(.horizontal, Tokens.Spacing.l)
                .padding(.vertical, 14)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .deskSwipeActions(id: conversation.id, leading: leadingActions, trailing: trailingActions)
        .listRowInsets(EdgeInsets())
        .listRowSeparatorTint(Tokens.Palette.border.opacity(0.55))
        // The line under a row runs the full width of the screen.
        .alignmentGuide(.listRowSeparatorLeading) { _ in 0 }
        .alignmentGuide(.listRowSeparatorTrailing) { $0[.trailing] }
        .accessibilityIdentifier("conversation-\(conversation.number)")
    }

    /// To the right: take it, or let it go again.
    private var leadingActions: [SwipeAction] {
        guard let userID = model.userID else { return [] }
        let mine = conversation.assigneeID == userID
        return [
            SwipeAction(
                id: mine ? "swipe-unassign" : "swipe-assign-to-me",
                title: mine ? DeskStrings.conversationUnassign : DeskStrings.conversationAssignToMe,
                systemImage: mine ? "person.badge.minus" : "person.crop.circle.badge.checkmark",
                tint: mine ? DeskColors.unassigned : ConversationRow.dot
            ) { run(.assign(mine ? nil : userID)) },
        ]
    }

    /// To the left: close or reopen it, or pick who gets it.
    private var trailingActions: [SwipeAction] {
        let open = conversation.state == .open
        return [
            SwipeAction(
                id: open ? "swipe-close" : "swipe-reopen",
                title: open ? DeskStrings.conversationClose : DeskStrings.conversationReopen,
                systemImage: open ? "checkmark.circle" : "arrow.uturn.backward.circle",
                tint: open ? Tokens.Status.success : Tokens.Status.warning
            ) { run(open ? .close : .reopen) },
            SwipeAction(
                id: "swipe-assign",
                title: DeskStrings.conversationAssign,
                systemImage: "person.crop.circle.badge.plus",
                tint: DeskColors.tag,
                perform: onAssign
            ),
        ]
    }

    private func run(_ action: ManageAction) {
        Task {
            if let failure = await model.manage(conversation, action) { toaster.show(failure) }
        }
    }
}

extension View {
    /// The assign menu a swiped row opens, and the haptics of the swiped actions.
    func conversationActions(assigning: Binding<DeskConversation?>, model: InboxModel) -> some View {
        modifier(ConversationActions(assigning: assigning, model: model))
    }
}

private struct ConversationActions: ViewModifier {
    @Binding var assigning: DeskConversation?
    let model: InboxModel

    @Environment(Toaster.self) private var toaster

    func body(content: Content) -> some View {
        content
            .sheet(item: $assigning) { conversation in
                AssigneePicker(model: model, current: conversation.assigneeID) { assignee in
                    assigning = nil
                    Task {
                        if let failure = await model.manage(conversation, .assign(assignee)) { toaster.show(failure) }
                    }
                }
            }
            .sensoryFeedback(.success, trigger: model.successes)
            .sensoryFeedback(.error, trigger: model.failures)
    }
}

/// One conversation, as WeldChat's chat row: the customer's avatar at the
/// top, their name bold while they wait for an answer, the date at the right,
/// two lines under it of the subject and the last message; at their end,
/// under the date, WeldChat's blue dot while the customer waits; under them
/// the platform's labels (SLA, priority, tags, channel, unassigned, waiting).
private struct ConversationRow: View {
    /// WeldChat's row metrics: the avatar's drop to line up with the name,
    /// the gap between it and the text, and its size.
    static var avatarTop: CGFloat { 3 }
    static var avatarGap: CGFloat { 10 }
    static var avatarSize: CGFloat { 28 }

    let conversation: DeskConversation
    let now: Date

    var body: some View {
        let unread = conversation.isWaiting
        let muted = Tokens.Palette.mutedForeground
        // Without a name or an email the customer is a visitor of the messenger.
        let name = DeskLogic.rowTitle(conversation) ?? DeskStrings.conversationVisitor
        HStack(alignment: .top, spacing: Self.avatarGap) {
            InitialAvatar(name: DeskLogic.rowTitle(conversation) ?? "?", size: Self.avatarSize)
                .padding(.top, Self.avatarTop)
            VStack(alignment: .leading, spacing: 3) {
                HStack(alignment: .firstTextBaseline, spacing: 6) {
                    Text(name)
                        .font(.inter(.callout, weight: unread ? .semibold : .medium))
                        .foregroundStyle(Tokens.Palette.foreground.opacity(unread ? 1 : 0.85))
                        .lineLimit(1)
                        .layoutPriority(1)
                    Spacer(minLength: Tokens.Spacing.s)
                    if let time = DeskLogic.rowTime(conversation) {
                        Text(listDate(time, now: now))
                            .font(.inter(.footnote, weight: unread ? .semibold : .regular))
                            .foregroundStyle(unread ? Tokens.Palette.foreground : muted)
                            .fixedSize()
                    }
                }
                HStack(alignment: .top, spacing: Tokens.Spacing.s) {
                    // Two lines, as WeldChat's: a short message keeps the room, so the rows line up.
                    preview(unread: unread)
                        .font(.inter(.subheadline))
                        .lineLimit(2, reservesSpace: true)
                        .multilineTextAlignment(.leading)
                        .frame(maxWidth: .infinity, alignment: .leading)
                    if unread {
                        Circle()
                            .fill(Self.dot)
                            .frame(width: 10, height: 10)
                            .frame(width: 20, height: 20)
                            .padding(.top, 1)
                            .accessibilityLabel(DeskStrings.inboxWaitingBadge)
                    }
                }
                labels
            }
        }
    }

    /// The platform's labels under the preview, three at most and then "+N".
    @ViewBuilder
    private var labels: some View {
        let badges = DeskLogic.rowBadges(conversation, now: now)
        if !badges.isEmpty {
            let flow = FlowLayout()
            flow {
                ForEach(Array(badges.prefix(DeskLogic.maxRowBadges).enumerated()), id: \.offset) { _, badge in
                    let shown = rowBadge(badge)
                    StatusBadge(shown.text, color: shown.color)
                }
                if badges.count > DeskLogic.maxRowBadges {
                    Text(verbatim: "+\(badges.count - DeskLogic.maxRowBadges)")
                        .font(.inter(size: 10))
                        .foregroundStyle(Tokens.Palette.mutedForeground)
                }
            }
            .padding(.top, 5)
        }
    }

    /// A label's text and the platform's colour for it.
    private func rowBadge(_ badge: DeskLogic.RowBadge) -> (text: String, color: Color) {
        switch badge {
        case let .sla(display):
            return (slaText(display.label), slaColor(display.tone))
        case let .priority(priority):
            return (priorityName(priority), priority == "urgent" ? DeskColors.urgent : DeskColors.high)
        case let .tag(tag):
            return (tag, DeskColors.tag)
        case let .channel(channel):
            let color: Color
            switch channel {
            case .email: color = DeskColors.email
            case .phone: color = DeskColors.phone
            case .portal: color = DeskColors.portal
            default: color = DeskColors.api
            }
            return (channelName(channel, value: ""), color)
        case .unassigned:
            return (DeskStrings.inboxUnassignedBadge, DeskColors.unassigned)
        case .waiting:
            return (DeskStrings.inboxWaitingBadge, DeskColors.waiting)
        }
    }

    /// WeldChat's unread blue (`blue-500`).
    static let dot = Color(desk: 0x3B82F6)

    /// The subject, then what was said last, in the preview's two lines.
    private func preview(unread: Bool) -> Text {
        let subject = DeskLogic.rowSubject(conversation)
        let message = (conversation.lastMessagePreview ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let subjectText = Text(verbatim: subject)
            .fontWeight(.medium)
            .foregroundStyle(Tokens.Palette.foreground.opacity(unread ? 1 : 0.85))
        guard !message.isEmpty, message != subject else { return subjectText }
        let messageText = Text(verbatim: " · \(message)")
            .foregroundStyle(unread ? Tokens.Palette.foreground.opacity(0.85) : Tokens.Palette.mutedForeground)
        return Text("\(subjectText)\(messageText)")
    }
}

/// The list's colour for an SLA tone.
func slaColor(_ tone: DeskLogic.SlaTone) -> Color {
    switch tone {
    case .ok: DeskColors.slaOk
    case .warning: DeskColors.slaWarning
    case .breached: DeskColors.slaBreached
    case .muted: DeskColors.slaMuted
    }
}
