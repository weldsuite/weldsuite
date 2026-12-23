import os
import SwiftUI
import UIKit
import WeldCore
import WeldUI

/// What a message row can do, handed down from the channel screen.
struct MessageRowActions {
    var openActions: (ChatMessage) -> Void = { _ in }
    var reply: (ChatMessage) -> Void = { _ in }
    var toggleReaction: (ChatMessage, String) -> Void = { _, _ in }
    var openImage: (String) -> Void = { _ in }
    var openProfile: (String) -> Void = { _ in }
    var openThread: (ChatMessage) -> Void = { _ in }
    var jumpTo: (String) -> Void = { _ in }
}

/// The sizes of a message row, as Grok's iPhone app draws a conversation.
enum MessageMetrics {
    /// The avatar beside others' bubbles (and a call notice's).
    static let avatar: CGFloat = 28
    /// Its corners 3pt rounder than the platform's.
    static let avatarRounding: CGFloat = 3
    static let avatarGap: CGFloat = 5
    /// From the screen's sides, as close as WhatsApp's bubbles.
    static let rowPadding: CGFloat = Tokens.Spacing.s
    /// The text: 16pt, its lines 24pt apart.
    static let textSize: CGFloat = 16
    static let lineSpacing: CGFloat = 5
    /// The time at the bottom right of a bubble, as WhatsApp's.
    static let timeSize: CGFloat = 11
    /// Your message's bubble: 24pt corners, the text 16pt in from its sides
    /// and 14pt from its top and bottom, so one line makes a 48pt capsule.
    static let bubbleRadius: CGFloat = 24
    /// A bubble's nearly square corner, the bottom one on its own side: the
    /// bottom trailing one of yours, the bottom leading one of everyone
    /// else's (and their top leading one too after the first of a run).
    static let sharpCornerRadius: CGFloat = 6
    static let bubblePadding = EdgeInsets(top: 14, leading: 16, bottom: 14, trailing: 16)
    /// The author's line inside a bubble: nearer its top, and kept apart from the text.
    static let headerTop: CGFloat = 11
    static let headerGap: CGFloat = 5
    /// Kept free beside your bubble, so it shows which side it is on: little,
    /// so that a line with its time after it mostly fits on one line.
    static let bubbleInset: CGFloat = 24
    /// Beside others' bubbles, as beside yours.
    static let theirInset: CGFloat = 24
    /// From the message before, as WhatsApp: close within one author's run,
    /// a little more where the author changes.
    static let runGap: CGFloat = 3
    static let authorGap: CGFloat = 10
}

extension VerticalAlignment {
    private enum BubbleBottom: AlignmentID {
        static func defaultValue(in context: ViewDimensions) -> CGFloat { context[.bottom] }
    }

    /// The bottom of a message's bubble, which the author's avatar sits level
    /// with (a message of only files: the bottom of its files).
    static let bubbleBottom = VerticalAlignment(BubbleBottom.self)
}

/// One message in a bubble with 24pt corners, one flat colour: yours light
/// blue on the right, its bottom right corner sharp; everyone else's grey,
/// its bottom left corner sharp, on the left after their avatar (beside the
/// last bubble of a run), with their name on the first line inside the first
/// bubble of a run. Every bubble has its time at the bottom right, as
/// WhatsApp: after the last line when it fits, else in the corner under it.
/// Under the bubble come the attachments, reactions (over its
/// bottom edge) and "N replies"; above a reply, what it answers. Hold for
/// its actions, drag right to reply.
struct MessageRow: View {
    let message: ChatMessage
    let compact: Bool
    let names: [String: String]
    let selfID: String
    /// Flashed after a jump to it: the row tinted blue.
    var highlighted = false
    /// The message being replied to: its bubble a shade darker.
    var selected = false
    var interactive = true
    /// Off in a one-on-one chat: others' bubbles then start at the edge with
    /// no avatar and no name line.
    var showsAuthor = true
    /// The last of its author's run: the avatar is beside this one.
    var endsRun = true
    var actions = MessageRowActions()

