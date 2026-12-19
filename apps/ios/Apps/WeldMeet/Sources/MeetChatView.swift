import SwiftUI
import UIKit
import WeldCore
import WeldUI

// The meeting's chat, drawn as WeldChat's conversation (Apps/WeldChat/Sources/Channel):
// its bubbles, avatars, day lines, mention picker and glass composer, with the
// same measurements and colours, in the app's light or dark.

// MARK: - WeldChat's look

/// WeldChat's colours for a conversation (`ChatColors`, `ComposerColors`), light and dark.
enum MeetChatColors {
    static func dynamic(_ light: UInt32, _ dark: UInt32, lightOpacity: CGFloat = 1, darkOpacity: CGFloat = 1) -> Color {
        Color(uiColor: UIColor { traits in
            let isDark = traits.userInterfaceStyle == .dark
            let rgb = isDark ? dark : light
            return UIColor(
                red: CGFloat((rgb >> 16) & 0xFF) / 255,
                green: CGFloat((rgb >> 8) & 0xFF) / 255,
                blue: CGFloat(rgb & 0xFF) / 255,
                alpha: isDark ? darkOpacity : lightOpacity
            )
        })
    }

    /// Others' bubbles: one flat grey.
    static let bubble = dynamic(0xF0F0F0, 0x2A2C30)
    /// Yours: one flat light blue.
    static let ownBubble = dynamic(0xDBEAFE, 0x1E3A5F)
    /// The time in your bubble: its blue, faded.
    static let ownTime = dynamic(0x1E3A5F, 0xBFDBFE, lightOpacity: 0.55, darkOpacity: 0.6)
    /// A mention in a message.
    static let mentionText = dynamic(0x2563EB, 0x60A5FA)
    static let mentionFill = dynamic(0xEFF6FF, 0x172554)
    /// The round send button.
    static let action = dynamic(0x4AA5F8, 0x4AA5F8)
    static let caret = dynamic(0x52B9F8, 0x52B9F8)
    /// The composer's glyphs and typed text.
    static let glyph = dynamic(0x000000, 0xFFFFFF)
    static let placeholder = dynamic(0x8D8D8D, 0x9B9B9B)
}

/// WeldChat's message measurements (`MessageMetrics`).
enum MeetChatMetrics {
    static let avatar: CGFloat = 28
    static let avatarRounding: CGFloat = 3
    static let avatarGap: CGFloat = 5
    static let rowPadding: CGFloat = Tokens.Spacing.s
    static let textSize: CGFloat = 16
    static let lineSpacing: CGFloat = 5
    static let timeSize: CGFloat = 11
    static let bubbleRadius: CGFloat = 24
    static let sharpCornerRadius: CGFloat = 6
    static let bubblePadding = EdgeInsets(top: 14, leading: 16, bottom: 14, trailing: 16)
    static let headerTop: CGFloat = 11
    static let headerGap: CGFloat = 5
    static let bubbleInset: CGFloat = 24
    static let theirInset: CGFloat = 24
    static let runGap: CGFloat = 3
    static let authorGap: CGFloat = 10
}

/// The composer's motion: the keyboard's curve, so it opens with the keyboard.
private enum MeetComposerMotion {
    static let keyboard = Animation.interpolatingSpring(mass: 3, stiffness: 1000, damping: 500)
}

// MARK: - Rules

enum MeetChatRules {
    /// One author's messages in a row on the same day are one run: close
    /// together, the name only in the first, the avatar by the last.
    static func continues(_ item: ChatMessage, after previous: ChatMessage?, calendar: Calendar = .current) -> Bool {
        guard let previous, previous.authorID == item.authorID, let a = item.createdAt, let b = previous.createdAt else { return false }
        return a >= b && calendar.isDate(a, inSameDayAs: b)
    }

    static func startsNewDay(_ item: ChatMessage, after previous: ChatMessage?, calendar: Calendar = .current) -> Bool {
        guard let previous, let a = item.createdAt, let b = previous.createdAt else { return previous == nil }
        return !calendar.isDate(a, inSameDayAs: b)
    }

