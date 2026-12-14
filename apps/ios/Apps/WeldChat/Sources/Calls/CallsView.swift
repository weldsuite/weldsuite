import SwiftUI
import WeldCore
import WeldUI

/// The Calls tab's lists: the calls running now and the history, a page at a time.
@MainActor
@Observable
final class CallsModel {
    private(set) var active: [ActiveCallSummary] = []
    private(set) var history: [CallHistoryEntry] = []
    private(set) var loading = true
    private(set) var loadingMore = false
    private(set) var error: APIError?
    /// The history loaded at least once.
    private(set) var loaded = false

    @ObservationIgnored private var cursor: String?
    /// Bumped on every reload: a page that lands after one belongs to the old list.
    @ObservationIgnored private var generation = 0
    @ObservationIgnored private let api: CallAPI

    static let pageSize = 30

    init(env: AppEnvironment) {
        api = CallAPI(env: env)
    }

    /// The running calls and the first page of history; each on its own, so
    /// one failing still shows the other.
    func load() async {
        generation += 1
        let current = generation
        var failure: APIError?
        do {
            let calls = try await api.activeCalls()
            if current == generation { active = calls }
        } catch {
            failure = APIError.from(error)
        }
        do {
            let page = try await api.history(cursor: nil, limit: Self.pageSize)
            if current == generation {
                history = page.entries
                cursor = page.nextCursor
                loaded = true
            }
        } catch {
            failure = APIError.from(error)
        }
        guard current == generation else { return }
        error = failure
        loading = false
    }

    func loadMore() async {
        guard let cursor, !loadingMore else { return }
        loadingMore = true
        defer { loadingMore = false }
        let current = generation
        guard let page = try? await api.history(cursor: cursor, limit: Self.pageSize), current == generation else { return }
        let seen = Set(history.map(\.id))
        history += page.entries.filter { !seen.contains($0.id) }
        self.cursor = page.nextCursor
    }

    /// The history without the calls still running: those have their own Join rows.
    var recent: [CallHistoryEntry] {
        let live = Set(active.map(\.callID))
        return history.filter { !live.contains($0.id) }
    }

    /// A running call's history row says who it is with.
    func known(_ callID: String) -> CallHistoryEntry? {
        history.first { $0.id == callID }
    }
}

/// The Calls tab (port of the Expo app's `app/(tabs)/calls.tsx`): Join the
/// calls running in your conversations, call back, open the conversation.
struct CallsView: View {
    let env: AppEnvironment
    let manager: CallManager
    let person: Person
    let workspace: WorkspaceRef
    let workspaces: [WorkspaceRef]
    let onOpenConversation: (_ channelID: String, _ name: String, _ isDM: Bool) -> Void

    @State private var model: CallsModel
    @State private var joiningID: String?
    @State private var callingID: String?
    @State private var filter: CallsFilter = .all
    @Environment(Toaster.self) private var toaster: Toaster?

    init(
        env: AppEnvironment,
        manager: CallManager,
        person: Person,
        workspace: WorkspaceRef,
        workspaces: [WorkspaceRef],
        onOpenConversation: @escaping (_ channelID: String, _ name: String, _ isDM: Bool) -> Void
    ) {
        self.env = env
        self.manager = manager
        self.person = person
        self.workspace = workspace
        self.workspaces = workspaces
        self.onOpenConversation = onOpenConversation
        _model = State(initialValue: CallsModel(env: env))
    }

    var body: some View {
        // The history the filter lets through.
        let shown = model.recent.filter(filter.includes)
        List {
            if !model.active.isEmpty {
                Section {
                    ForEach(model.active) { call in
                        ongoingRow(call)
                    }
                } header: {
                    ListGroupHeader(label: ChatStrings.callsOngoing, count: model.active.count)
                        .listRowInsets(EdgeInsets())
                }
            }
            historySection(shown)
        }
        .listStyle(.plain)
        .environment(\.defaultMinListRowHeight, 0)
        .accessibilityIdentifier("calls-list")
        .overlay { placeholder(shown) }
        // The tabs' header, with the filter in its own circle before search.
        .chatHeader(env: env, person: person, workspace: workspace, workspaces: workspaces, filter: {
            ListFilterMenu(options: CallsFilter.allCases, selection: $filter, label: { $0.label }, identifier: "calls-filter")
        })
        .navigationBarTitleDisplayMode(.inline)
        .refreshable { await model.load() }
        .task { await model.load() }
        .task(id: manager.userID) { await listen() }
    }

    /// The past calls the filter lets through, a page at a time.
    private func historySection(_ shown: [CallHistoryEntry]) -> some View {
        Section {
            ForEach(shown) { entry in
                historyRow(entry, isFirst: entry.id == shown.first?.id, isLast: entry.id == shown.last?.id)
            }
            if model.loadingMore {
                ProgressView()
                    .frame(maxWidth: .infinity)
                    .listRowSeparator(.hidden)
            }
        } header: {
            if !model.active.isEmpty, !shown.isEmpty {
                ListGroupHeader(label: ChatStrings.callsRecent)
                    .listRowInsets(EdgeInsets())
            }
        }
    }

