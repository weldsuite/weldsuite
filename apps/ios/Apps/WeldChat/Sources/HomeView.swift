import SwiftUI
import WeldCore
import WeldUI

/// Home: every conversation in one list, as WhatsApp and Teams have it, under
/// the tabs' header (`chatHeader`). DMs, channels and the record chats
/// followed together, pinned first then the newest, in WeldMail's inbox rows
/// with two lines of the latest message. The header's filter circle, before
/// search, picks the filter (All, Unread, DMs, Channels, Favourites, Muted);
/// glass tabs float over the list, one on at a time: All, Favourites, Drafts
/// and Saved items, the last two in the chat rows too, on this page.
/// Swipe a DM to mute or pin, archive or delete it, a channel to mute it;
/// hold a row for its menu. A new message, group or channel starts from the
/// header's create menu (`chatHeader`).
struct HomeView: View {
    let env: AppEnvironment
    let store: ChatStore
    let person: Person
    let workspace: WorkspaceRef
    let workspaces: [WorkspaceRef]

    /// What the list shows: the chats, the drafts or the saved messages.
    enum Section { case chats, drafts, saved }

    @Environment(ChatNavigator.self) private var navigator
    @State private var filter: ChatListLogic.Filter = .all
    @State private var section: Section = .chats
    /// The drafts, nil until loaded.
    @State private var drafts: [DraftItem]?
    @State private var draftsError: APIError?
    /// The saved messages, nil until loaded.
    @State private var saved: [ChatBookmark]?
    @State private var savedError: APIError?