    /// Today, yesterday, the weekday this week, else the date.
    static func dayLabel(_ date: Date, now: Date = Date(), calendar: Calendar = .current) -> String {
        let days = calendar.dateComponents([.day], from: calendar.startOfDay(for: date), to: calendar.startOfDay(for: now)).day ?? 0
        if days == 0 { return CoreStrings.commonToday }
        if days == 1 { return CoreStrings.commonYesterday }
        let style: Date.FormatStyle
        if days > 1, days < 7 {
            style = Date.FormatStyle(calendar: calendar).weekday(.wide)
        } else if calendar.isDate(date, equalTo: now, toGranularity: .year) {
            style = Date.FormatStyle(calendar: calendar).weekday(.wide).day().month(.wide)
        } else {
            style = Date.FormatStyle(calendar: calendar).day().month(.wide).year()
        }
        let label = date.formatted(style)
        return label.prefix(1).uppercased() + label.dropFirst()
    }

    /// The text with `@Name` of someone in the meeting, as the web's chat
    /// writes a mention, in WeldChat's mention blue.
    static func attributed(_ content: String, names: [String]) -> AttributedString {
        var result = AttributedString(content)
        for name in names.sorted(by: { $0.count > $1.count }) where !name.isEmpty {
            var from = content.startIndex
            while let range = content.range(of: "@" + name, options: .caseInsensitive, range: from ..< content.endIndex) {
                if let span = Range(range, in: result), result[span].foregroundColor == nil {
                    result[span].foregroundColor = MeetChatColors.mentionText
                    result[span].backgroundColor = MeetChatColors.mentionFill
                }
                from = range.upperBound
            }
        }
        return result
    }

    /// What follows an `@` at the end of the text, while a mention is being
    /// typed; nil when there is none.
    static func mentionQuery(_ text: String) -> String? {
        guard let at = text.lastIndex(of: "@") else { return nil }
        if at > text.startIndex, !text[text.index(before: at)].isWhitespace { return nil }
        let query = text[text.index(after: at)...]
        guard !query.contains(where: \.isNewline), query.count <= 30 else { return nil }
        return String(query)
    }

    /// The people whose name or a word of it starts with `query`.
    static func candidates(_ names: [String], query: String) -> [String] {
        let wanted = query.lowercased()
        return names.filter { name in
            let lower = name.lowercased()
            return wanted.isEmpty || lower.hasPrefix(wanted) || lower.split(separator: " ").contains { $0.hasPrefix(wanted) }
        }
    }

    /// The text with the `@query` at its end replaced by `@Name `.
    static func insert(_ name: String, into text: String) -> String {
        guard let at = text.lastIndex(of: "@") else { return text + "@" + name + " " }
        return String(text[..<at]) + "@" + name + " "
    }
}

// MARK: - The screen

/// The meeting's chat, full height, as WeldChat's conversation: the
/// messages from the bottom up, the glass composer over their foot.
struct MeetChatView: View {
    let room: MeetingRoom
    let userID: String
    let onFailed: () -> Void

    @Environment(\.dismiss) private var dismiss
    @State private var text = ""
    @State private var files: [PendingFile] = []
    @State private var sending = false
    @State private var showAttach = false
    /// The picked files over the server's limit, said in an alert.
    @State private var tooLargeNotice: String?
    @State private var viewer: MeetViewerState?
    @FocusState private var focused: Bool

    private static let bottomID = "chat-bottom"