    @ViewBuilder
    private func placeholder(_ shown: [CallHistoryEntry]) -> some View {
        if model.active.isEmpty, shown.isEmpty, !model.recent.isEmpty {
            // Calls, but none the filter asks for.
            ChatEmptyState(title: ChatStrings.searchNoResults, symbol: "line.3.horizontal.decrease")
                .accessibilityIdentifier("calls-filter-empty")
        } else if model.active.isEmpty, model.recent.isEmpty {
            if model.loading {
                ProgressView()
            } else if let error = model.error, !model.loaded {
                LoadErrorView(error: error) { await model.load() }
            } else {
                ChatEmptyState(title: ChatStrings.callsEmptyTitle, description: ChatStrings.callsEmptyHint, symbol: "phone.arrow.up.right")
                    .accessibilityIdentifier("calls-empty")
            }
        }
    }

    /// A call starting or ending in one of the person's conversations while the list shows.
    private func listen() async {
        guard let userID = manager.userID, let realtime = env.realtime else { return }
        for await event in realtime.events(["chat.user.\(userID)"]) {
            if event.isResync || event.event == "call_started" || event.event == "call_ended" {
                await model.load()
            }
        }
    }

    // MARK: - Rows

    private func ongoingRow(_ call: ActiveCallSummary) -> some View {
        let isVideo = call.callType == .video
        let participants = ChatStrings.callsParticipantCount(call.participantCount)
        let subtitle = model.known(call.callID).map { CallRules.joined([CallRules.title($0), participants]) } ?? participants
        return HStack(spacing: Tokens.Spacing.m) {
            Image(systemName: isVideo ? "video.fill" : "phone.fill")
                .font(.system(size: 16))
                .foregroundStyle(ChatColors.joinGreen)
                .frame(width: 40, height: 40)
                .background(ChatColors.joinGreen.opacity(0.1), in: AvatarShape())
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                Text(isVideo ? ChatStrings.callsOngoingVideoCall : ChatStrings.callsOngoingVoiceCall)
                    .font(.inter(.subheadline, weight: .medium))
                    .lineLimit(1)
                Text(subtitle)
                    .font(.inter(size: 13))
                    .foregroundStyle(Tokens.Palette.mutedForeground)
                    .lineLimit(1)
            }
            Spacer(minLength: 0)
            Button {
                join(call.callID)
            } label: {
                if joiningID == call.callID {
                    ProgressView()
                } else {
                    Text(ChatStrings.callsJoin)
                        .bold()
                }
            }
            .buttonStyle(.borderedProminent)
            // The platform's Join on a running call: `bg-green-600`.
            .tint(ChatColors.joinGreen)
            .disabled(joiningID == call.callID)
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("calls-ongoing-\(call.callID)")
    }

    /// A past call, as a row of the iPhone's Phone app (Recents): the avatar,
    /// the name (red when missed) over an arrow for the direction and the kind
    /// of call, the time, and the call-back button in a grey circle.
    private func historyRow(_ entry: CallHistoryEntry, isFirst: Bool, isLast: Bool) -> some View {
        let S = RecentsStyle.self
        let incoming = entry.direction == "incoming"
        let missed = CallRules.isMissedIncoming(entry)
        let title = CallRules.title(entry)
        return HStack(spacing: 0) {
            avatar(entry, title: title)
            VStack(alignment: .leading, spacing: S.lineGap) {
                Text(title)
                    .font(S.name)
                    .foregroundStyle(missed ? S.missed : Tokens.Palette.foreground)
                    .lineLimit(1)
                HStack(alignment: .firstTextBaseline, spacing: S.arrowGap) {
                    Image(incoming ? "lucide-arrow-down-left" : "lucide-arrow-up-right")
                        .renderingMode(.template)
                        .resizable()
                        .frame(width: S.arrowIcon, height: S.arrowIcon)
                        // The arrow's ink, not its whole icon, takes up the room.
                        .frame(width: S.arrow, height: S.arrow)
                        .padding(.leading, S.arrowInset)
                        .alignmentGuide(.firstTextBaseline) { d in d[.bottom] + S.arrowLift }
                    Text(entry.callType == .video ? ChatStrings.callsVideoCall : ChatStrings.callsVoiceCall)
                        .font(S.detail)
                        .lineLimit(1)
                }
                .foregroundStyle(S.secondary)
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(CallRules.subtitle(entry))
            }
            .offset(y: S.textDrop)
            .padding(.leading, S.textGap)
            Spacer(minLength: S.timeGap)
            if let date = WeldDate.parse(entry.createdAt) {
                Text(CallRules.time(date))
                    .font(S.time)
                    .foregroundStyle(S.secondary)
                    .lineLimit(1)
                    .padding(.trailing, S.timeTrailing)
            }
            Button {
                callBack(entry, title: title)
            } label: {
                ZStack {
                    if callingID == entry.id {
                        ProgressView()
                    } else {
                        Image(entry.callType == .video ? "lucide-video-filled" : "lucide-phone-filled")
                            .renderingMode(.template)
                            .resizable()
                            .frame(width: S.callIcon, height: S.callIcon)
                            .foregroundStyle(S.blue)
                    }
                }
                .frame(width: S.callButton, height: S.callButton)
                .background(Tokens.Palette.muted, in: Circle())
            }
            .buttonStyle(.borderless)
            .disabled(callingID != nil)
            .accessibilityLabel(CallRules.joined([ChatStrings.callsCallBack, title]))
            .accessibilityIdentifier("calls-callback-\(entry.id)")
        }
        .frame(height: S.rowHeight)
        .padding(.leading, S.leading)
        .padding(.trailing, S.trailing)
        // The same lines as the chat list on Home.
        .chatListRow(first: isFirst)
        .contentShape(Rectangle())
        .onTapGesture { open(entry, title: title) }
        .accessibilityElement(children: .contain)
        .accessibilityAddTraits(.isButton)
        .accessibilityIdentifier("calls-row-\(entry.id)")
        .onAppear {
            if isLast {
                Task { await model.loadMore() }
            }
        }
    }