    @State private var dragX: CGFloat = 0

    private var mine: Bool { !message.isAgent && !selfID.isEmpty && message.authorID == selfID }

    var body: some View {
        Group {
            if mine { own } else { theirs }
        }
        .padding(.horizontal, MessageMetrics.rowPadding)
        .padding(.top, compact ? MessageMetrics.runGap : MessageMetrics.authorGap)
        .background(highlighted ? ChatColors.flash : Color.clear)
        .offset(x: dragX)
        .background(alignment: .leading) {
            if dragX > 10 {
                Image(systemName: "arrowshape.turn.up.left.fill")
                    .foregroundStyle(Tokens.Palette.mutedForeground)
                    .opacity(min(1, dragX / 60))
                    .padding(.leading, 12)
            }
        }
        .contentShape(Rectangle())
        .onLongPressGesture(minimumDuration: 0.45) {
            guard interactive, !message.pending else { return }
            UIImpactFeedbackGenerator(style: .medium).impactOccurred()
            actions.openActions(message)
        }
        .simultaneousGesture(
            DragGesture(minimumDistance: 20)
                .onChanged { value in
                    guard interactive, !message.pending, value.translation.width > 0,
                          abs(value.translation.width) > abs(value.translation.height) else { return }
                    let next = min(90, value.translation.width)
                    if dragX < 60, next >= 60 { UIImpactFeedbackGenerator(style: .light).impactOccurred() }
                    dragX = next
                }
                .onEnded { _ in
                    if dragX >= 60 {
                        UIImpactFeedbackGenerator(style: .medium).impactOccurred()
                        actions.reply(message)
                    }
                    withAnimation(.spring(response: 0.3)) { dragX = 0 }
                }
        )
        .accessibilityIdentifier("message-\(message.id)")
    }

    /// Yours: on the right, the text in its bubble; faded while it sends.
    private var own: some View {
        VStack(alignment: .trailing, spacing: Tokens.Spacing.xs) {
            if let reply = message.replyTo {
                ReplyQuoteLine(reply: reply, names: names) { actions.jumpTo(reply.messageID) }
            }
            MessageExtras(message: message, names: names, selfID: selfID, actions: actions, showEdited: true, selectable: !interactive, mine: true, selected: selected)
            if message.threadReplyCount > 0 {
                ThreadSummary(message: message) { actions.openThread(message) }
            }
        }
        .opacity(message.pending ? 0.6 : 1)
        .padding(.leading, MessageMetrics.bubbleInset)
        .frame(maxWidth: .infinity, alignment: .trailing)
    }