    var body: some View {
        let messages = room.messages
        let names = mentionNames
        NavigationStack {
            ScrollViewReader { proxy in
                ScrollView {
                    LazyVStack(alignment: .leading, spacing: 0) {
                        if messages.isEmpty {
                            emptyState
                        }
                        ForEach(Array(messages.enumerated()), id: \.element.id) { index, message in
                            let previous = index > 0 ? messages[index - 1] : nil
                            let next = index + 1 < messages.count ? messages[index + 1] : nil
                            if MeetChatRules.startsNewDay(message, after: previous), let date = message.createdAt {
                                MeetChatDayLine(date: date)
                            }
                            MeetChatRow(
                                message: message,
                                mine: !userID.isEmpty && message.authorID == userID,
                                compact: MeetChatRules.continues(message, after: previous),
                                endsRun: next.map { !MeetChatRules.continues($0, after: message) } ?? true,
                                names: names
                            ) { url in
                                viewer = MeetViewerState(messages: messages, start: url)
                            }
                        }
                        // The 24pt between the last message and the composer's glass.
                        Color.clear.frame(height: Tokens.Spacing.xl).id(Self.bottomID)
                    }
                }
                .defaultScrollAnchor(.bottom)
                .scrollDismissesKeyboard(.interactively)
                .simultaneousGesture(TapGesture().onEnded { if focused { focused = false } })
                .onChange(of: messages.last?.id) { _, _ in
                    withAnimation(.easeOut(duration: 0.25)) { proxy.scrollTo(Self.bottomID, anchor: .bottom) }
                }
                .accessibilityIdentifier("chat-list")
            }
            .safeAreaInset(edge: .bottom, spacing: 0) {
                VStack(spacing: Tokens.Spacing.xs) {
                    if let query = MeetChatRules.mentionQuery(text) {
                        MeetMentionPicker(names: MeetChatRules.candidates(names, query: query)) { name in
                            text = MeetChatRules.insert(name, into: text)
                        }
                    }
                    MeetChatComposer(
                        placeholder: MeetStrings.chatPlaceholder,
                        text: $text,
                        focus: $focused,
                        files: files,
                        canSend: !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || !files.isEmpty,
                        sending: sending,
                        onAttach: {
                            focused = false
                            showAttach = true
                        },
                        onRemoveFile: { file in
                            files.removeAll { $0.id == file.id }
                            PickedFiles.discard(file)
                        },
                        onSend: send
                    )
                }
                .padding(.bottom, 4)
            }
            .background(Tokens.Palette.background)
            .navigationTitle(MeetStrings.chatTitle)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Button { dismiss() } label: { Image(systemName: "xmark") }
                        .accessibilityLabel(CoreStrings.commonClose)
                        .accessibilityIdentifier("chat-close")
                }
            }
        }
        .attachmentPicker(isPresented: $showAttach) { picked, tooLarge in
            files.append(contentsOf: picked)
            if !tooLarge.isEmpty {
                tooLargeNotice = tooLarge.map { MeetStrings.chatFileTooLarge(name: $0) }.joined(separator: "\n")
            }
        }
        .alert(tooLargeNotice ?? "", isPresented: Binding(get: { tooLargeNotice != nil }, set: { if !$0 { tooLargeNotice = nil } })) {}
        .fullScreenCover(item: $viewer) { state in
            MeetImageViewer(state: state)
        }
        .onAppear { room.chatVisible(true) }
        .onDisappear { room.chatVisible(false) }
    }

    /// The others in the meeting, and whoever wrote, to mention and to show mentioned.
    private var mentionNames: [String] {
        var seen = Set<String>()
        var names: [String] = []
        for person in room.participants where !person.isLocal {
            if let name = person.name?.trimmingCharacters(in: .whitespaces), !name.isEmpty, seen.insert(name.lowercased()).inserted { names.append(name) }
        }
        for message in room.messages where message.authorID != userID {
            let name = message.authorName.trimmingCharacters(in: .whitespaces)
            if !name.isEmpty, seen.insert(name.lowercased()).inserted { names.append(name) }
        }
        if let mine = room.myName, !mine.isEmpty, seen.insert(mine.lowercased()).inserted { names.append(mine) }
        return names
    }

    /// No messages yet, as WeldChat's start of a conversation: the icon in a
    /// muted rounded square and the meeting's name, then a muted line.
    private var emptyState: some View {
        VStack(alignment: .leading, spacing: Tokens.Spacing.s) {
            HStack(spacing: Tokens.Spacing.s) {
                Image("lucide-messages-square")
                    .renderingMode(.template)
                    .resizable()
                    .frame(width: 13, height: 13)
                    .foregroundStyle(Tokens.Palette.mutedForeground)
                    .frame(width: 24, height: 24)
                    .background(Tokens.Palette.muted, in: RoundedRectangle(cornerRadius: Tokens.Radius.medium))
                Text(room.title.isEmpty ? MeetStrings.chatTitle : room.title)
                    .font(.inter(.title3, weight: .semibold))
                    .lineLimit(1)
            }
            Text(MeetStrings.chatEmpty)
                .font(.inter(.subheadline))
                .foregroundStyle(Tokens.Palette.mutedForeground)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, Tokens.Spacing.m)
        .padding(.top, 32)
    }

    /// Empties the field and the files at once, as WeldChat's, so what's
    /// typed while it sends stays; a message that didn't go comes back.
    private func send() {
        let message = text
        let attached = files
        text = ""
        files = []
        sending = true
        Task {
            if await room.send(message, files: attached) {
                MeetFeel.toggle()
            } else {
                MeetFeel.error()
                if text.isEmpty { text = message }
                files = attached + files
                onFailed()
            }
            sending = false
        }
    }
}