    var body: some View {
        let rows = ChatListLogic.items(
            dms: store.dms,
            channels: store.channels,
            records: RecordChatRules.types.flatMap { store.recordRows[$0] ?? [] },
            currentUserID: person.id,
            filter: filter
        )
        let names = store.memberNames
        List {
            if section == .drafts {
                draftRows(names: names)
            } else if section == .saved {
                savedRows(names: names)
            } else if !store.homeLoaded, store.dms.isEmpty, store.channels.isEmpty {
                ProgressView()
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, Tokens.Spacing.l)
                    .listRowSeparator(.hidden)
            } else if rows.isEmpty {
                ChatEmptyState(title: ChatStrings.dmsEmptyTitle, description: filter == .all ? ChatStrings.homeEmptyHint : nil)
                    .listRowSeparator(.hidden)
            } else {
                ForEach(rows) { item in
                    row(item, names: names, first: item.id == rows.first?.id)
                }
            }
        }
        .listStyle(.plain)
        .environment(\.defaultMinListRowHeight, 0)
        // No title: the tabs' header (`chatHeader`) is the top.
        .navigationBarTitleDisplayMode(.inline)
        // The shortcuts float over the list under the header, as WeldMail's inbox's filters.
        .filterBar { shortcuts }
        // The tabs' header, with the filter in its own circle before search, as Activity's.
        .chatHeader(env: env, person: person, workspace: workspace, workspaces: workspaces, filter: {
            ListFilterMenu(options: ChatListLogic.Filter.allCases, selection: $filter, label: \.label, identifier: "home-filter")
        })
        .refreshable { await reload() }
        .task { await reload() }
        // A filter from the header is about the chats.
        .onChange(of: filter) { section = .chats }
        .onChange(of: section) { _, now in
            if now == .drafts { Task { await loadDrafts() } }
            if now == .saved { Task { await loadSaved() } }
        }
    }

    private func reload() async {
        if section == .drafts { await loadDrafts() }
        if section == .saved { await loadSaved() }
        await store.loadHome()
        store.refreshRecordChats(.all, immediate: true)
        await store.loadCounts()
        await store.loadRosterIfNeeded()
    }

    // MARK: Drafts

    /// The drafts in the chat list's rows: the conversation, what was typed
    /// and when. Tap to pick up where you left off, swipe to delete.
    @ViewBuilder
    private func draftRows(names: [String: String]) -> some View {
        if let drafts, !drafts.isEmpty {
            ForEach(drafts) { draft in
                Button {
                    openDraft(draft)
                } label: {
                    DraftListRow(draft: draft, names: names)
                }
                .buttonStyle(.plain)
                .chatListRow(first: draft.id == drafts.first?.id)
                .swipeActions(edge: .trailing, allowsFullSwipe: true) {
                    Button(role: .destructive) {
                        deleteDraft(draft)
                    } label: {
                        Label(CoreStrings.commonDelete, systemImage: "trash")
                    }
                }
                .accessibilityIdentifier("draft-row-\(draft.id)")
            }
        } else if let draftsError {
            LoadErrorView(error: draftsError) { await loadDrafts() }
                .listRowSeparator(.hidden)
        } else if drafts == nil {
            ProgressView()
                .frame(maxWidth: .infinity)
                .padding(.vertical, Tokens.Spacing.l)
                .listRowSeparator(.hidden)
        } else {
            ChatEmptyState(title: ChatStrings.draftsEmptyTitle, description: ChatStrings.draftsEmptyHint, symbol: "square.and.pencil")
                .listRowSeparator(.hidden)
        }
    }

    /// Every chat of the list, by id, for a draft's or a saved message's row.
    private func knownConversations() -> [String: ChatListItem] {
        Dictionary(
            ChatListLogic.items(
                dms: store.dms,
                channels: store.channels,
                records: RecordChatRules.types.flatMap { store.recordRows[$0] ?? [] },
                currentUserID: person.id,
                filter: .all
            ).map { ($0.id, $0) },
            uniquingKeysWith: { first, _ in first }
        )
    }

    private func loadDrafts() async {
        do {
            drafts = try await DraftsView.items(store: store, known: knownConversations())
            draftsError = nil
        } catch {
            draftsError = APIError.from(error)
            if drafts == nil { drafts = [] }
        }
    }

    private func openDraft(_ draft: DraftItem) {
        open(draft.conversation, channelID: draft.channelID, name: draft.channelName, type: draft.isDM ? "dm" : nil)
    }

    /// Open a draft's or a saved message's conversation, as its row in the
    /// chat list would.
    private func open(_ conversation: ChatListItem?, channelID: String, name: String, type: String?) {
        switch conversation {
        case let .channel(channel, _):
            navigator.openConversation(channelID: channel.id, name: channel.name, type: channel.type)
        case let .record(chat):
            navigator.openConversation(channelID: chat.id, name: chat.displayName, type: "entity", entityType: chat.entityType)
        case .dm, .none:
            navigator.openConversation(channelID: channelID, name: name, type: type)
        }
    }

    // MARK: Saved items

    /// The saved messages in the chat list's rows: the conversation, the
    /// message and when it was saved. Tap to open the conversation, swipe to
    /// remove.
    @ViewBuilder
    private func savedRows(names: [String: String]) -> some View {
        if let saved, !saved.isEmpty {
            let known = knownConversations()
            let dms = store.dms
            ForEach(saved) { bookmark in
                let conversation = known[bookmark.channelID]
                Button {
                    open(
                        conversation,
                        channelID: bookmark.channelID,
                        name: SavedRules.bookmarkConversation(bookmark, dms: dms),
                        type: bookmark.channelType
                    )
                } label: {
                    SavedListRow(bookmark: bookmark, conversation: conversation, names: names, dms: dms)
                }
                .buttonStyle(.plain)
                .chatListRow(first: bookmark.id == saved.first?.id)
                .swipeActions(edge: .trailing, allowsFullSwipe: true) {
                    Button(role: .destructive) {
                        removeSaved(bookmark)
                    } label: {
                        Label(ChatStrings.savedRemove, systemImage: "trash")
                    }
                }
                .accessibilityIdentifier("saved-row-\(bookmark.id)")
            }
        } else if let savedError {
            LoadErrorView(error: savedError) { await loadSaved() }
                .listRowSeparator(.hidden)
        } else if saved == nil {
            ProgressView()
                .frame(maxWidth: .infinity)
                .padding(.vertical, Tokens.Spacing.l)
                .listRowSeparator(.hidden)
        } else {
            ChatEmptyState(title: ChatStrings.savedEmptyTitle, description: ChatStrings.savedEmptyHint, symbol: "bookmark")
                .listRowSeparator(.hidden)
        }
    }

    private func loadSaved() async {
        do {
            saved = try await store.listBookmarks(limit: ChatLogic.savedCap)
            savedError = nil
        } catch {
            savedError = APIError.from(error)
            if saved == nil { saved = [] }
        }
    }

    private func removeSaved(_ bookmark: ChatBookmark) {
        saved?.removeAll { $0.id == bookmark.id }
        Task {
            do {
                try await store.deleteBookmark(bookmark.id)
                await store.loadCounts()
            } catch {
                await loadSaved()
            }
        }
    }

    private func deleteDraft(_ draft: DraftItem) {
        drafts?.removeAll { $0.id == draft.id }
        Task {
            do {
                try await store.deleteDraft(draft.id)
                await store.loadCounts()
            } catch {
                await loadDrafts()
            }
        }
    }

    // MARK: Shortcuts

    /// WeldMail's quick filters as tabs of this page: a glass capsule with a
    /// Lucide icon, black while on, one on at a time. All is the chats,
    /// Favourites only those; Drafts and Saved items swap in their rows.
    private var shortcuts: some View {
        ScrollViewReader { proxy in
            shortcutRow
                // The tab that is on stays in view, also when the row is built anew.
                .onAppear { proxy.scrollTo(selectedTab) }
                .onChange(of: selectedTab) { _, tab in
                    withAnimation(.snappy(duration: 0.25)) { proxy.scrollTo(tab) }
                }
        }
    }

    /// The tab that is on, by its chip's id.
    private var selectedTab: String {
        switch section {
        case .drafts: "drafts"
        case .saved: "saved"
        case .chats: filter == .favourites ? "favourites" : "all"
        }
    }

    private var shortcutRow: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: Tokens.Spacing.s) {
                QuickFilter(title: ChatStrings.dmsFilterAll, icon: "lucide-message-circle", selected: section == .chats && filter != .favourites) {
                    filter = .all
                    section = .chats
                }
                .id("all")
                .accessibilityIdentifier("home-filter-all")
                QuickFilter(title: ChatStrings.dmsFilterFavourites, icon: "lucide-star", selected: section == .chats && filter == .favourites) {
                    filter = .favourites
                    section = .chats
                }
                .id("favourites")
                .accessibilityIdentifier("home-filter-favourites")
                QuickFilter(title: ChatStrings.homeDrafts, icon: "lucide-pencil-line", selected: section == .drafts) {
                    section = .drafts
                }
                .id("drafts")
                .accessibilityIdentifier("home-tile-drafts")
                QuickFilter(title: ChatStrings.homeSaved, icon: "lucide-bookmark", selected: section == .saved) {
                    section = .saved
                }
                .id("saved")
                .accessibilityIdentifier("home-tile-saved")
            }
            .padding(.horizontal, Tokens.Spacing.l)
            // The top margin is the filter bar's.
            .padding(.bottom, Tokens.Spacing.s)
        }
        // The glass's edge and its press reach past the row.
        .scrollClipDisabled()
    }

    // MARK: Rows

    @ViewBuilder
    private func row(_ item: ChatListItem, names: [String: String], first: Bool) -> some View {
        switch item {
        case let .dm(dm): dmRow(dm, item: item, names: names, first: first)
        case let .channel(channel, _): channelRow(channel, item: item, names: names, first: first)
        case let .record(chat): recordRow(chat, item: item, names: names, first: first)
        }
    }

    private func dmRow(_ dm: DmConversation, item: ChatListItem, names: [String: String], first: Bool) -> some View {
        Button {
            navigator.openConversation(channelID: dm.id, name: dm.name, type: "dm")
        } label: {
            ChatListRow(item: item, names: names)
        }
        .buttonStyle(.plain)
        .chatListRow(first: first)
        .swipeActions(edge: .leading, allowsFullSwipe: false) {
            Button {
                toggleMute(dm)
            } label: {
                Label(dm.isMuted ? ChatStrings.dmsUnmute : ChatStrings.dmsMute, systemImage: dm.isMuted ? "bell" : "bell.slash")
            }
            .tint(.gray)
            Button {
                togglePin(dm)
            } label: {
                Label(dm.isPinned ? ChatStrings.dmsUnpin : ChatStrings.dmsPin, systemImage: dm.isPinned ? "pin.slash" : "pin")
            }
            .tint(Tokens.Palette.primary)
        }
        .swipeActions(edge: .trailing, allowsFullSwipe: false) {
            Button(role: .destructive) {
                remove(dm)
            } label: {
                Label(CoreStrings.commonDelete, systemImage: "trash")
            }
            Button {
                archive(dm)
            } label: {
                Label(ChatStrings.dmsArchive, systemImage: "archivebox")
            }
            .tint(.orange)
        }
        .conversationMenu(.dm(dm), store: store) { id, patch in
            if patch.archived == false {
                Task { await store.loadDmList() }
                return
            }
            store.patchDm(id, patch)
        }
        .accessibilityIdentifier("dm-row-\(dm.id)")
    }

    private func channelRow(_ channel: ChatChannel, item: ChatListItem, names: [String: String], first: Bool) -> some View {
        Button {
            navigator.openConversation(channelID: channel.id, name: channel.name, type: channel.type)
        } label: {
            ChatListRow(item: item, names: names)
        }
        .buttonStyle(.plain)
        .chatListRow(first: first)
        .swipeActions(edge: .leading, allowsFullSwipe: false) {
            Button {
                toggleMute(channel)
            } label: {
                Label(channel.isMuted ? ChatStrings.dmsUnmute : ChatStrings.dmsMute, systemImage: channel.isMuted ? "bell" : "bell.slash")
            }
            .tint(.gray)
        }
        .conversationMenu(.channel(channel), store: store) { id, patch in
            store.patchChannel(id, patch)
            if patch.hasUnread == true { Task { await store.loadHome() } }
        }
        .accessibilityIdentifier("channel-row-\(channel.id)")
    }

    private func recordRow(_ chat: RecordChat, item: ChatListItem, names: [String: String], first: Bool) -> some View {
        Button {
            navigator.openConversation(channelID: chat.id, name: chat.displayName, type: "entity", entityType: chat.entityType)
        } label: {
            ChatListRow(item: item, names: names)
        }
        .buttonStyle(.plain)
        .chatListRow(first: first)
        .conversationMenu(.record(chat), store: store) { id, patch in
            // Undoing a failed unfollow or mark-read: load what the server has.
            if patch.isFollowing == true || patch.hasUnread == true {
                store.refreshRecordChats(.all, immediate: true)
                return
            }
            store.patchRecordChat(id, RecordChatPatch(isMuted: patch.isMuted, markRead: patch.hasUnread == false, unfollowed: patch.isFollowing == false))
        }
        .accessibilityIdentifier("record-row-\(chat.id)")
    }

    // MARK: Actions

    private func toggleMute(_ dm: DmConversation) {
        let next = !dm.isMuted
        store.patchDm(dm.id, ConversationPatch(isMuted: next))
        Task {
            do {
                try await store.updateMembership(channelID: dm.id, isMuted: next)
            } catch {
                store.patchDm(dm.id, ConversationPatch(isMuted: !next))
            }
        }
    }

    private func toggleMute(_ channel: ChatChannel) {
        let next = !channel.isMuted
        store.patchChannel(channel.id, ConversationPatch(isMuted: next))
        Task {
            do {
                try await store.updateMembership(channelID: channel.id, isMuted: next)
            } catch {
                store.patchChannel(channel.id, ConversationPatch(isMuted: !next))
            }
        }
    }

    private func togglePin(_ dm: DmConversation) {
        let next = !dm.isPinned
        store.patchDm(dm.id, ConversationPatch(isPinned: next))
        Task {
            do {
                try await store.pinDm(dm.id, pinned: next)
            } catch {
                store.patchDm(dm.id, ConversationPatch(isPinned: !next))
            }
        }
    }

    private func archive(_ dm: DmConversation) {
        store.removeDm(dm.id)
        Task {
            do {
                try await store.setArchived(dm.id, archived: true)
            } catch {
                await store.loadDmList()
            }
        }
    }

    private func remove(_ dm: DmConversation) {
        store.removeDm(dm.id)
        Task {
            do {
                try await store.leaveDm(dm.id)
            } catch {
                await store.loadDmList()
            }
        }
    }
}