    /// Someone else's: on the left, their avatar level with the bottom of the
    /// last bubble of a run (the others keep its place free), their name
    /// inside the first; in a one-on-one chat neither.
    private var theirs: some View {
        let header = !compact && showsAuthor
        return HStack(alignment: .bubbleBottom, spacing: MessageMetrics.avatarGap) {
            if !showsAuthor {
                EmptyView()
            } else if !endsRun {
                Color.clear.frame(width: MessageMetrics.avatar, height: 1)
            } else {
                Button {
                    actions.openProfile(message.authorID)
                } label: {
                    MessageAvatar(message: message)
                }
                .buttonStyle(.plain)
                .disabled(message.isAgent || message.authorID.isEmpty || !interactive)
                .accessibilityLabel(message.authorName)
                .alignmentGuide(.bubbleBottom) { $0[.bottom] }
            }
            VStack(alignment: .leading, spacing: Tokens.Spacing.xs) {
                if let reply = message.replyTo {
                    ReplyQuoteLine(reply: reply, names: names) { actions.jumpTo(reply.messageID) }
                }
                MessageExtras(
                    message: message, names: names, selfID: selfID, actions: actions, showEdited: !header,
                    selectable: !interactive, header: header ? AnyView(self.header) : nil,
                    continuesRun: compact, selected: selected
                )
                if message.threadReplyCount > 0 {
                    ThreadSummary(message: message) { actions.openThread(message) }
                }
            }
        }
        .padding(.trailing, MessageMetrics.theirInset)
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    /// The bubble's first line: the author (a tap opens their profile), an
    /// agent's badge, "(edited)", and a spinner while it sends (the time is
    /// at the bottom of the bubble).
    private var header: some View {
        HStack(spacing: Tokens.Spacing.s) {
            Button {
                actions.openProfile(message.authorID)
            } label: {
                Text(message.authorName).font(.inter(size: 14, weight: .semibold)).lineLimit(1)
            }
            .buttonStyle(.plain)
            .disabled(message.isAgent || message.authorID.isEmpty || !interactive)
            if message.isAgent { AgentBadge() }
            if message.editedAt != nil {
                Text(ChatStrings.channelEdited).font(.inter(.caption)).foregroundStyle(Tokens.Palette.mutedForeground)
            }
            if message.pending { ProgressView().controlSize(.mini) }
        }
    }
}

/// "Agent", next to an agent's name: the platform's small secondary badge.
struct AgentBadge: View {
    var body: some View {
        Text(ChatStrings.channelAgentBadge)
            .font(.inter(size: 10))
            .foregroundStyle(Tokens.Palette.secondaryForeground)
            .padding(.horizontal, 4)
            .padding(.vertical, 1)
            .background(Tokens.Palette.secondary, in: RoundedRectangle(cornerRadius: Tokens.Radius.small))
    }
}

/// The bubble (blue when it is yours, grey otherwise) with the author's
/// line and the text, then an agent's visuals, attachments and reactions,
/// on the bubble's side; "(edited)" here when the row has no author's line.
private struct MessageExtras: View {
    let message: ChatMessage
    let names: [String: String]
    let selfID: String
    let actions: MessageRowActions
    let showEdited: Bool
    /// Selectable text only where holding the row doesn't open its actions.
    let selectable: Bool
    var mine = false
    /// The author's line, at the top of the bubble.
    var header: AnyView?
    /// After the first of someone else's run: its top leading corner sharp as well.
    var continuesRun = false
    /// Being replied to: a shade darker.
    var selected = false

    private var fill: Color {
        if mine { return selected ? ChatColors.ownBubbleSelected : ChatColors.ownBubble }
        return selected ? ChatColors.bubbleSelected : ChatColors.bubble
    }