// MARK: - Messages

/// A day's start, as WeldChat's: a hairline, the day, a hairline.
private struct MeetChatDayLine: View {
    let date: Date

    var body: some View {
        HStack(spacing: Tokens.Spacing.l) {
            Rectangle().fill(Tokens.Palette.border).frame(height: 1)
            Text(MeetChatRules.dayLabel(date))
                .font(.inter(.caption, weight: .medium))
                .foregroundStyle(Tokens.Palette.mutedForeground)
                .fixedSize()
            Rectangle().fill(Tokens.Palette.border).frame(height: 1)
        }
        .padding(.horizontal, MeetChatMetrics.rowPadding)
        .padding(.vertical, Tokens.Spacing.l)
    }
}

/// One message, as WeldChat's: yours on the right in light blue; someone
/// else's on the left in grey, their name in the first bubble of a run and
/// their avatar by the last.
private struct MeetChatRow: View {
    let message: ChatMessage
    let mine: Bool
    let compact: Bool
    let endsRun: Bool
    let names: [String]
    let openImage: (String) -> Void

    var body: some View {
        Group {
            if mine { own } else { theirs }
        }
        .padding(.horizontal, MeetChatMetrics.rowPadding)
        .padding(.top, compact ? MeetChatMetrics.runGap : MeetChatMetrics.authorGap)
        .accessibilityElement(children: message.attachments.isEmpty ? .combine : .contain)
        .accessibilityIdentifier("chat-message")
    }

    private var own: some View {
        column(header: false)
            .padding(.leading, MeetChatMetrics.bubbleInset)
            .frame(maxWidth: .infinity, alignment: .trailing)
    }

    private var theirs: some View {
        HStack(alignment: .bottom, spacing: MeetChatMetrics.avatarGap) {
            if endsRun {
                MeetChatAvatar(name: message.authorName, url: message.authorAvatar)
            } else {
                Color.clear.frame(width: MeetChatMetrics.avatar, height: 1)
            }
            column(header: !compact)
        }
        .padding(.trailing, MeetChatMetrics.theirInset)
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    /// The bubble, then the photos and files under it, as WeldChat's; only
    /// files: the author's name over them.
    private func column(header: Bool) -> some View {
        let edge: HorizontalAlignment = mine ? .trailing : .leading
        return VStack(alignment: edge, spacing: Tokens.Spacing.xs) {
            if !message.content.isEmpty {
                bubble(header: header)
            } else if header {
                authorName.padding(.leading, 4)
            }
            if !message.attachments.isEmpty {
                VStack(alignment: edge, spacing: Tokens.Spacing.s) {
                    ForEach(message.attachments) { attachment in
                        MeetAttachmentView(attachment: attachment, openImage: openImage)
                    }
                }
                .padding(.top, 4)
            }
        }
    }

    private var authorName: some View {
        Text(message.authorName)
            .font(.inter(size: 14, weight: .semibold))
            .foregroundStyle(Tokens.Palette.foreground)
            .lineLimit(1)
    }

    private func bubble(header: Bool) -> some View {
        let radius = MeetChatMetrics.bubbleRadius
        let sharp = MeetChatMetrics.sharpCornerRadius
        let shape = UnevenRoundedRectangle(
            topLeadingRadius: !mine && compact ? sharp : radius,
            bottomLeadingRadius: mine ? radius : sharp,
            bottomTrailingRadius: mine ? sharp : radius,
            topTrailingRadius: radius,
            style: .continuous
        )
        let time = message.createdAt?.formatted(date: .omitted, time: .shortened) ?? ""
        return VStack(alignment: .leading, spacing: MeetChatMetrics.headerGap) {
            if header {
                authorName
            }
            MeetChatText(
                content: MeetChatRules.attributed(message.content, names: names),
                time: time,
                timeColor: mine ? MeetChatColors.ownTime : Tokens.Palette.mutedForeground
            )
        }
        .padding(MeetChatMetrics.bubblePadding)
        .padding(.top, header ? MeetChatMetrics.headerTop - MeetChatMetrics.bubblePadding.top : 0)
        .background(mine ? MeetChatColors.ownBubble : MeetChatColors.bubble, in: shape)
    }
}

/// A message's text with its time at the end: after the last line when it
/// fits there, else in the corner under it, as WeldChat's.
private struct MeetChatText: View {
    let content: AttributedString
    let time: String
    let timeColor: Color