/// A row of the chat list, as WeldMail's inbox row: the avatar (a channel's
/// `#` or lock, a record's type) at the top, the name bold while unread, the
/// date at the right, two lines of the latest message under it; at their end,
/// under the date, WhatsApp's circles in blue: the @ with how often it mentions
/// the caller, and the number of unread messages.
private struct ChatListRow: View {
    let item: ChatListItem
    let names: [String: String]

    var body: some View {
        let unread = item.isUnread && !item.isMuted
        ChatRowLayout(
            avatar: ChatRowAvatar(item: item, isDM: false),
            name: item.name,
            date: ChatDates.rowDate(item.lastMessageAt),
            preview: item.lastMessagePreview.map { MentionText.plainText($0, names: names) } ?? ChatStrings.dmsNoMessagesPreview,
            unread: unread,
            muted: item.isMuted,
            pinned: item.isPinned,
            // Mentions even while muted; the messages only while unread.
            mentions: item.mentionCount,
            count: unread ? item.unreadCount : 0
        )
    }
}

/// A draft as a row of the chat list: its conversation's avatar and name,
/// what was typed in place of the latest message, and when.
struct DraftListRow: View {
    let draft: DraftItem
    let names: [String: String]

    var body: some View {
        ChatRowLayout(
            avatar: ChatRowAvatar(item: draft.conversation, isDM: draft.isDM),
            name: draft.conversation?.name ?? draft.channelName,
            date: ChatDates.rowDate(draft.updatedAt),
            preview: MentionText.plainText(draft.content, names: names),
            unread: false,
            muted: draft.conversation?.isMuted ?? false,
            pinned: draft.conversation?.isPinned ?? false,
            mentions: 0,
            count: 0
        )
    }
}