    var body: some View {
        let inline = Set(MentionText.fileTokenIDs(message.content))
        let gallery = message.attachments.filter { !inline.contains($0.id) }
        let edge: HorizontalAlignment = mine ? .trailing : .leading
        VStack(alignment: edge, spacing: Tokens.Spacing.xs) {
            if !message.content.isEmpty {
                let radius = MessageMetrics.bubbleRadius
                let bubble = UnevenRoundedRectangle(
                    topLeadingRadius: !mine && continuesRun ? MessageMetrics.sharpCornerRadius : radius,
                    bottomLeadingRadius: mine ? radius : MessageMetrics.sharpCornerRadius,
                    bottomTrailingRadius: mine ? MessageMetrics.sharpCornerRadius : radius,
                    topTrailingRadius: radius,
                    style: .continuous
                )
                let time = ChatDates.time(message.date)
                VStack(alignment: .leading, spacing: MessageMetrics.headerGap) {
                    header
                    MessageBody(
                        message: message, names: names, selectable: selectable,
                        trailer: time.isEmpty ? nil : time,
                        trailerColor: mine ? ChatColors.ownTime : Tokens.Palette.mutedForeground
                    ) { attachment in
                        AnyView(AttachmentView(attachment: attachment, openImage: actions.openImage))
                    }
                }
                .padding(MessageMetrics.bubblePadding)
                .padding(.top, header == nil ? 0 : MessageMetrics.headerTop - MessageMetrics.bubblePadding.top)
                .background(fill, in: bubble)
                .animation(.easeOut(duration: 0.2), value: selected)
                .alignmentGuide(.bubbleBottom) { $0[.bottom] }
            } else if let header {
                // Only files: the author's line over them.
                header.padding(.leading, 4)
            }
            if showEdited, message.editedAt != nil {
                Text(ChatStrings.channelEdited).font(.inter(.caption)).foregroundStyle(Tokens.Palette.mutedForeground)
            }
            if message.isAgent {
                ForEach(Array(message.visuals.enumerated()), id: \.offset) { _, visual in
                    Text(AgentVisuals.line(visual)).font(.inter(.caption)).italic().foregroundStyle(Tokens.Palette.mutedForeground)
                }
            }
            if !gallery.isEmpty {
                VStack(alignment: edge, spacing: Tokens.Spacing.s) {
                    ForEach(gallery) { attachment in
                        AttachmentView(attachment: attachment, openImage: actions.openImage)
                    }
                }
                .padding(.top, 4)
            }
            let reactions = ChatLogic.reactionEntries(message.reactions)
            if !reactions.isEmpty {
                // As WhatsApp: over the bottom edge of the bubble (or the last
                // file), in from its corner; under a caption when one ends it.
                let overlaps = !(showEdited && message.editedAt != nil) && !(message.isAgent && !message.visuals.isEmpty)
                    && (!message.content.isEmpty || !gallery.isEmpty)
                ReactionsBar(reactions: reactions, selfID: selfID) { emoji in actions.toggleReaction(message, emoji) }
                    .padding(.horizontal, overlaps ? 12 - ReactionsBar.ring : -ReactionsBar.ring)
                    .padding(.top, overlaps ? -(ReactionsBar.height * ReactionsBar.overlap + Tokens.Spacing.xs) : 2 - ReactionsBar.ring)
            }
        }
    }
}

struct MessageAvatar: View {
    let message: ChatMessage
    var size: CGFloat = MessageMetrics.avatar

    var body: some View {
        if message.isAgent {
            AgentAvatar(icon: message.authorAvatar, size: size, extraRounding: MessageMetrics.avatarRounding)
        } else {
            ChatAvatar(name: message.authorName, url: message.authorAvatar, size: size, extraRounding: MessageMetrics.avatarRounding)
        }
    }
}

/// An agent: its emoji icon, or a bot, on the muted rounded square.
struct AgentAvatar: View {
    let icon: String?
    var size: CGFloat = MessageMetrics.avatar
    var extraRounding: CGFloat = 0

    var body: some View {
        Group {
            if let emoji = ChannelRules.agentEmoji(icon) {
                Text(emoji).font(.system(size: size * 0.45))
            } else {
                Image(systemName: "cpu").font(.system(size: size * 0.45)).foregroundStyle(Tokens.Palette.mutedForeground)
            }
        }
        .frame(width: size, height: size)
        .background(Tokens.Palette.muted, in: AvatarShape(extra: extraRounding))
    }
}

/// The curved line from a message down to its "N replies".
private struct ThreadConnector: Shape {
    func path(in rect: CGRect) -> Path {
        let radius: CGFloat = 7
        var path = Path()
        path.move(to: CGPoint(x: rect.minX, y: rect.minY))
        path.addLine(to: CGPoint(x: rect.minX, y: rect.maxY - radius))
        path.addQuadCurve(to: CGPoint(x: rect.minX + radius, y: rect.maxY), control: CGPoint(x: rect.minX, y: rect.maxY))
        path.addLine(to: CGPoint(x: rect.maxX, y: rect.maxY))
        return path
    }
}

/// What a reply answers, on the line above it: a turn arrow, the
/// author and the start of their message, small and muted. A tap jumps
/// to it.
struct ReplyQuoteLine: View {
    let reply: ReplyReference
    let names: [String: String]
    let onJump: () -> Void