    var body: some View {
        let text = Text(content)
        if time.isEmpty {
            styled(text)
        } else {
            MeetTimedLine {
                styled(text + room)
                styled(text).hidden()
                Text(verbatim: time)
                    .font(.inter(size: MeetChatMetrics.timeSize))
                    .foregroundStyle(timeColor)
                    .accessibilityHidden(true)
            }
        }
    }

    private func styled(_ text: Text) -> some View {
        text
            .font(.inter(size: MeetChatMetrics.textSize))
            .lineSpacing(MeetChatMetrics.lineSpacing)
            .foregroundStyle(Tokens.Palette.foreground)
    }

    /// The time's room at the end of the last line: a gap and the time, invisible.
    private var room: Text {
        Text(verbatim: " \u{00A0}\u{00A0}" + time)
            .font(.inter(size: MeetChatMetrics.timeSize))
            .foregroundStyle(.clear)
    }
}

/// Places the time at the end of the text's last line, or in the corner under it.
private struct MeetTimedLine: Layout {
    static let cornerGrowth: CGFloat = 8
    static let cornerDrop: CGFloat = 7

    private struct Measure {
        let width: ProposedViewSize
        let time: ViewDimensions
        let size: CGSize
    }

    private func measure(_ proposal: ProposedViewSize, _ subviews: Subviews) -> Measure? {
        guard subviews.count == 3 else { return nil }
        let width = ProposedViewSize(width: proposal.width, height: nil)
        let text = subviews[0].dimensions(in: width)
        let bare = subviews[1].dimensions(in: width)
        let time = subviews[2].dimensions(in: .unspecified)
        let oneLine = abs(bare[.firstTextBaseline] - bare[.lastTextBaseline]) < 0.5
        let inCorner = oneLine || text.height > bare.height + 0.5
        let size = inCorner
            ? CGSize(width: max(bare.width, time.width), height: bare.height + Self.cornerGrowth)
            : CGSize(width: text.width, height: text.height)
        return Measure(width: width, time: time, size: size)
    }

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        measure(proposal, subviews)?.size ?? .zero
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        guard let measure = measure(proposal, subviews) else { return }
        subviews[0].place(at: bounds.origin, proposal: measure.width)
        subviews[1].place(at: bounds.origin, proposal: measure.width)
        let top = bounds.maxY + Self.cornerDrop - measure.time.height
        subviews[2].place(at: CGPoint(x: bounds.maxX - measure.time.width, y: top), proposal: .unspecified)
    }
}

/// The platform's avatar, as WeldChat draws it beside a message: a picture,
/// else the first letter on the name's colour, in the rounded square.
private struct MeetChatAvatar: View {
    let name: String
    let url: String?
    var size: CGFloat = MeetChatMetrics.avatar
    var extraRounding: CGFloat = MeetChatMetrics.avatarRounding

    var body: some View {
        Group {
            if let url, !url.isEmpty, let link = URL(string: url) {
                AsyncImage(url: link) { phase in
                    if let image = phase.image {
                        image.resizable().scaledToFill()
                    } else {
                        fallback
                    }
                }
            } else {
                fallback
            }
        }
        .frame(width: size, height: size)
        .clipShape(MeetAvatarShape(extra: extraRounding))
        .accessibilityHidden(true)
    }

    private var fallback: some View {
        Text(name.trimmingCharacters(in: .whitespaces).first.map { String($0).uppercased() } ?? "?")
            .font(.inter(size: size * 0.42, weight: .medium))
            .foregroundStyle(.white)
            .frame(width: size, height: size)
            .background(PlatformColors.avatar(name))
    }
}

/// The platform's avatar shape: corners a third of its width, plus `extra`.
private struct MeetAvatarShape: Shape {
    var extra: CGFloat = 0

