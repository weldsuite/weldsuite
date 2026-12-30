import SwiftUI
import WeldCore
import WeldUI

/// Why the composer is held: no credits left, or no AI on this server.
enum ChatNotice {
    case none, credits, aiUnavailable
}

/// A chat: its messages, sending, and waiting for the reply. The server
/// saves the message and generates the reply in the background; the app
/// asks for the messages every 1.2 s until the reply is there, for at most
/// 90 s, as the Expo app did (the same as `ChatModel` in `ChatScreen.kt`).
@MainActor
@Observable
final class ChatModel {
    let chatID: String
    private(set) var name: String?
    private(set) var messages: [ChatMessage]?
    private(set) var error: APIError?
    private(set) var sending = false
    private(set) var notice = ChatNotice.none
    private(set) var credits: Credits?
    /// Text put back in the composer (a send that failed, a follow-up from a visual).
    var draft = ""

    @ObservationIgnored private let store: AgentStore
    /// The replies whose work the server knows was seen.
    @ObservationIgnored private var seenWork = 0

    init(store: AgentStore, chatID: String) {
        self.store = store
        self.chatID = chatID
    }

    var outOfCredits: Bool { AgentLogic.outOfCredits(credits) }

    func load() async {
        async let chats = (try? store.chats(limit: 50)) ?? []
        do {
            let list = try await store.messages(chatID)
            if let chat = await chats.first(where: { $0.id == chatID }) { name = chat.name }
            messages = list
            error = nil
        } catch {
            if Task.isCancelled { return }
            self.error = APIError.from(error)
        }
    }

    /// The balance, again after the browser (where credits are bought). Unknown never blocks.
    func loadCredits() async {
        if let credits = try? await store.credits() { self.credits = credits }
    }

    /// The screen came back (or the app from the background): the balance, and the messages unless one is on its way.
    func reload() async {
        await loadCredits()
        if !sending { await load() }
    }

    /// Sends `text` (or the draft); `onError` gets what to tell the person when it fails otherwise.
    func send(_ text: String? = nil, onError: @escaping (APIError) -> Void) {
        let content = (text ?? draft).trimmingCharacters(in: .whitespacesAndNewlines)
        guard !content.isEmpty, !sending, !outOfCredits else { return }
        let first = messages?.isEmpty ?? true
        draft = ""
        sending = true
        notice = .none
        Task {
            defer { sending = false }
            do {
                let turn = try await store.send(chatID, content: String(content.prefix(20_000)))
                messages = AgentLogic.appendIfMissing(messages ?? [], turn.userMessage)
                if turn.pending || turn.assistantMessage == nil {
                    await awaitReply(turn.userMessage.id)
                } else if let reply = turn.assistantMessage {
                    messages = AgentLogic.appendIfMissing(messages ?? [], reply)
                }
                if first {
                    Task {
                        if let title = try? await store.autoTitle(chatID, firstMessage: content) { name = title }
                    }
                }
            } catch {
                let api = APIError.from(error)
                switch api.status {
                case 402: notice = .credits
                case 503: notice = .aiUnavailable
                default: onError(api)
                }
                if draft.isEmpty { draft = content }
            }
        }
    }

    /// Cells of a spreadsheet the agent shows.
    func cells(_ sheetID: String, tab: String?, row: Int?) async throws -> SheetCells {
        try await store.sheetCells(sheetID, tab: tab, row: row, language: Locale.current.language.languageCode?.identifier ?? "en")
    }

    /// Work on screen is no news on Home any more. A failure is tried again with the next reply.
    func sawWork() async {
        let shown = (messages ?? []).filter { !$0.isUser }
        guard shown.count > seenWork, Work.shown(shown.dropFirst(seenWork)) else { return }
        if (try? await store.markWorkSeen(chatID)) != nil { seenWork = shown.count }
    }

    private func awaitReply(_ userMessageID: String) async {
        let deadline = Date().addingTimeInterval(AgentLogic.pollTimeout)
        while Date() < deadline {
            try? await Task.sleep(for: AgentLogic.pollInterval)
            if Task.isCancelled { return }
            guard let list = try? await store.messages(chatID) else { continue }
            messages = list
            if AgentLogic.hasReplyAfter(list, userMessageID: userMessageID) { return }
        }
    }
}