    var body: some View {
        Button(action: onJump) {
            HStack(spacing: 6) {
                Image(systemName: "arrowshape.turn.up.left").font(.system(size: 11, weight: .medium))
                Text(reply.authorName)
                    .font(.inter(.caption, weight: .semibold))
                    .lineLimit(1)
                    .layoutPriority(1)
                Text(ChatLogic.replyQuoteText(reply, names: names))
                    .font(.inter(.caption))
                    .lineLimit(1)
            }
            .foregroundStyle(Tokens.Palette.mutedForeground)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }
}

/// "N replies · 21:45" under a message, hooked to it by a curved line, in
/// the primary colour: opens the thread.
private struct ThreadSummary: View {
    let message: ChatMessage
    let onOpen: () -> Void

    var body: some View {
        Button(action: onOpen) {
            HStack(spacing: 6) {
                ThreadConnector()
                    .stroke(Tokens.Palette.mutedForeground.opacity(0.4), lineWidth: 1.5)
                    .frame(width: 14, height: 12)
                    .offset(y: -4)
                Text(ChatStrings.channelReplyCount(message.threadReplyCount))
                    .font(.inter(size: 13, weight: .medium))
                    .foregroundStyle(Tokens.Palette.primary)
                if let date = WeldDate.parse(message.threadLastReplyAt) {
                    Text("· \(ChatDates.lastReply(date))").font(.inter(.caption)).foregroundStyle(Tokens.Palette.mutedForeground)
                }
            }
            .padding(.vertical, 2)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .padding(.top, 2)
        .accessibilityIdentifier("thread-link-\(message.id)")
    }
}

/// An attachment: a photo (tap for the viewer), a voice message, or a file that opens.
struct AttachmentView: View {
    let attachment: ChatAttachment
    let openImage: (String) -> Void

    var body: some View {
        if attachment.isImage {
            ImageAttachment(attachment: attachment, openImage: openImage)
        } else if attachment.isAudio, let url = URL(string: attachment.url) {
            AudioPlayerView(url: url)
        } else {
            FileAttachment(attachment: attachment)
        }
    }
}

/// A photo at its own shape, fitted in 260×200 like the platform's
/// (`max-w-[300px] max-h-[200px]`), in a bordered `rounded-lg` frame. While
/// it loads a muted frame holds its place; one that can't load shows as a
/// file that opens (and, in a debug build, says why in the log).
private struct ImageAttachment: View {
    let attachment: ChatAttachment
    let openImage: (String) -> Void

    @State private var image: UIImage?
    @State private var failed = false

    private static let log = Logger(subsystem: "com.weldsuite.weldchat", category: "attachments")

    var body: some View {
        Group {
            if failed {
                FileAttachment(attachment: attachment)
            } else if let image {
                let size = Self.fitted(image.size)
                Button {
                    openImage(attachment.url)
                } label: {
                    Image(uiImage: image)
                        .resizable()
                        .scaledToFill()
                        .frame(width: size.width, height: size.height)
                        .clipShape(RoundedRectangle(cornerRadius: Tokens.Radius.large))
                        .overlay(RoundedRectangle(cornerRadius: Tokens.Radius.large).stroke(Tokens.Palette.border, lineWidth: 1))
                }
                .buttonStyle(.plain)
            } else {
                RoundedRectangle(cornerRadius: Tokens.Radius.large)
                    .fill(Tokens.Palette.muted)
                    .frame(width: 200, height: 150)
            }
        }
        .accessibilityLabel(attachment.fileName)
        .accessibilityIdentifier("attachment-image-\(attachment.id)")
        .task(id: attachment.url) { await load() }
    }