    func path(in rect: CGRect) -> Path {
        Path(roundedRect: rect, cornerRadius: min(rect.width, rect.height) * 0.32 + extra, style: .continuous)
    }
}

// MARK: - The composer

/// The people to mention while `@…` is typed, as WeldChat's: a glass card as
/// wide as the open composer.
private struct MeetMentionPicker: View {
    let names: [String]
    let onSelect: (String) -> Void

    var body: some View {
        if !names.isEmpty {
            Group {
                if names.count > 4 {
                    ScrollView { rows.padding(.vertical, 6) }.frame(height: 228)
                } else {
                    rows.padding(.vertical, 6)
                }
            }
            .clipShape(RoundedRectangle(cornerRadius: 24, style: .circular))
            .background { MeetComposerSurface() }
            .background { MeetComposerShadow() }
            .padding(.horizontal, 12)
            .accessibilityIdentifier("mention-picker")
        }
    }

    private var rows: some View {
        VStack(spacing: 0) {
            ForEach(names, id: \.self) { name in
                Button {
                    onSelect(name)
                } label: {
                    HStack(spacing: Tokens.Spacing.s) {
                        MeetChatAvatar(name: name, url: nil, size: 24, extraRounding: 0)
                        Text(name).font(.inter(.subheadline, weight: .medium)).lineLimit(1)
                        Spacer(minLength: 0)
                    }
                    .padding(.horizontal, 17)
                    .padding(.vertical, Tokens.Spacing.s)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("mention-\(name)")
            }
        }
    }
}

/// WeldChat's composer: a 48pt glass pill (plus, the field, send) that
/// opens into a card as the keyboard comes up or files are picked, the
/// files on top, the field under them, and +, @ and send in a row below.
private struct MeetChatComposer: View {
    let placeholder: String
    @Binding var text: String
    var focus: FocusState<Bool>.Binding
    let files: [PendingFile]
    let canSend: Bool
    let sending: Bool
    let onAttach: () -> Void
    let onRemoveFile: (PendingFile) -> Void
    let onSend: () -> Void

    /// 0 closed, 1 open; animated, so the layout passes through every step.
    @State private var progress: CGFloat = 0

    private var hasNotices: Bool { !files.isEmpty }
    private var isOpen: Bool { focus.wrappedValue || !text.isEmpty || hasNotices }