/// A saved message as a row of the chat list: its conversation's avatar and
/// name, the message (after its author's name, in a channel) and when it
/// was saved.
struct SavedListRow: View {
    let bookmark: ChatBookmark
    let conversation: ChatListItem?
    let names: [String: String]
    let dms: [DmConversation]

    var body: some View {
        let isDM = bookmark.channelType == "dm"
        ChatRowLayout(
            avatar: ChatRowAvatar(item: conversation, isDM: isDM),
            name: conversation?.name ?? SavedRules.bookmarkConversation(bookmark, dms: dms),
            date: ChatDates.rowDate(bookmark.createdAt),
            preview: preview(isDM: isDM),
            unread: false,
            muted: conversation?.isMuted ?? false,
            pinned: conversation?.isPinned ?? false,
            mentions: 0,
            count: 0
        )
    }

    private func preview(isDM: Bool) -> String {
        let text = SavedRules.bookmarkText(bookmark, names: names)
        guard !isDM, let author = bookmark.messageAuthorName, !author.isEmpty else { return text }
        return "\(author): \(text)"
    }
}

/// The chat list row's layout, WeldMail's inbox row.
private struct ChatRowLayout<Avatar: View>: View {
    /// WeldMail's row metrics: the avatar's drop to line up with the name,
    /// and the gap between it and the text.
    static var avatarTop: CGFloat { 3 }
    static var avatarGap: CGFloat { 10 }
    /// WeldMail's pin marker (`blue-500`).
    static var pin: Color { ChatColors.dynamic(0x3B82F6, 0x3B82F6) }