    private func load() async {
        guard image == nil else { return }
        guard let url = URL(string: attachment.url) else {
            failed = true
            return
        }
        do {
            let (data, response) = try await URLSession.shared.data(from: url)
            let status = (response as? HTTPURLResponse)?.statusCode ?? 200
            guard (200..<300).contains(status), let loaded = UIImage(data: data) else {
                Self.report(host: url.host(), reason: "HTTP \(status)")
                failed = true
                return
            }
            image = loaded
        } catch is CancellationError {
            return
        } catch let error as URLError where error.code == .cancelled {
            return
        } catch {
            Self.report(host: url.host(), reason: error.localizedDescription)
            failed = true
        }
    }

    /// Debug builds only, and the host without the path: a storage key is as good as a link to the file.
    private static func report(host: String?, reason: String) {
        #if DEBUG
        log.debug("Image attachment on \(host ?? "?", privacy: .public) did not load: \(reason, privacy: .public)")
        #endif
    }

    /// The image's own shape, fitted in 260×200.
    private static func fitted(_ size: CGSize) -> CGSize {
        guard size.width > 0, size.height > 0 else { return CGSize(width: 200, height: 150) }
        let aspect = size.width / size.height
        let width = min(260, 200 * aspect)
        return CGSize(width: width, height: width / aspect)
    }
}

/// A file: its icon, name and size in a bordered frame; a tap opens it.
private struct FileAttachment: View {
    let attachment: ChatAttachment
    @Environment(\.openURL) private var openURL

    var body: some View {
        Button {
            if let url = URL(string: attachment.url) { openURL(url) }
        } label: {
            HStack(spacing: Tokens.Spacing.s) {
                Image(systemName: "doc.text").font(.system(size: 18)).foregroundStyle(Tokens.Palette.mutedForeground)
                VStack(alignment: .leading, spacing: 2) {
                    Text(attachment.fileName).font(.inter(.subheadline)).lineLimit(1)
                    if attachment.fileSize > 0 {
                        Text(ByteCountFormatter.string(fromByteCount: Int64(attachment.fileSize), countStyle: .file))
                            .font(.inter(.caption)).foregroundStyle(Tokens.Palette.mutedForeground)
                    }
                }
            }
            .padding(.horizontal, Tokens.Spacing.m)
            .padding(.vertical, Tokens.Spacing.s)
            .frame(maxWidth: 280, alignment: .leading)
            .background(Tokens.Palette.background, in: RoundedRectangle(cornerRadius: Tokens.Radius.large))
            .overlay(RoundedRectangle(cornerRadius: Tokens.Radius.large).stroke(Tokens.Palette.border, lineWidth: 1))
        }
        .buttonStyle(.plain)
    }
}

/// A message's reactions as WhatsApp's pills over the bottom edge of its
/// bubble: the emoji and the count on the page colour, with a thin border
/// and a white ring that keeps it apart from the bubble; yours in blue. A
/// tap adds yours or takes it back.
struct ReactionsBar: View {
    let reactions: [(emoji: String, users: [String])]
    let selfID: String
    let onToggle: (String) -> Void

    /// The white ring around a pill, between it and the bubble.
    static let ring: CGFloat = 2.5
    /// A pill with its ring.
    static let height: CGFloat = 24 + 2 * ring
    /// How much of a pill lies over the bubble's edge: little, so it stays
    /// under the time in the bubble's bottom corner (7pt up).
    static let overlap: CGFloat = 0.18