    @ViewBuilder
    private func avatar(_ entry: CallHistoryEntry, title: String) -> some View {
        let size = RecentsStyle.avatar
        if !CallRules.isDM(entry) || CallRules.isGroupDM(entry) {
            Image(CallRules.isDM(entry) ? "lucide-users" : "lucide-hash")
                .renderingMode(.template)
                .resizable()
                .frame(width: RecentsStyle.avatarIcon, height: RecentsStyle.avatarIcon)
                .foregroundStyle(Tokens.Palette.mutedForeground)
                .frame(width: size, height: size)
                .background(Tokens.Palette.muted, in: AvatarShape())
                .accessibilityHidden(true)
        } else {
            ChatAvatar(name: title, url: entry.counterpart?.avatar, size: size)
        }
    }

    // MARK: - Actions

    private func join(_ callID: String) {
        joiningID = callID
        Task {
            do {
                try await manager.joinCall(callID: callID, peer: nil)
            } catch {
                toaster?.show(ChatStrings.channelCallFailedBody)
            }
            joiningID = nil
        }
    }

    /// The same peer as the conversation's own call button, for the "calling" screen.
    private func callBack(_ entry: CallHistoryEntry, title: String) {
        let peer: CallPeer? = CallRules.isDM(entry)
            ? CallPeer(name: title, avatar: CallRules.isGroupDM(entry) ? nil : entry.counterpart?.avatar, isDirect: true)
            : nil
        callingID = entry.id
        Task {
            do {
                try await manager.startCall(channelID: entry.channelID, callType: entry.callType, peer: peer)
            } catch {
                toaster?.show(ChatStrings.channelCallFailedBody)
            }
            callingID = nil
        }
    }

    private func open(_ entry: CallHistoryEntry, title: String) {
        if CallRules.isDM(entry) {
            onOpenConversation(entry.channelID, title, true)
        } else {
            onOpenConversation(entry.channelID, entry.channelName ?? "", false)
        }
    }
}

/// What the call history shows: every call, the missed ones, or one direction.
enum CallsFilter: CaseIterable, Hashable {
    case all, missed, incoming, outgoing

    var label: String {
        switch self {
        case .all: ChatStrings.dmsFilterAll
        case .missed: ChatStrings.callsMissed
        case .incoming: ChatStrings.callsIncoming
        case .outgoing: ChatStrings.callsOutgoing
        }
    }

    func includes(_ entry: CallHistoryEntry) -> Bool {
        switch self {
        case .all: true
        case .missed: CallRules.isMissedIncoming(entry)
        case .incoming: entry.direction == "incoming"
        case .outgoing: entry.direction != "incoming"
        }
    }
}

/// The history rows' measures and colours, copied from the iPhone's Phone app
/// (Recents) on an iPhone 17 Pro.
enum RecentsStyle {
    static let rowHeight: CGFloat = 74
    static let leading: CGFloat = 16
    static let trailing: CGFloat = 16.5
    static let avatar: CGFloat = 40
    static let avatarIcon: CGFloat = 18
    /// From the avatar to the name, where the line under the row starts.
    static let textGap: CGFloat = 10
    static let name = Font.inter(size: 16.5, weight: .semibold)
    static let detail = Font.inter(size: 14.4)
    static let time = Font.inter(size: 14.25)
    /// Between the name and the kind of call.
    static let lineGap: CGFloat = 2.4
    static let textDrop: CGFloat = -0.55
    /// The direction arrow's ink, the icon it is drawn from, and its place.
    static let arrow: CGFloat = 8.7
    static let arrowIcon: CGFloat = 18
    static let arrowInset: CGFloat = 1.2
    static let arrowLift: CGFloat = 0.2
    static let arrowGap: CGFloat = 5.4
    static let timeGap: CGFloat = 9
    static let timeTrailing: CGFloat = 8
    static let callButton: CGFloat = 44
    static let callIcon: CGFloat = 16.5
    static let secondary = ChatColors.dynamic(0x808080, 0x98989F)
    static let missed = ChatColors.dynamic(0xFF383C, 0xFF4245)
    static let blue = ChatColors.dynamic(0x0088FF, 0x0091FF)
}