    let avatar: Avatar
    let name: String
    let date: String
    let preview: String
    let unread: Bool
    let muted: Bool
    let pinned: Bool
    let mentions: Int
    let count: Int

    var body: some View {
        let mutedColor = Tokens.Palette.mutedForeground
        HStack(alignment: .top, spacing: Self.avatarGap) {
            avatar
                .padding(.top, Self.avatarTop)
            VStack(alignment: .leading, spacing: 3) {
                HStack(alignment: .firstTextBaseline, spacing: 6) {
                    HStack(alignment: .firstTextBaseline, spacing: 6) {
                        Text(name)
                            .font(.inter(.callout, weight: unread ? .semibold : .medium))
                            .foregroundStyle(Tokens.Palette.foreground.opacity(unread ? 1 : 0.85))
                            .lineLimit(1)
                    }
                    .layoutPriority(1)
                    Spacer(minLength: Tokens.Spacing.s)
                    if muted { marker("bell.slash", mutedColor, ChatStrings.dmsFilterMuted) }
                    if pinned { marker("pin.fill", Self.pin, ChatStrings.dmsFilterFavourites) }
                    Text(date)
                        .font(.inter(.footnote, weight: unread ? .semibold : .regular))
                        .foregroundStyle(unread ? Tokens.Palette.foreground : mutedColor)
                        .fixedSize()
                }
                HStack(alignment: .top, spacing: Tokens.Spacing.s) {
                    // Two lines, as WhatsApp's: a short message keeps the room, so the rows line up.
                    Text(preview)
                        .font(.inter(.subheadline))
                        .foregroundStyle(unread ? Tokens.Palette.foreground.opacity(0.85) : mutedColor)
                        .lineLimit(2, reservesSpace: true)
                        .multilineTextAlignment(.leading)
                        .frame(maxWidth: .infinity, alignment: .leading)
                    if mentions > 0 || unread {
                        UnreadMarks(mentions: mentions, count: count, unread: unread)
                            .padding(.top, 1)
                    }
                }
            }
        }
        .padding(.horizontal, Tokens.Spacing.l)
        .padding(.vertical, 14)
        .contentShape(Rectangle())
    }