    var body: some View {
        MeetComposerLayout(progress: progress, hasNotices: hasNotices) {
            MeetComposerShadow()
                .layoutValue(key: MeetComposerPart.self, value: .shadow)
            MeetComposerSurface()
                .contentShape(RoundedRectangle(cornerRadius: 24, style: .circular))
                .onTapGesture { focus.wrappedValue = true }
                .layoutValue(key: MeetComposerPart.self, value: .surface)
            if hasNotices {
                PendingFilesBar(files: files, onRemove: onRemoveFile)
                    .layoutValue(key: MeetComposerPart.self, value: .notices)
            }
            plus
                .layoutValue(key: MeetComposerPart.self, value: .plus)
            tools
                .opacity(progress)
                .allowsHitTesting(isOpen)
                .layoutValue(key: MeetComposerPart.self, value: .tools)
            TextField("", text: $text, prompt: Text(placeholder).foregroundStyle(MeetChatColors.placeholder), axis: .vertical)
                .font(.system(size: 17))
                .foregroundStyle(MeetChatColors.glyph)
                .tint(MeetChatColors.caret)
                .lineLimit(1 ... 6)
                .focused(focus)
                .submitLabel(.return)
                .accessibilityIdentifier("chat-input")
                .layoutValue(key: MeetComposerPart.self, value: .field)
            actionButton
                .layoutValue(key: MeetComposerPart.self, value: .action)
        }
        .padding(.bottom, focus.wrappedValue ? 8 : 0)
        .animation(MeetComposerMotion.keyboard, value: focus.wrappedValue)
        .onAppear { progress = isOpen ? 1 : 0 }
        .onChange(of: isOpen) { _, open in
            withAnimation(MeetComposerMotion.keyboard) { progress = open ? 1 : 0 }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("composer")
    }

    /// The "+": photos or a file.
    private var plus: some View {
        Button(action: onAttach) {
            MeetPlusGlyph()
                .stroke(MeetChatColors.glyph, style: StrokeStyle(lineWidth: 2, lineCap: .round))
                .frame(width: 18, height: 18)
                .frame(width: 48, height: 48)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(MeetStrings.chatAttach)
        .accessibilityIdentifier("composer-attach")
    }

    /// The open row's button after the plus: @, which starts a mention.
    private var tools: some View {
        HStack(spacing: 0) {
            Button {
                if MeetChatRules.mentionQuery(text) == nil {
                    let spaced = text.last.map(\.isWhitespace) ?? true
                    text += spaced ? "@" : " @"
                }
                focus.wrappedValue = true
            } label: {
                Image("lucide-at-sign")
                    .renderingMode(.template)
                    .resizable()
                    .frame(width: 20, height: 20)
                    .foregroundStyle(MeetChatColors.glyph)
                    .frame(width: 34, height: 34)
                    .frame(width: 40, height: 48)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel(MeetStrings.chatMention)
            .accessibilityIdentifier("composer-mention")
        }
        .padding(.leading, 40)
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    /// Send: a 32pt blue circle once there is something to send.
    private var actionButton: some View {
        let send = canSend || sending
        return ZStack {
            if send {
                Button(action: onSend) {
                    ZStack {
                        Circle().fill(MeetChatColors.action)
                        if sending {
                            ProgressView().controlSize(.small).tint(.white)
                        } else {
                            Image(systemName: "arrow.up")
                                .font(.system(size: 16, weight: .semibold))
                                .foregroundStyle(.white)
                        }
                    }
                    .frame(width: 32, height: 32)
                    .frame(width: 48, height: 48)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .disabled(sending)
                .accessibilityLabel(MeetStrings.chatSend)
                .accessibilityIdentifier("chat-send")
                .transition(.scale(scale: 0.6).combined(with: .opacity))
            }
        }
        .frame(width: 48, height: 48)
        .animation(.snappy(duration: 0.2), value: send)
    }
}

/// What a view is in `MeetComposerLayout`.
private enum MeetComposerPart: LayoutValueKey {
    static let defaultValue = Role.field

    enum Role { case shadow, surface, notices, plus, tools, field, action }
}

/// Places the composer's parts for a step between closed (0) and open (1),
/// each on the straight line between its closed and open frame, as WeldChat's.
private struct MeetComposerLayout: Layout {
    var progress: CGFloat
    let hasNotices: Bool

    var animatableData: CGFloat {
        get { progress }
        set { progress = newValue }
    }

    private struct Frames {
        var surface: CGRect
        var notices: CGRect
        var plus: CGRect
        var tools: CGRect
        var field: CGRect
        var action: CGRect
    }

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let width = proposal.width ?? 402
        return CGSize(width: width, height: frames(width: width, subviews: subviews).surface.height)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        let frames = frames(width: bounds.width, subviews: subviews)
        for subview in subviews {
            let frame: CGRect
            switch subview[MeetComposerPart.self] {
            case .shadow, .surface: frame = frames.surface
            case .notices: frame = frames.notices
            case .plus: frame = frames.plus
            case .tools: frame = frames.tools
            case .field: frame = frames.field
            case .action: frame = frames.action
            }
            subview.place(
                at: CGPoint(x: bounds.minX + frame.minX, y: bounds.minY + frame.minY),
                proposal: ProposedViewSize(width: frame.width, height: frame.height)
            )
        }
    }

    private func frames(width: CGFloat, subviews: Subviews) -> Frames {
        let field = subviews.first { $0[MeetComposerPart.self] == .field }
        let notices = subviews.first { $0[MeetComposerPart.self] == .notices }
        let slot: CGFloat = 48

        // Closed: a 48pt pill 38pt in from each side, the field after the plus.
        let closedWidth = max(0, width - 76)
        let closedFieldX: CGFloat = 49.5
        let closedFieldWidth = max(0, closedWidth - closedFieldX - slot - 6)
        let closedFieldHeight = field?.sizeThatFits(ProposedViewSize(width: closedFieldWidth, height: nil)).height ?? 20.33
        let closedSurface = CGRect(x: 38, y: 0, width: closedWidth, height: slot)
        let closedField = CGRect(x: 38 + closedFieldX, y: (slot - closedFieldHeight) / 2, width: closedFieldWidth, height: closedFieldHeight)

        // Open: a card 12pt in from each side; the files, the field, and the buttons' row.
        let openWidth = max(0, width - 24)
        let noticesHeight = notices?.sizeThatFits(ProposedViewSize(width: openWidth, height: nil)).height ?? 0
        let openFieldTop: CGFloat = hasNotices ? 12 + noticesHeight + 8 : 17.33
        let openFieldWidth = max(0, openWidth - 34)
        let openFieldHeight = field?.sizeThatFits(ProposedViewSize(width: openFieldWidth, height: nil)).height ?? 20.33
        let openHeight = openFieldTop + openFieldHeight + 6.33 + slot
        let openSurface = CGRect(x: 12, y: 0, width: openWidth, height: openHeight)
        let openField = CGRect(x: 12 + 17, y: openFieldTop, width: openFieldWidth, height: openFieldHeight)

        let t = min(max(progress, 0), 1)
        func mix(_ a: CGFloat, _ b: CGFloat) -> CGFloat { a + (b - a) * t }
        func mix(_ a: CGRect, _ b: CGRect) -> CGRect {
            CGRect(x: mix(a.minX, b.minX), y: mix(a.minY, b.minY), width: mix(a.width, b.width), height: mix(a.height, b.height))
        }
        /// A 48pt slot centred `inset` in from the surface's leading or trailing edge, mid-pill closed, mid-row open.
        func button(fromLeading inset: CGFloat) -> CGRect {
            let x = mix(closedSurface.minX + inset, openSurface.minX + inset)
            let y = mix(slot / 2, openHeight - slot / 2)
            return CGRect(x: x - slot / 2, y: y - slot / 2, width: slot, height: slot)
        }
        func button(fromTrailing inset: CGFloat) -> CGRect {
            let x = mix(closedSurface.maxX - inset, openSurface.maxX - inset)
            let y = mix(slot / 2, openHeight - slot / 2)
            return CGRect(x: x - slot / 2, y: y - slot / 2, width: slot, height: slot)
        }

        let surface = mix(closedSurface, openSurface)
        let plus = button(fromLeading: 24)
        return Frames(
            surface: surface,
            notices: CGRect(x: surface.minX, y: 12, width: surface.width, height: noticesHeight),
            plus: plus,
            // From 4pt in, so a 40pt tool sits where the plus does, to the send slot.
            tools: CGRect(x: surface.minX + 4, y: plus.minY, width: max(0, surface.width - 4 - slot), height: slot),
            field: mix(closedField, openField),
            action: button(fromTrailing: 24)
        )
    }
}

/// WeldChat's plus: two 16pt strokes crossing in an 18pt square.
private struct MeetPlusGlyph: Shape {
    func path(in rect: CGRect) -> Path {
        var path = Path()
        path.move(to: CGPoint(x: rect.midX, y: rect.minY + 1))
        path.addLine(to: CGPoint(x: rect.midX, y: rect.maxY - 1))
        path.move(to: CGPoint(x: rect.minX + 1, y: rect.midY))
        path.addLine(to: CGPoint(x: rect.maxX - 1, y: rect.midY))
        return path
    }
}

/// The composer's surface: Liquid Glass, or a card before iOS 26.
private struct MeetComposerSurface: View {
    var body: some View {
        let shape = RoundedRectangle(cornerRadius: 24, style: .circular)
        if #available(iOS 26.0, *) {
            Color.clear.glassEffect(.regular, in: shape)
        } else {
            shape.fill(Tokens.Palette.background)
                .overlay(shape.stroke(Tokens.Palette.border, lineWidth: 1))
        }
    }
}

/// The soft shadow under the composer, drawn only outside its shape.
private struct MeetComposerShadow: View {
    var body: some View {
        let shape = RoundedRectangle(cornerRadius: 24, style: .circular)
        shape.inset(by: 1)
            .fill(.black)
            .shadow(color: .black.opacity(0.062), radius: 15, y: 5)
            .mask {
                Rectangle()
                    .padding(-80)
                    .overlay { shape.blendMode(.destinationOut) }
                    .compositingGroup()
            }
            .allowsHitTesting(false)
            .accessibilityHidden(true)
    }
}