    var body: some View {
        FlowLayout(spacing: 0) { // the rings keep them apart
            ForEach(reactions, id: \.emoji) { reaction in
                let mine = reaction.users.contains(selfID)
                Button {
                    UIImpactFeedbackGenerator(style: .light).impactOccurred()
                    onToggle(reaction.emoji)
                } label: {
                    HStack(spacing: 4) {
                        Text(reaction.emoji).font(.system(size: 13))
                        Text("\(reaction.users.count)")
                            .font(.system(size: 12, design: .monospaced))
                            .foregroundStyle(mine ? ChatColors.reactionMine : Tokens.Palette.mutedForeground)
                    }
                    .padding(.horizontal, 8)
                    .frame(minHeight: Self.height - 2 * Self.ring)
                    // Opaque, as it sits over the bubble's edge.
                    .background(mine ? ChatColors.reactionMine.opacity(0.1) : Color.clear, in: Capsule())
                    .background(Tokens.Palette.background, in: Capsule())
                    .overlay(Capsule().strokeBorder(mine ? ChatColors.reactionMine.opacity(0.4) : ChatColors.bubbleBorder, lineWidth: 1))
                    .padding(Self.ring)
                    .background(Tokens.Palette.background, in: Capsule())
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(mine ? .isSelected : [])
            }
        }
    }
}

/// A row that wraps, for reactions.
struct FlowLayout: Layout {
    var spacing: CGFloat = 4

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let width = proposal.width ?? .infinity
        var x: CGFloat = 0
        var y: CGFloat = 0
        var line: CGFloat = 0
        var widest: CGFloat = 0
        for subview in subviews {
            let size = subview.sizeThatFits(.unspecified)
            if x > 0, x + size.width > width {
                y += line + spacing
                x = 0
                line = 0
            }
            x += size.width + spacing
            line = max(line, size.height)
            widest = max(widest, x - spacing)
        }
        return CGSize(width: min(widest, width), height: y + line)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        var x = bounds.minX
        var y = bounds.minY
        var line: CGFloat = 0
        for subview in subviews {
            let size = subview.sizeThatFits(.unspecified)
            if x > bounds.minX, x + size.width > bounds.maxX {
                y += line + spacing
                x = bounds.minX
                line = 0
            }
            subview.place(at: CGPoint(x: x, y: y), proposal: ProposedViewSize(size))
            x += size.width + spacing
            line = max(line, size.height)
        }
    }
}

/// A call in the conversation as WhatsApp draws one: a bubble on the
/// caller's side (yours blue on the right, theirs grey on the left, their
/// sharp corners as a message's) with the call's icon in a white circle
/// (green for one that ran, grey for no answer, red for a missed one), the
/// kind of call, and under it the time and how long it lasted; Join while it
/// runs and you're not in it. In a group the caller's avatar is beside it and
/// their name on top, as with their messages.
struct CallNoticeRow: View {
    let entry: CallLogEntry
    let selfID: String
    let ongoing: Bool
    let joinable: Bool
    let createdAt: String
    /// Off in a one-on-one chat, as beside its messages.
    var showsAvatar = true
    let onJoin: () -> Void

    private var mine: Bool { entry.callerID == selfID }
    private var missed: Bool { entry.outcome == .missed }

    var body: some View {
        HStack(alignment: .bottom, spacing: MessageMetrics.avatarGap) {
            if !mine, showsAvatar {
                ChatAvatar(name: entry.callerName, url: entry.callerAvatar, size: MessageMetrics.avatar, extraRounding: MessageMetrics.avatarRounding)
            }
            bubble
        }
        .padding(mine ? .leading : .trailing, mine ? MessageMetrics.bubbleInset : MessageMetrics.theirInset)
        .frame(maxWidth: .infinity, alignment: mine ? .trailing : .leading)
        .padding(.horizontal, MessageMetrics.rowPadding)
        .padding(.top, MessageMetrics.authorGap)
        .accessibilityIdentifier("call-notice")
    }