    private func marker(_ symbol: String, _ tint: Color, _ label: String) -> some View {
        Image(systemName: symbol)
            .font(.system(size: 12))
            .foregroundStyle(tint)
            .accessibilityLabel(label)
    }
}

/// A chat row's avatar: a person's for a DM; for a channel its `#` (or lock,
/// when private), for a record chat its type, on a grey tile of the same
/// shape. Without the conversation, a DM's bubble or a `#`.
private struct ChatRowAvatar: View {
    static let size: CGFloat = 28

    let item: ChatListItem?
    let isDM: Bool

    var body: some View {
        switch item {
        case let .dm(dm):
            DmAvatar(dm: dm, size: Self.size)
        case let .channel(channel, _):
            tile(channel.isDM ? "lucide-message-circle" : (channel.isPrivate ? "lucide-lock" : "lucide-hash"))
        case let .record(chat):
            tile(RecordChatRules.lucideIcon(chat.entityType))
        case .none:
            tile(isDM ? "lucide-message-circle" : "lucide-hash")
        }
    }

    private func tile(_ icon: String) -> some View {
        Image(icon)
            .resizable()
            .renderingMode(.template)
            .scaledToFit()
            .frame(width: 15, height: 15)
            .foregroundStyle(Tokens.Palette.foreground.opacity(0.7))
            .frame(width: Self.size, height: Self.size)
            .background(Tokens.Palette.secondary, in: AvatarShape())
            .accessibilityHidden(true)
    }
}

extension ChatListLogic.Filter {
    /// The filter's name in the header's menu, as on its chip.
    var label: String {
        switch self {
        case .all: ChatStrings.dmsFilterAll
        case .unread: ChatStrings.dmsFilterUnread
        case .dms: ChatStrings.tabsDms
        case .channels: ChatStrings.homeChannelsGroup
        case .favourites: ChatStrings.dmsFilterFavourites
        case .muted: ChatStrings.dmsFilterMuted
        }
    }
}

/// WhatsApp's circles, in blue, at the end of a chat row: the @ with how
/// often the chat mentions the caller, then the number of unread messages
/// ("99+" above 99), or a dot when the server doesn't count them.
struct UnreadMarks: View {
    let mentions: Int
    let count: Int
    let unread: Bool

    /// Blue (`blue-500`), as the pin beside the time; the app's other
    /// badges stay red.
    static let fill = ChatColors.dynamic(0x3B82F6, 0x3B82F6)

    var body: some View {
        HStack(spacing: 4) {
            if mentions > 0 {
                HStack(spacing: 2) {
                    Image("lucide-at-sign")
                        .renderingMode(.template)
                        .resizable()
                        .frame(width: 12, height: 12)
                        .accessibilityHidden(true)
                    number(mentions)
                }
                .padding(.horizontal, 6)
                .frame(minHeight: 20)
                .background(Self.fill, in: Capsule())
            }
            if count > 0 {
                number(count)
                    .padding(.horizontal, 6)
                    .frame(minWidth: 20, minHeight: 20)
                    .background(Self.fill, in: Capsule())
            } else if unread && mentions == 0 {
                Circle()
                    .fill(Self.fill)
                    .frame(width: 10, height: 10)
                    .frame(width: 20, height: 20)
                    .accessibilityLabel(ChatStrings.dmsFilterUnread)
            }
        }
        .foregroundStyle(.white)
        .fixedSize()
        .accessibilityElement(children: .combine)
    }

    private func number(_ value: Int) -> some View {
        Text(value > 99 ? "99+" : "\(value)")
            .font(.inter(size: 12, weight: .semibold))
            .monospacedDigit()
    }
}

extension View {
    /// A row of the chat list, as WeldMail's inbox: the row has its own
    /// padding, the line under it runs the full width, and none sits over the
    /// first, under the filters. The Calls list's rows too.
    func chatListRow(first: Bool) -> some View {
        listRowInsets(EdgeInsets())
            .listRowSeparatorTint(Tokens.Palette.border.opacity(0.55))
            .listRowSeparator(first ? .hidden : .automatic, edges: .top)
            .alignmentGuide(.listRowSeparatorLeading) { _ in 0 }
            .alignmentGuide(.listRowSeparatorTrailing) { $0[.trailing] }
    }
}

