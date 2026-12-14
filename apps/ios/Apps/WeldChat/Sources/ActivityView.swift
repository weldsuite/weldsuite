import SwiftUI
import WeldCore
import WeldUI

/// Activity, as the platform's: what asks for your attention (mentions and
/// replies in your threads; a DM's messages show in the DM, missed calls on
/// the Calls tab), newest first, in the chat list's rows; the header's filter
/// circle picks All, Unread, Mentions or Replies. A tap marks it read and opens
/// the conversation.
struct ActivityView: View {
    let env: AppEnvironment
    let store: ChatStore
    let person: Person
    let workspace: WorkspaceRef
    let workspaces: [WorkspaceRef]

    @Environment(ChatNavigator.self) private var navigator
    @State private var state = LoadState<[ActivityNotification]>()
    @State private var filter: ActivityFilter = .all

    var body: some View {
        let names = store.memberNames
        let items = (state.data ?? [])
            .filter(filter.includes)
            .sorted { DmLogic.time($0.createdAt) > DmLogic.time($1.createdAt) }
        List {
            if state.isFirstLoad {
                ProgressView().frame(maxWidth: .infinity).listRowSeparator(.hidden)
            } else if state.data == nil {
                LoadErrorView(error: state.error) { await load() }
                    .listRowSeparator(.hidden)
            } else if items.isEmpty, filter != .all, state.data?.isEmpty == false {
                // Activity, but none of it what the filter asks for.
                ChatEmptyState(title: ChatStrings.searchNoResults, description: nil, symbol: "line.3.horizontal.decrease")
                    .listRowSeparator(.hidden)
            } else if items.isEmpty {
                ChatEmptyState(title: ChatStrings.activityEmptyTitle, description: ChatStrings.activityEmptyHint, symbol: "at")
                    .listRowSeparator(.hidden)
            } else {
                ForEach(items) { item in
                    Button {
                        open(item)
                    } label: {
                        ActivityRow(item: item, names: names, roster: store.roster, dms: store.dms)
                    }
                    .buttonStyle(.plain)
                    // The same lines as the chat list on Home.
                    .chatListRow(first: item.id == items.first?.id)
                    .accessibilityIdentifier("activity-row-\(item.id)")
                }
            }
        }
        .listStyle(.plain)
        .environment(\.defaultMinListRowHeight, 0)
        // No title: the tabs' header (`chatHeader`) is the top.
        .navigationBarTitleDisplayMode(.inline)
        // The tabs' header, with the filter in its own circle before search.
        .chatHeader(env: env, person: person, workspace: workspace, workspaces: workspaces, filter: {
            ListFilterMenu(options: ActivityFilter.allCases, selection: $filter, label: { $0.label }, identifier: "activity-filter")
        })
        .refreshable { await load() }
        .task {
            await store.loadRosterIfNeeded()
            await load()
        }
        .realtimeRefresh(env, topics: ["chat.user.\(person.id)", "notification.\(person.id)"]) { await load() }
    }

    private func load() async {
        state.loading = true
        do {
            let rows = try await store.listActivity()
            state = LoadState(data: rows.filter { ChatLogic.isActivityItem(category: $0.category, type: $0.notificationType) })
        } catch {
            state = LoadState(data: state.data, error: APIError.from(error))
        }
        await store.loadActivityUnread()
    }

    static func label(_ category: ChatLogic.ActivityCategory) -> String {
        switch category {
        case .mentions: ChatStrings.activityMentions
        case .replies: ChatStrings.activityReplies
        case .calls: ChatStrings.activityMissedCalls
        case .other: ChatStrings.activityOther
        }
    }

    private func open(_ item: ActivityNotification) {
        if !item.isRead {
            state.data = state.data?.map { $0.id == item.id ? read($0) : $0 }
            store.setActivityUnread(max(0, store.activityUnread - 1))
            Task { try? await store.markActivityRead(item.id) }
        }
        if let target = ChatLogic.conversation(fromActionURL: item.actionURL) {
            navigator.openConversation(channelID: target.channelID, type: target.isDM ? "dm" : nil)
        } else if let channelID = item.channelID {
            let isDM = store.dms.contains { $0.id == channelID }
            navigator.openConversation(channelID: channelID, name: item.channelName, type: isDM ? "dm" : nil)
        }
    }

    private func read(_ item: ActivityNotification) -> ActivityNotification {
        var next = item
        next.isRead = true
        return next
    }
}