struct ChatView: View {
    let env: AppEnvironment
    @State private var model: ChatModel
    @Environment(AgentNavigator.self) private var navigator
    @Environment(Toaster.self) private var toaster
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.openURL) private var openURL
    @State private var appearedBefore = false
    @State private var opened: OpenedWork?

    init(env: AppEnvironment, store: AgentStore, id: String) {
        self.env = env
        _model = State(initialValue: ChatModel(store: store, chatID: id))
    }

    private var aiAvailable: Bool { env.isAvailable(AgentLogic.aiFeature) }
    private var held: Bool { model.sending || model.outOfCredits || !aiAvailable }

    private var title: String {
        AgentLogic.chatName(model.name) ?? (model.name == nil ? AgentStrings.chatTitle : AgentStrings.chatNewTitle)
    }

    var body: some View {
        VStack(spacing: 0) {
            if let messages = model.messages {
                thread(messages)
            } else if model.error != nil {
                LoadErrorView(error: model.error) { await model.load() }
                    .frame(maxHeight: .infinity)
                    .accessibilityIdentifier("load-error")
            } else {
                ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
            }
            Divider()
            composer
        }
        .navigationTitle(title)
        .navigationBarTitleDisplayMode(.inline)
        .task {
            if appearedBefore {
                await model.reload()
            } else {
                appearedBefore = true
                async let credits: Void = model.loadCredits()
                await model.load()
                await credits
            }
        }
        .task(id: model.messages?.count) { await model.sawWork() }
        .fullScreenCover(item: $opened) { work in
            WorkSheetView(
                opened: work,
                serverOrigin: env.serverURL.absoluteString,
                load: { tab, row in try await model.cells(work.work.id, tab: tab, row: row) },
                onSay: held ? nil : { text in
                    opened = nil
                    say(text)
                },
                onClose: { opened = nil }
            )
        }
        .onChange(of: scenePhase) { _, phase in
            if phase == .active { Task { await model.reload() } }
        }
        .onAppear { OpenChat.id = model.chatID }
        .onDisappear {
            if OpenChat.id == model.chatID { OpenChat.id = nil }
        }
        .accessibilityIdentifier("chat")
    }

    private func say(_ text: String) {
        model.send(text, onError: { toaster.show($0) })
    }

    /// A spreadsheet opens in the app; a presentation and a whiteboard have no screen here.
    private func open(_ work: WorkSpec, at place: CellPlace?) {
        if work.kind == "sheet" {
            opened = OpenedWork(work: work, place: place)
        } else if let page = work.webPage(serverOrigin: env.serverURL.absoluteString) {
            openURL(page)
        }
    }

    private func thread(_ messages: [ChatMessage]) -> some View {
        let sheets = Work.sheets(messages)
        return ScrollViewReader { proxy in
            ScrollView {
                LazyVStack(alignment: .leading, spacing: Tokens.Spacing.s) {
                    if messages.isEmpty, !model.sending {
                        Text(AgentStrings.chatEmpty)
                            .font(.inter(.subheadline))
                            .foregroundStyle(Tokens.Palette.mutedForeground)
                            .multilineTextAlignment(.center)
                            .frame(maxWidth: .infinity)
                            .padding(.top, 48)
                            .accessibilityIdentifier("chat-empty")
                    }
                    ForEach(Array(messages.enumerated()), id: \.element.id) { index, message in
                        MessageView(
                            message: message,
                            serverOrigin: env.serverURL.absoluteString,
                            answerable: index == messages.count - 1 && !model.sending && !model.outOfCredits,
                            ask: held ? nil : { prompt in model.draft = prompt },
                            say: held || index != messages.count - 1 ? nil : { say($0) },
                            sheet: sheets[message.id],
                            openWork: { open($0, at: $1) },
                            onAnswer: { answer in model.send(answer, onError: { toaster.show($0) }) }
                        )
                        .id(message.id)
                    }
                    if model.sending {
                        Bubble(text: AgentStrings.commonThinking, mine: false, muted: true)
                            .accessibilityIdentifier("thinking")
                    }
                    if model.notice == .credits || model.outOfCredits {
                        Button { navigator.open(.credits) } label: {
                            VStack(alignment: .leading, spacing: Tokens.Spacing.xs) {
                                Text(AgentStrings.creditsExhausted)
                                    .font(.inter(.subheadline))
                                    .foregroundStyle(Tokens.Status.danger)
                                Text(AgentStrings.chatTopUp)
                                    .font(.inter(.subheadline, weight: .semibold))
                                    .foregroundStyle(Tokens.Palette.link)
                            }
                            .padding(Tokens.Spacing.m)
                        }
                        .buttonStyle(.plain)
                        .accessibilityIdentifier("credits-notice")
                    }
                    if model.notice == .aiUnavailable {
                        Text(AgentStrings.chatAiUnavailable)
                            .font(.inter(.subheadline))
                            .foregroundStyle(Tokens.Status.danger)
                            .padding(Tokens.Spacing.m)
                            .accessibilityIdentifier("ai-unavailable")
                    }
                    Color.clear.frame(height: 1).id("bottom")
                }
                .padding(.horizontal, Tokens.Spacing.l)
                .padding(.vertical, Tokens.Spacing.m)
            }
            .scrollDismissesKeyboard(.interactively)
            .onAppear { proxy.scrollTo("bottom", anchor: .bottom) }
            .onChange(of: messages.count) { _, _ in withAnimation { proxy.scrollTo("bottom", anchor: .bottom) } }
            .onChange(of: model.sending) { _, _ in withAnimation { proxy.scrollTo("bottom", anchor: .bottom) } }
            .onChange(of: model.notice) { _, _ in withAnimation { proxy.scrollTo("bottom", anchor: .bottom) } }
        }
    }

    private var composer: some View {
        HStack(alignment: .bottom, spacing: Tokens.Spacing.s) {
            let placeholder = !aiAvailable ? AgentStrings.chatAiUnavailable
                : model.outOfCredits ? AgentStrings.chatComposerNoCredits
                : AgentStrings.chatComposerPlaceholder
            TextField(placeholder, text: $model.draft, axis: .vertical)
                .lineLimit(1...5)
                .font(.inter(.body))
                .padding(.horizontal, Tokens.Spacing.m)
                .padding(.vertical, 10)
                .background(Tokens.Palette.muted, in: RoundedRectangle(cornerRadius: 16))
                .disabled(held)
                .accessibilityIdentifier("chat-input")
            Button {
                model.send(onError: { toaster.show($0) })
            } label: {
                Image(systemName: "arrow.up")
                    .font(.system(size: 16, weight: .semibold))
                    .foregroundStyle(Tokens.Palette.primaryForeground)
                    .frame(width: 40, height: 40)
                    .background(Tokens.Palette.primary, in: Circle())
            }
            .disabled(held || model.draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            .opacity(held || model.draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? 0.5 : 1)
            .accessibilityLabel(AgentStrings.commonSend)
            .accessibilityIdentifier("chat-send")
        }
        .padding(.horizontal, Tokens.Spacing.m)
        .padding(.vertical, Tokens.Spacing.s)
    }
}

