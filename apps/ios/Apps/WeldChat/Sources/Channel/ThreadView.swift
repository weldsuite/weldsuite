import SwiftUI
import WeldCore
import WeldUI

/// A thread: the message it hangs off, "N replies", the replies, and a
/// reply box with mentions. `draft` is the text carried over when a reply
/// chain moves into the thread.
struct ThreadView: View {
    let env: AppEnvironment
    let store: ChatStore
    let person: Person
    let messageID: String
    let channelID: String

    @Environment(ChatNavigator.self) private var navigator
    @Environment(Toaster.self) private var toaster
    @FocusState private var focused: Bool

    @State private var parent: ChatMessage?
    @State private var replies: [ChatMessage] = []
    @State private var agents: [ChannelMemberInfo] = []
    @State private var input: String
    @State private var loading = true
    @State private var loadError: APIError?
    @State private var sending = false
    @State private var viewer: ImageViewerState?

    private static let bottomID = "thread-bottom"

    init(env: AppEnvironment, store: ChatStore, person: Person, messageID: String, channelID: String, draft: String?) {
        self.env = env
        self.store = store
        self.person = person
        self.messageID = messageID
        self.channelID = channelID
        _input = State(initialValue: draft ?? "")
    }

    private var names: [String: String] {
        var names = store.memberNames
        for agent in agents {
            if let name = agent.name { names[agent.userID] = name }
        }
        return names
    }

    private var ordered: [ChatMessage] {
        MessageLayout.chronological(replies)
    }

    var body: some View {
        let names = self.names
        let rows = ordered
        ScrollViewReader { proxy in
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 0) {
                    if let parent {
                        // The thread link belongs to the channel, not here.
                        MessageRow(message: threadRoot(parent), compact: false, names: names, selfID: person.id, interactive: false, actions: actions)
                        if !rows.isEmpty {
                            HStack(spacing: Tokens.Spacing.s) {
                                VStack { Divider() }
                                Text(ChatStrings.channelReplyCount(rows.count))
                                    .font(.inter(.caption, weight: .semibold))
                                    .foregroundStyle(.quiet)
                                VStack { Divider() }
                            }
                            .padding(.horizontal, Tokens.Spacing.l)
                            .padding(.vertical, Tokens.Spacing.s)
                        }
                    } else if loading {
                        ProgressView().frame(maxWidth: .infinity).padding(.vertical, 48)
                    } else if let loadError {
                        LoadErrorView(error: loadError) { await load() }
                    }
                    ForEach(Array(rows.enumerated()), id: \.element.id) { index, reply in
                        MessageRow(
                            message: reply,
                            compact: MessageLayout.isCompact(reply, previous: index > 0 ? rows[index - 1] : nil),
                            names: names,
                            selfID: person.id,
                            interactive: false,
                            endsRun: MessageLayout.endsRun(reply, next: index + 1 < rows.count ? rows[index + 1] : nil),
                            actions: actions
                        )
                        .id(reply.id)
                    }
                    // The 24pt between the last reply and the composer's glass.
                    Color.clear.frame(height: Tokens.Spacing.xl).id(Self.bottomID)
                }
            }
            .defaultScrollAnchor(.bottom)
            .followsComposer()
            .scrollDismissesKeyboard(.interactively)
            // A tap on the replies, or beside the field, puts the keyboard away.
            .simultaneousGesture(TapGesture().onEnded {
                if focused { focused = false }
            })
            .accessibilityIdentifier("thread-list")
            .onChange(of: rows.last?.id) { _, _ in
                withAnimation { proxy.scrollTo(Self.bottomID, anchor: .bottom) }
            }
        }
        .safeAreaInset(edge: .bottom, spacing: 0) { composer }
        .navigationTitle(ChatStrings.threadTitle)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar(.hidden, for: .tabBar)
        .task { await load() }
        .refreshable { await load() }
        .fullScreenCover(item: $viewer) { state in ImageViewer(state: state) }
    }

    private var actions: MessageRowActions {
        var actions = MessageRowActions()
        actions.openImage = { url in
            let all = (parent.map { [$0] } ?? []) + replies
            viewer = ImageViewerState(images: ChannelRules.images(all), start: url)
        }
        actions.openProfile = { userID in navigator.open(.member(userID: userID)) }
        return actions
    }

    private func threadRoot(_ message: ChatMessage) -> ChatMessage {
        var root = message
        root.threadReplyCount = 0
        return root
    }

    private var composer: some View {
        let query = MentionText.mentionQuery(input)
        return VStack(spacing: Tokens.Spacing.xs) {
            if let query {
                ChannelMentionPicker(
                    candidates: ChannelRules.mentionCandidates(query: query, agents: agents, people: store.roster)
                ) { candidate in
                    input = MentionText.insertMention(input, userID: candidate.userID)
                }
            }
            // The glass composer, as in the conversation, without attach or voice.
            GlassComposer(
                placeholder: ChatStrings.threadReplyPlaceholder,
                text: $input,
                focus: $focused,
                inputID: "thread-input",
                canSend: canSend,
                sending: sending,
                sendID: "thread-send",
                onSend: { Task { await send() } }
            )
        }
        .padding(.bottom, 4)
    }

    private var canSend: Bool {
        !sending && !input.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    /// The parent by id (it may be older than the channel's first page) and its replies.
    private func load() async {
        do {
            let loadedParent = try await store.message(messageID)
            let page = try await store.messages(channelID: channelID, parentID: messageID, limit: 100)
            parent = loadedParent
            replies = page.items
            loadError = nil
            // Viewing it reads its notifications.
            Task { try? await store.markRead(channelID, threadID: messageID) }
        } catch {
            loadError = APIError.from(error)
        }
        loading = false
        await store.loadRosterIfNeeded()
        if agents.isEmpty, let members = try? await store.channelMembers(channelID) {
            agents = members.filter { $0.isAgent && $0.name != nil }
        }
    }

    /// Cleared at once; the text comes back when the send fails.
    private func send() async {
        let body = input.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !body.isEmpty, !sending else { return }
        sending = true
        input = ""
        defer { sending = false }
        do {
            _ = try await store.send(channelID: channelID, body: body, parentID: messageID)
            if let page = try? await store.messages(channelID: channelID, parentID: messageID, limit: 100) {
                replies = page.items
            }
        } catch {
            if input.isEmpty { input = body }
            toaster.show(ChatStrings.threadReplyFailed)
        }
    }
}