/// One activity row, as a row of the chat list on Home: the actor's avatar,
/// the title (bold while unread) and when, the message under it on two
/// lines, and while unread Home's blue circle under the time with the kind's
/// icon in it (@ for a mention, the reply arrow for a reply).
private struct ActivityRow: View {
    /// The chat list's measures (Home's `ChatListRow`).
    static let avatarSize: CGFloat = 28
    static let avatarTop: CGFloat = 3
    static let avatarGap: CGFloat = 10

    let item: ActivityNotification
    let names: [String: String]
    let roster: [TeamMember]
    let dms: [DmConversation]

    var body: some View {
        let category = ChatLogic.activityCategory(item.notificationType)
        let unread = !item.isRead
        let muted = Tokens.Palette.mutedForeground
        // The feed names nobody: the actor from the workspace's people, as the platform does.
        let actor = item.actorID.flatMap { id in roster.first { $0.userID == id } }
        let actorName = item.actorName ?? actor?.displayName
        let actorAvatar = item.actorAvatar ?? actor?.picture
        // "in #channel" after the title; a DM is named after the person, not shown.
        let inChannel = item.channelName.flatMap { name in
            name.isEmpty || dms.contains(where: { $0.id == item.channelID }) ? nil : ChatStrings.activityInChannel(name: name)
        }
        // A missed call's body is the push's "Tap to call back": the row itself does that.
        let detail = (item.body ?? "").isEmpty || category == .calls ? nil : item.body
        HStack(alignment: .top, spacing: Self.avatarGap) {
            ChatAvatar(name: actorName ?? "?", url: actorAvatar, size: Self.avatarSize)
                .padding(.top, Self.avatarTop)
            VStack(alignment: .leading, spacing: 3) {
                HStack(alignment: .firstTextBaseline, spacing: Tokens.Spacing.s) {
                    (
                        Text(MentionText.plainText(item.title, names: names))
                            .font(.inter(.callout, weight: unread ? .semibold : .medium))
                            .foregroundColor(Tokens.Palette.foreground.opacity(unread ? 1 : 0.85))
                        + Text(inChannel.map { " \($0)" } ?? "")
                            .font(.inter(.callout))
                            .foregroundColor(muted)
                    )
                    .lineLimit(1)
                    Spacer(minLength: Tokens.Spacing.s)
                    Text(ChatDates.rowDate(item.createdAt))
                        .font(.inter(.footnote, weight: unread ? .semibold : .regular))
                        .foregroundStyle(unread ? Tokens.Palette.foreground : muted)
                        .fixedSize()
                }
                if detail != nil || unread {
                    HStack(alignment: .top, spacing: Tokens.Spacing.s) {
                        // Two lines, as the chat list's, so the rows line up.
                        Text(detail.map { MentionText.plainText($0, names: names) } ?? "")
                            .font(.inter(.subheadline))
                            .foregroundStyle(unread ? Tokens.Palette.foreground.opacity(0.85) : muted)
                            .lineLimit(2, reservesSpace: detail != nil)
                            .multilineTextAlignment(.leading)
                            .frame(maxWidth: .infinity, alignment: .leading)
                        if unread {
                            Image(Self.icon(category))
                                .renderingMode(.template)
                                .resizable()
                                .frame(width: 12, height: 12)
                                .foregroundStyle(.white)
                                .frame(width: 20, height: 20)
                                .background(UnreadMarks.fill, in: Circle())
                                .padding(.top, 1)
                                .accessibilityLabel(ChatStrings.dmsFilterUnread)
                        }
                    }
                }
            }
        }
        .padding(.horizontal, Tokens.Spacing.l)
        .padding(.vertical, 14)
        .contentShape(Rectangle())
    }

    static func icon(_ category: ChatLogic.ActivityCategory) -> String {
        switch category {
        case .mentions: "lucide-at-sign"
        case .replies: "lucide-reply"
        case .calls: "lucide-phone-missed"
        case .other: "lucide-user"
        }
    }
}

/// What Activity shows: everything, only what's unread, or one kind.
enum ActivityFilter: CaseIterable, Hashable {
    case all, unread, mentions, replies

    var label: String {
        switch self {
        case .all: ChatStrings.dmsFilterAll
        case .unread: ChatStrings.dmsFilterUnread
        case .mentions: ChatStrings.activityMentions
        case .replies: ChatStrings.activityReplies
        }
    }

    func includes(_ item: ActivityNotification) -> Bool {
        let category = ChatLogic.activityCategory(item.notificationType)
        switch self {
        case .all: return true
        case .unread: return !item.isRead
        case .mentions: return category == .mentions
        case .replies: return category == .replies
        }
    }
}