/// One message. A reply's charts, figures, tables and record cards sit
/// between its text, where the agent showed them; its questions follow as
/// cards whose options answer it (only on the latest message).
private struct MessageView: View {
    let message: ChatMessage
    let serverOrigin: String
    let answerable: Bool
    let ask: ((String) -> Void)?
    let say: ((String) -> Void)?
    /// The spreadsheet the links in its text point into.
    let sheet: WorkSpec?
    let openWork: (WorkSpec, CellPlace?) -> Void
    let onAnswer: (String) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: Tokens.Spacing.s) {
            if message.isUser {
                Bubble(text: message.content, mine: true)
            } else {
                let reply = Visuals.splitReplyParts(message.content)
                ForEach(Array(Work.once(reply.parts).enumerated()), id: \.offset) { _, part in
                    switch part {
                    case let .text(text): Bubble(text: text, mine: false, openCells: sheet.map { sheet in { openWork(sheet, $0) } })
                    case let .visual(visual): ChatVisualCard(visual: visual, serverOrigin: serverOrigin, onAsk: ask)
                    case let .work(work): WorkCard(work: work, onOpen: { openWork(work, nil) }, onSay: say)
                    case let .change(change):
                        WorkChangeLine(change: change) {
                            let shown = sheet.flatMap { $0.id == change.id ? $0 : nil }
                            openWork(shown ?? WorkSpec(kind: "sheet", id: change.id, title: change.title), change.place)
                        }
                    case .pendingVisual: EmptyView()
                    }
                }
                ForEach(Self.distinct(message.questions + reply.questions), id: \.question) { question in
                    QuestionCard(question: question, enabled: answerable, onAnswer: onAnswer)
                }
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("message-\(message.id)")
    }

    /// One card per question, the first of each.
    static func distinct(_ questions: [AgentQuestion]) -> [AgentQuestion] {
        var seen = Set<String>()
        return questions.filter { seen.insert($0.question).inserted }
    }
}