    private var bubble: some View {
        let shape = UnevenRoundedRectangle(
            topLeadingRadius: MessageMetrics.bubbleRadius,
            bottomLeadingRadius: mine ? MessageMetrics.bubbleRadius : MessageMetrics.sharpCornerRadius,
            bottomTrailingRadius: mine ? MessageMetrics.sharpCornerRadius : MessageMetrics.bubbleRadius,
            topTrailingRadius: MessageMetrics.bubbleRadius,
            style: .continuous
        )
        return VStack(alignment: .leading, spacing: MessageMetrics.headerGap) {
            if !mine, showsAvatar {
                Text(entry.callerName)
                    .font(.inter(size: 14, weight: .semibold))
                    .lineLimit(1)
                    .padding(.leading, CallNoticeStyle.namePadding)
            }
            HStack(spacing: CallNoticeStyle.iconGap) {
                Image(icon)
                    .renderingMode(.template)
                    .resizable()
                    .frame(width: CallNoticeStyle.icon, height: CallNoticeStyle.icon)
                    .foregroundStyle(tint)
                    .frame(width: CallNoticeStyle.circle, height: CallNoticeStyle.circle)
                    .background(Tokens.Palette.background, in: Circle())
                VStack(alignment: .leading, spacing: 1) {
                    Text(title).font(.inter(size: 15, weight: .medium))
                    Text(detail).font(.inter(size: 12.5)).foregroundStyle(Tokens.Palette.mutedForeground)
                }
            }
            if ongoing, joinable {
                Button(ChatStrings.channelJoinCallLink, action: onJoin)
                    .font(.inter(.subheadline, weight: .medium))
                    .foregroundStyle(Tokens.Palette.primary)
                    .buttonStyle(.plain)
                    .padding(.leading, CallNoticeStyle.namePadding)
                    .accessibilityIdentifier("call-notice-join")
            }
        }
        .padding(CallNoticeStyle.padding)
        .background(mine ? ChatColors.ownBubble : ChatColors.bubble, in: shape)
    }

    /// Filled, as WhatsApp's: the call missed by you the missed phone,
    /// otherwise the call's kind.
    private var icon: String {
        if missed, !mine { return "lucide-phone-missed-filled" }
        return entry.isVideo ? "lucide-video-filled" : "lucide-phone-filled"
    }

    private var tint: Color {
        if missed { return mine ? Tokens.Palette.mutedForeground : ChatColors.callRed }
        return ChatColors.callGreen
    }

    private var title: String {
        if missed, !mine { return ChatStrings.channelMissedCall }
        return entry.isVideo ? ChatStrings.callsVideoCall : ChatStrings.callsVoiceCall
    }

    /// "No answer" for your unanswered call, "Ongoing call" while it runs,
    /// then the time and how long it lasted.
    private var detail: String {
        var parts: [String] = []
        if missed, mine { parts.append(ChatStrings.callsNoAnswer) }
        if entry.outcome == nil, ongoing { parts.append(ChatStrings.channelCallOngoing) }
        parts.append(ChatDates.time(WeldDate.parse(createdAt)))
        if entry.outcome == .ended, let lasted = CallLog.lasted(entry.duration) { parts.append(lasted) }
        return parts.joined(separator: " · ")
    }
}

/// The call bubble's measures: as WhatsApp's, the icon in a 34pt circle.
private enum CallNoticeStyle {
    static let circle: CGFloat = 34
    static let icon: CGFloat = 17
    static let iconGap: CGFloat = 10
    static let namePadding: CGFloat = 4
    static let padding = EdgeInsets(top: 10, leading: 10, bottom: 10, trailing: 16)
}

/// The day between messages: a line, the day in small muted text, a line.
struct DateSeparator: View {
    let date: Date

    var body: some View {
        HStack(spacing: Tokens.Spacing.l) {
            Rectangle().fill(Tokens.Palette.border).frame(height: 1)
            Text(ChatDates.dayLabel(date)).font(.inter(.caption, weight: .medium)).foregroundStyle(Tokens.Palette.mutedForeground)
                .fixedSize()
            Rectangle().fill(Tokens.Palette.border).frame(height: 1)
        }
        .padding(.horizontal, MessageMetrics.rowPadding)
        .padding(.vertical, Tokens.Spacing.l)
    }
}