/// A message bubble: the person's on the right in the primary colour, the agent's on the left.
private struct Bubble: View {
    let text: String
    let mine: Bool
    var muted = false
    var openCells: ((CellPlace) -> Void)?
    @ScaledMetric(relativeTo: .body) private var textSize: CGFloat = 17

    /// Inter ships no italic here, so it is Inter slanted.
    private var slanted: Font {
        guard let font = UIFont(name: "Inter-Regular", size: textSize) else { return .inter(.body).italic() }
        let slant = CGAffineTransform(a: 1, b: 0, c: 0.2, d: 1, tx: 0, ty: 0)
        return Font(UIFont(descriptor: font.fontDescriptor.withMatrix(slant), size: textSize) as CTFont)
    }

    /// The text as the agent wrote it, with its links to cells: they open the spreadsheet there, or are plain words without one.
    private var written: AttributedString {
        if mine { return AttributedString(text) }
        return Work.pieces(text).enumerated().reduce(into: AttributedString()) { written, piece in
            var part = AttributedString(piece.element.text)
            switch piece.element.style {
            case .plain: break
            case .bold: part.inlinePresentationIntent = .stronglyEmphasized
            case .italic: part.font = slanted
            case .code: part.inlinePresentationIntent = .code
            }
            if piece.element.place != nil, openCells != nil {
                part.link = URL(string: "\(Self.cells):\(piece.offset)")
                part.foregroundColor = Tokens.Palette.agentInk
                part.underlineStyle = .single
            }
            written += part
        }
    }

    private static let cells = "weldagent-cells"

    /// Opens the cells a tapped link stands for; any other link goes where links go.
    private func follow(_ url: URL) -> OpenURLAction.Result {
        guard url.scheme == Self.cells, let index = Int(url.absoluteString.dropFirst(Self.cells.count + 1)) else { return .systemAction }
        let pieces = Work.pieces(text)
        if pieces.indices.contains(index), let place = pieces[index].place { openCells?(place) }
        return .handled
    }

    var body: some View {
        HStack {
            if mine { Spacer(minLength: 40) }
            Text(written)
                .environment(\.openURL, OpenURLAction { follow($0) })
                .font(.inter(.body))
                .foregroundStyle(mine ? Tokens.Palette.primaryForeground : muted ? Tokens.Palette.mutedForeground : Tokens.Palette.foreground)
                .textSelection(.enabled)
                .padding(.horizontal, 14)
                .padding(.vertical, 10)
                .background(mine ? Tokens.Palette.primary : Tokens.Palette.muted, in: RoundedRectangle(cornerRadius: 18))
            if !mine { Spacer(minLength: 40) }
        }
    }
}

/// A question the agent asked: its options answer it.
private struct QuestionCard: View {
    let question: AgentQuestion
    let enabled: Bool
    let onAnswer: (String) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(question.question).font(.inter(.body, weight: .semibold))
            ForEach(question.options, id: \.label) { option in
                Button { onAnswer(option.label) } label: {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(option.label)
                            .font(.inter(.body))
                            .foregroundStyle(Tokens.Palette.foreground)
                        if let description = option.description { Hint(description) }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal, Tokens.Spacing.m)
                    .padding(.vertical, 10)
                    .background(Tokens.Palette.muted, in: RoundedRectangle(cornerRadius: 12))
                }
                .buttonStyle(.plain)
                .disabled(!enabled)
                .opacity(enabled ? 1 : 0.5)
                .accessibilityIdentifier("question-option")
            }
        }
        .padding(Tokens.Spacing.m)
        .overlay(RoundedRectangle(cornerRadius: 16).stroke(Tokens.Palette.border))
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("question")
    }
}
