import SwiftUI
import UIKit
import WeldCore
import WeldUI

// MARK: - Colours

/// The colours the web platform's WeldChat module uses for its own states,
/// as the Tailwind shades in its code (light, dark). Everything else comes
/// from `Tokens.Palette`.
enum ChatColors {
    /// A colour with a light and a dark variant (`0xRRGGBB` and an opacity each), following the in-app appearance.
    static func dynamic(_ light: UInt32, _ dark: UInt32, lightOpacity: CGFloat = 1, darkOpacity: CGFloat = 1) -> Color {
        Color(uiColor: UIColor { traits in
            let isDark = traits.userInterfaceStyle == .dark
            return ChatColors.uiColor(isDark ? dark : light, alpha: isDark ? darkOpacity : lightOpacity)
        })
    }

    static func uiColor(_ rgb: UInt32, alpha: CGFloat = 1) -> UIColor {
        UIColor(
            red: CGFloat((rgb >> 16) & 0xFF) / 255,
            green: CGFloat((rgb >> 8) & 0xFF) / 255,
            blue: CGFloat(rgb & 0xFF) / 255,
            alpha: alpha
        )
    }

    /// A mention in a message: `bg-blue-50 text-blue-600` (`blue-950`, `blue-400` dark).
    static let mentionText = dynamic(0x2563EB, 0x60A5FA)
    static let mentionFill = dynamic(0xEFF6FF, 0x172554)
    /// Others' bubbles: one flat grey.
    static let bubble = dynamic(0xF0F0F0, 0x2A2C30)
    /// Your bubbles: one flat light blue (`blue-100`), so they read apart from others'.
    static let ownBubble = dynamic(0xDBEAFE, 0x1E3A5F)
    /// The message being replied to: its bubble a shade darker (`#E0E0E0`,
    /// yours `blue-200`).
    static let bubbleSelected = dynamic(0xE0E0E0, 0x383B40)
    static let ownBubbleSelected = dynamic(0xBFDBFE, 0x27507F)
    /// A reaction pill's border.
    static let bubbleBorder = dynamic(0xEBEBEB, 0x34373D)
    /// A message flashed after a jump to it (`rgba(59,130,246,.12)`).
    static let flash = Color(hex: 0x3B82F6).opacity(0.12)
    /// Your own reaction: `bg-blue-600/10 border-blue-600/40 text-blue-600`.
    static let reactionMine = Color(hex: 0x2563EB)
    /// The time in your bubble: its blue, faded, as WhatsApp's in its green.
    static let ownTime = dynamic(0x1E3A5F, 0xBFDBFE, lightOpacity: 0.55, darkOpacity: 0.6)
    /// The unread count (`CountBadge`): `bg-red-500`.
    static let count = Color(hex: 0xEF4444)
    /// A call that ran (`text-green-600`) and one that was missed (`text-red-600`).
    static let callGreen = dynamic(0x16A34A, 0x4ADE80)
    static let callRed = dynamic(0xDC2626, 0xF87171)
    /// The platform's Join on a running call (`bg-green-600`).
    static let joinGreen = Color(hex: 0x16A34A)
    /// An unread activity row: `bg-blue-50/40` (`blue-950/20` dark) and a `blue-500` bar.
}

/// A colour from `0xRRGGBB`.
extension Color {
    init(hex: UInt32) {
        self.init(
            red: Double((hex >> 16) & 0xFF) / 255,
            green: Double((hex >> 8) & 0xFF) / 255,
            blue: Double(hex & 0xFF) / 255
        )
    }
}

// MARK: - Avatars and badges

/// The platform's avatar shape: a rounded square, its corners a third of its width (`rounded-[32%]`),
/// plus `extra` points where a screen wants it rounder.
struct AvatarShape: Shape {
    var extra: CGFloat = 0

    func path(in rect: CGRect) -> Path {
        Path(roundedRect: rect, cornerRadius: min(rect.width, rect.height) * 0.32 + extra, style: .continuous)
    }
}

/// A person's picture or, without one (or while it loads), the first
/// letter of their name in white on the colour the platform gives that
/// name, in the platform's rounded square.
struct ChatAvatar: View {
    let name: String?
    let url: String?
    var size: CGFloat = 36
    /// Points added to the corner radius.
    var extraRounding: CGFloat = 0

    var body: some View {
        Group {
            if let address = url, !address.isEmpty, let link = URL(string: address) {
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
        .clipShape(AvatarShape(extra: extraRounding))
        .accessibilityHidden(true)
    }

    private var fallback: some View {
        Text(Self.initial(of: name))
            .font(.inter(size: size * 0.42, weight: .medium))
            .foregroundStyle(.white)
            .frame(width: size, height: size)
            .background(PlatformColors.avatar(name ?? ""))
    }

    /// The platform's fallback: the name's first letter (`(name || '?')[0].toUpperCase()`).
    static func initial(of name: String?) -> String {
        guard let first = name?.trimmingCharacters(in: .whitespaces).first else { return "?" }
        return String(first).uppercased()
    }
}

/// A group conversation: one avatar, as WhatsApp draws a group without a
/// photo: the people icon on the muted rounded square (as the Calls list's).
struct GroupAvatar: View {
    var size: CGFloat = 40
    /// Points added to the corner radius.
    var extraRounding: CGFloat = 0

    var body: some View {
        Image("lucide-users")
            .renderingMode(.template)
            .resizable()
            .frame(width: size * 0.45, height: size * 0.45)
            .foregroundStyle(Tokens.Palette.mutedForeground)
            .frame(width: size, height: size)
            .background(Tokens.Palette.muted, in: AvatarShape(extra: extraRounding))
            .accessibilityHidden(true)
    }
}

/// A DM's avatar: the person, or the group's.
struct DmAvatar: View {
    let dm: DmConversation
    var size: CGFloat = 40
    /// Points added to the corner radius.
    var extraRounding: CGFloat = 0

    var body: some View {
        if dm.isGroup {
            GroupAvatar(size: size, extraRounding: extraRounding)
        } else {
            ChatAvatar(name: dm.name, url: dm.picture, size: size, extraRounding: extraRounding)
        }
    }
}

/// The platform's `CountBadge`: a red circle for one digit, a pill for more, "99+" above 99.
struct CountBadge: View {
    let count: Int

    var body: some View {
        if count > 0 {
            let text = count > 99 ? "99+" : "\(count)"
            Text(text)
                .font(.inter(size: 11, weight: .semibold))
                .monospacedDigit()
                .foregroundStyle(.white)
                .padding(.horizontal, 4)
                .frame(minWidth: text.count == 1 ? 18 : (text.count == 2 ? 24 : 30), minHeight: 18)
                .background(ChatColors.count, in: Capsule())
        }
    }
}

/// The platform's empty state icon: the symbol in a muted rounded square.
struct EmptyIcon: View {
    let symbol: String

    var body: some View {
        Image(systemName: symbol)
            .font(.system(size: 20))
            .foregroundStyle(Tokens.Palette.mutedForeground)
            .frame(width: 48, height: 48)
            .background(Tokens.Palette.muted, in: RoundedRectangle(cornerRadius: Tokens.Radius.xlarge))
    }
}

// MARK: - Message text

enum MessageTextStyle {
    /// Mentions as the platform's blue chips, links underlined in the
    /// primary colour, and the message's bold, italic, underline, strike
    /// and code, for a `Text`.
    static func attributed(_ text: String, names: [String: String]) -> AttributedString {
        var result = AttributedString()
        for piece in MessageMarkup.runs(text) {
            if piece.formats.contains(.code) {
                var part = AttributedString(piece.text)
                part.font = .system(size: MessageMetrics.textSize - 1.5, design: .monospaced)
                part.backgroundColor = codeFill
                decorate(&part, piece.formats)
                result += part
                continue
            }
            for run in MentionText.runs(piece.text, names: names) {
                var part: AttributedString
                switch run {
                case let .plain(value):
                    part = AttributedString(value)
                    emphasize(&part, piece.formats)
                case let .link(value, url):
                    part = AttributedString(value)
                    emphasize(&part, piece.formats)
                    part.link = url
                    part.underlineStyle = .single
                    part.foregroundColor = Tokens.Palette.primary
                case let .mention(value):
                    part = AttributedString(value)
                    part.font = .inter(.subheadline, weight: .medium)
                    part.foregroundColor = ChatColors.mentionText
                    part.backgroundColor = ChatColors.mentionFill
                }
                decorate(&part, piece.formats)
                result += part
            }
        }
        return result
    }

    /// A code span's fill: a shade of the bubble behind it.
    private static let codeFill = Color.primary.opacity(0.08)

    /// Bold in Inter SemiBold; italic slanted, as Inter ships no italic here.
    private static func emphasize(_ part: inout AttributedString, _ formats: Set<TextFormat>) {
        let bold = formats.contains(.bold), italic = formats.contains(.italic)
        guard bold || italic else { return }
        let size = MessageMetrics.textSize
        guard var font = UIFont(name: bold ? "Inter-SemiBold" : "Inter-Regular", size: size) else {
            part.font = .inter(size: size, weight: bold ? .semibold : .regular)
            return
        }
        if italic {
            font = UIFont(descriptor: font.fontDescriptor.withMatrix(CGAffineTransform(a: 1, b: 0, c: 0.2, d: 1, tx: 0, ty: 0)), size: size)
        }
        part.font = Font(font as CTFont)
    }

    private static func decorate(_ part: inout AttributedString, _ formats: Set<TextFormat>) {
        if formats.contains(.strikethrough) { part.strikethroughStyle = .single }
        if formats.contains(.underline) { part.underlineStyle = .single }
    }
}

/// A message body: text runs and, at their `<@file:…>` spots, its attachments.
struct MessageBody: View {
    let message: ChatMessage
    let names: [String: String]
    /// Selectable text takes the long press, so a row whose long press
    /// opens the message actions (they have Copy Text) keeps it off.
    var selectable = false
    /// The time, at the end of the body: after the last line when it fits
    /// there, else in the corner under it (`TimedLine`); under a file that
    /// ends the body.
    var trailer: String?
    var trailerColor = Tokens.Palette.mutedForeground
    let attachment: (ChatAttachment) -> AnyView

    var body: some View {
        let byID = Dictionary(message.attachments.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
        let blocks = MentionText.blocks(message.content, attachmentIDs: Set(byID.keys))
        VStack(alignment: .leading, spacing: Tokens.Spacing.xs) {
            ForEach(Array(blocks.enumerated()), id: \.offset) { index, block in
                switch block {
                case let .text(text):
                    let content = Text(MessageTextStyle.attributed(text, names: names))
                    if index == blocks.count - 1, trailer != nil {
                        TimedLine {
                            styled(content + room, selectable: selectable)
                            styled(content, selectable: false).hidden()
                            time
                        }
                    } else {
                        styled(content, selectable: selectable)
                    }
                case let .file(id):
                    if let file = byID[id] { attachment(file) }
                }
            }
            if case .file = blocks.last, trailer != nil {
                room.overlay(alignment: .bottomTrailing) { time.offset(y: TimedLine.cornerDrop) }
            }
        }
    }

    @ViewBuilder
    private func styled(_ text: Text, selectable: Bool) -> some View {
        let line = text
            .font(.inter(size: MessageMetrics.textSize))
            .lineSpacing(MessageMetrics.lineSpacing)
            .foregroundStyle(Tokens.Palette.foreground)
            .tint(Tokens.Palette.primary)
        if selectable {
            line.textSelection(.enabled)
        } else {
            line
        }
    }

    /// The time itself; a screen reader reads it from the room instead.
    private var time: some View {
        Text(verbatim: trailer ?? "")
            .font(.inter(size: MessageMetrics.timeSize))
            .foregroundStyle(trailerColor)
            .accessibilityHidden(true)
    }

    /// The time's room: a gap and the time, invisible, at the end of the last
    /// line, so the time drawn over it never covers the text; a screen
    /// reader reads the time from here.
    private var room: Text {
        guard let trailer else { return Text(verbatim: "") }
        return Text(verbatim: " \u{00A0}\u{00A0}" + trailer)
            .font(.inter(size: MessageMetrics.timeSize))
            .foregroundStyle(.clear)
    }
}

/// A message's last line and its time, as WhatsApp: the time always low in
/// the bubble's bottom right corner, below the line's baseline; beside the
/// last of two or more lines when it fits there, else under it, which grows
/// the bubble a few points, not by a line. A message of one line always has
/// it under. Its views: the text with the time's room at its end, the text
/// alone (hidden, to tell its lines and whether the room moved to a line of
/// its own), and the time.
struct TimedLine: Layout {
    /// What the text grows by with the time under the last line.
    static let cornerGrowth: CGFloat = 8
    /// How far the time reaches into the bubble's padding under the text:
    /// its bottom 7pt above the bubble's.
    static let cornerDrop: CGFloat = 7

    private struct Measure {
        let width: ProposedViewSize
        let time: ViewDimensions
        let inCorner: Bool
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
        return Measure(width: width, time: time, inCorner: inCorner, size: size)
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

// MARK: - Lists

/// The list's empty state, as the platform's: the icon in a muted rounded
/// square, a semibold title and a muted description.
struct ChatEmptyState: View {
    let title: String
    var description: String?
    var symbol = "bubble.left.and.bubble.right"

    var body: some View {
        VStack(spacing: Tokens.Spacing.s) {
            EmptyIcon(symbol: symbol)
                .padding(.bottom, Tokens.Spacing.xs)
            Text(title)
                .font(.inter(.callout, weight: .semibold))
                .multilineTextAlignment(.center)
            if let description {
                Text(description)
                    .font(.inter(.subheadline))
                    .foregroundStyle(Tokens.Palette.mutedForeground)
                    .multilineTextAlignment(.center)
            }
        }
        .padding(.horizontal, Tokens.Spacing.xl)
        .padding(.vertical, 48)
        .frame(maxWidth: .infinity)
    }
}

/// A chip of a filter row.
struct FilterChip: View {
    let title: String
    let selected: Bool
    var symbol: String?
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: 4) {
                if let symbol { Image(systemName: symbol).font(.inter(.caption)) }
                Text(title).font(.inter(.subheadline, weight: .medium))
            }
            .padding(.horizontal, Tokens.Spacing.m)
            .padding(.vertical, 6)
            .foregroundStyle(selected ? Tokens.Palette.primaryForeground : Tokens.Palette.foreground)
            .background(selected ? Tokens.Palette.primary : Tokens.Palette.background, in: RoundedRectangle(cornerRadius: Tokens.Radius.medium))
            .overlay(RoundedRectangle(cornerRadius: Tokens.Radius.medium).stroke(selected ? Color.clear : Tokens.Palette.border, lineWidth: 1))
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(selected ? .isSelected : [])
    }
}

/// A list's group header ("Mentions 4"): the label semibold on the list's
/// own background, the count in a grey pill, room above it to set the group
/// apart.
struct ListGroupHeader: View {
    let label: String
    var count: Int?

    var body: some View {
        HStack(spacing: Tokens.Spacing.s) {
            Text(label)
                .font(.inter(.subheadline, weight: .semibold))
                .foregroundStyle(Tokens.Palette.foreground)
                .lineLimit(1)
            if let count {
                Text("\(count)")
                    .font(.inter(size: 12, weight: .medium))
                    .monospacedDigit()
                    .foregroundStyle(Tokens.Palette.mutedForeground)
                    .padding(.horizontal, 6)
                    .frame(minWidth: 20, minHeight: 20)
                    .background(Tokens.Palette.muted, in: Capsule())
            }
            Spacer(minLength: 0)
        }
        .padding(.horizontal, Tokens.Spacing.l)
        .padding(.top, Tokens.Spacing.l)
        .padding(.bottom, Tokens.Spacing.xs)
        .background(Tokens.Palette.background)
        .accessibilityAddTraits(.isHeader)
    }
}

// MARK: - Conversation menu

/// What a conversation's long-press menu acts on.
enum ConversationTarget {
    case channel(ChatChannel)
    case dm(DmConversation)
    case record(RecordChat)

    var id: String {
        switch self {
        case let .channel(channel): channel.id
        case let .dm(dm): dm.id
        case let .record(chat): chat.id
        }
    }
}

/// The long-press menu of a channel, DM or record chat, as in Slack and
/// Discord: mark read, mute, notifications, pin, invite, copy link,
/// details, archive, open the record, follow. Changes show at once and are
/// put back, with a toast, when the request fails.
struct ConversationMenu: ViewModifier {
    let target: ConversationTarget
    let store: ChatStore
    let onChange: (String, ConversationPatch) -> Void

    @Environment(Toaster.self) private var toaster
    @Environment(ChatNavigator.self) private var navigator

    func body(content: Content) -> some View {
        content
            .contextMenu { menu }
            .simultaneousGesture(LongPressGesture(minimumDuration: 0.2).onEnded { _ in prefetch() })
    }

    @ViewBuilder private var menu: some View {
        switch target {
        case let .channel(channel):
            Button { markRead() } label: { Label(ChatStrings.conversationMenuMarkRead, systemImage: "envelope.open") }
                .disabled(!ChatLogic.isChannelUnread(channel))
            Button {
                navigator.sheet = .invitePeople(channelID: channel.id, name: channel.name)
            } label: { Label(ChatStrings.conversationMenuInvite, systemImage: "person.badge.plus") }
            copyLinkButton(isDM: false, peer: nil)
            muteButton(muted: channel.isMuted)
            notificationsMenu
            Button {
                navigator.open(.channelInfo(channelID: channel.id, name: channel.name))
            } label: { Label(ChatStrings.conversationMenuChannelDetails, systemImage: "info.circle") }
        case let .dm(dm):
            Button { markRead() } label: { Label(ChatStrings.conversationMenuMarkRead, systemImage: "envelope.open") }
                .disabled(!dm.hasUnread)
            Button {
                apply(ConversationPatch(isPinned: !dm.isPinned), revert: ConversationPatch(isPinned: dm.isPinned)) {
                    try await store.pinDm(dm.id, pinned: !dm.isPinned)
                }
            } label: {
                Label(dm.isPinned ? ChatStrings.conversationMenuUnpin : ChatStrings.conversationMenuPin, systemImage: dm.isPinned ? "pin.slash" : "pin")
            }
            muteButton(muted: dm.isMuted)
            notificationsMenu
            if let peer = dm.peerUserID {
                Button {
                    navigator.open(.member(userID: peer))
                } label: { Label(ChatStrings.conversationMenuViewProfile, systemImage: "person.crop.circle") }
            }
            copyLinkButton(isDM: true, peer: dm.peerUserID)
            Button {
                apply(ConversationPatch(archived: true), revert: ConversationPatch(archived: false)) {
                    try await store.setArchived(dm.id, archived: true)
                }
            } label: { Label(ChatStrings.conversationMenuArchive, systemImage: "archivebox") }
        case let .record(chat):
            Button { markRead() } label: { Label(ChatStrings.conversationMenuMarkRead, systemImage: "envelope.open") }
                .disabled(!(chat.isFollowing && RecordChatRules.needsAttention(chat)))
            if let app = RecordChatRules.app(for: chat.entityType) {
                Button {
                    Task { await RecordOpener.open(type: chat.entityType, entityID: chat.entityID, store: store, toaster: toaster) }
                } label: { Label(ChatStrings.recordChatsOpenIn(app: app), systemImage: "arrow.up.forward.app") }
            }
            copyLinkButton(isDM: false, peer: nil)
            if chat.isFollowing {
                muteButton(muted: chat.isMuted)
                notificationsMenu
            }
            Button {
                let next = !chat.isFollowing
                store.forgetMembership(chat.id)
                apply(ConversationPatch(isFollowing: next), revert: ConversationPatch(isFollowing: !next)) {
                    try await store.setFollowing(entityType: chat.entityType, entityID: chat.entityID, following: next)
                }
            } label: {
                Label(chat.isFollowing ? ChatStrings.recordChatsUnfollow : ChatStrings.recordChatsFollow, systemImage: chat.isFollowing ? "minus.circle" : "plus.circle")
            }
        }
    }

    private func muteButton(muted: Bool) -> some View {
        Button {
            let id = target.id
            apply(ConversationPatch(isMuted: !muted), revert: ConversationPatch(isMuted: muted)) {
                try await store.updateMembership(channelID: id, isMuted: !muted)
            }
        } label: {
            Label(muted ? ChatStrings.conversationMenuUnmute : ChatStrings.conversationMenuMute, systemImage: muted ? "bell" : "bell.slash")
        }
    }

    private var notificationsMenu: some View {
        let level = store.cachedMembership(target.id)?.notificationPreference
        return Menu {
            levelButton(.all, title: ChatStrings.conversationMenuNotifyAll, current: level)
            levelButton(.mentions, title: ChatStrings.conversationMenuNotifyMentions, current: level)
            levelButton(.none, title: ChatStrings.conversationMenuNotifyNone, current: level)
        } label: {
            Label(ChatStrings.conversationMenuNotifications, systemImage: "bell.badge")
        }
    }

    private func levelButton(_ level: NotificationLevel, title: String, current: NotificationLevel?) -> some View {
        Button {
            let id = target.id
            Task {
                do {
                    try await store.updateMembership(channelID: id, level: level)
                } catch {
                    toaster.show(ChatStrings.conversationMenuFailed)
                }
            }
        } label: {
            if current == level {
                Label(title, systemImage: "checkmark")
            } else {
                Text(title)
            }
        }
    }

    private func copyLinkButton(isDM: Bool, peer: String?) -> some View {
        Button {
            UIPasteboard.general.string = ChatLogic.conversationWebURL(origin: store.env.serverURL, channelID: target.id, isDM: isDM, peerUserID: peer)
            toaster.show(ChatStrings.conversationMenuLinkCopied)
        } label: {
            Label(ChatStrings.conversationMenuCopyLink, systemImage: "link")
        }
    }

    private func markRead() {
        let id = target.id
        apply(ConversationPatch(hasUnread: false), revert: ConversationPatch(hasUnread: true)) {
            try await store.markRead(id)
        }
    }

    /// The notification level, loaded as the long-press starts so the menu can tick it.
    private func prefetch() {
        if case let .record(chat) = target, !chat.isFollowing { return }
        let id = target.id
        Task { _ = try? await store.membership(id) }
    }

    private func apply(_ patch: ConversationPatch, revert: ConversationPatch, request: @escaping () async throws -> Void) {
        let id = target.id
        onChange(id, patch)
        Task {
            do {
                try await request()
            } catch {
                onChange(id, revert)
                toaster.show(ChatStrings.conversationMenuFailed)
            }
        }
    }
}

extension View {
    func conversationMenu(_ target: ConversationTarget, store: ChatStore, onChange: @escaping (String, ConversationPatch) -> Void) -> some View {
        modifier(ConversationMenu(target: target, store: store, onChange: onChange))
    }
}

/// Opens a record chat's record in its own app (WeldCRM, WeldFlow); says so when it can't.
@MainActor
enum RecordOpener {
    static func open(type: String, entityID: String, store: ChatStore, toaster: Toaster) async {
        guard let app = RecordChatRules.app(for: type) else { return }
        var projectID: String?
        if type == "task" { projectID = await store.recordProjectID(entityType: type, entityID: entityID) }
        guard let link = RecordChatRules.appLink(type: type, entityID: entityID, projectID: projectID) else {
            toaster.show(ChatStrings.recordChatsOpenFailed(app: app))
            return
        }
        let opened = await UIApplication.shared.open(link.url)
        if !opened { toaster.show(ChatStrings.recordChatsAppMissingTitle(app: app)) }
    }
}

// MARK: - The tabs' header

extension View {
    /// The header every tab's first screen has: the create menu on the left
    /// (a private message, a group, a channel); search and the signed-in
    /// person's avatar on the right, each in the toolbar's own glass, as in
    /// WeldMail. The avatar is the menu for profile and settings and the
    /// workspaces.
    func chatHeader(env: AppEnvironment, person: Person, workspace: WorkspaceRef, workspaces: [WorkspaceRef]) -> some View {
        modifier(ChatHeader<EmptyView>(env: env, person: person, workspace: workspace, workspaces: workspaces, filter: nil))
    }

    /// The header with the list's filter (`ListFilterMenu`) in its own glass
    /// circle before search.
    func chatHeader<Filter: View>(
        env: AppEnvironment,
        person: Person,
        workspace: WorkspaceRef,
        workspaces: [WorkspaceRef],
        @ViewBuilder filter: () -> Filter
    ) -> some View {
        modifier(ChatHeader(env: env, person: person, workspace: workspace, workspaces: workspaces, filter: filter()))
    }
}

/// A list's filter in the tabs' header: the filter icon, a menu of the
/// choices with a check at the chosen one; the icon blue while a choice
/// other than the first (everything) is on.
struct ListFilterMenu<Option: Hashable>: View {
    let options: [Option]
    @Binding var selection: Option
    let label: (Option) -> String
    var identifier = "list-filter"

    private var isActive: Bool { selection != options.first }

    var body: some View {
        Menu {
            Picker(selection: $selection) {
                ForEach(options, id: \.self) { option in
                    Text(label(option)).tag(option)
                }
            } label: {
                EmptyView()
            }
            .pickerStyle(.inline)
        } label: {
            Image("lucide-list-filter")
                .renderingMode(.template)
                .foregroundStyle(isActive ? ListFilterMenu.activeTint : Tokens.Palette.foreground)
        }
        .accessibilityLabel(ChatStrings.commonFilter)
        .accessibilityValue(label(selection))
        .accessibilityIdentifier(identifier)
    }

    /// The chat list's blue (its unread dot).
    static var activeTint: Color { ChatColors.dynamic(0x2563EB, 0x3B82F6) }
}

private struct ChatHeader<Filter: View>: ViewModifier {
    let env: AppEnvironment
    let person: Person
    let workspace: WorkspaceRef
    let workspaces: [WorkspaceRef]
    let filter: Filter?

    @Environment(ChatNavigator.self) private var navigator
    @Environment(\.displayScale) private var displayScale
    @Environment(\.colorScheme) private var colorScheme

    func body(content: Content) -> some View {
        content.toolbar {
            ToolbarItem(placement: .topBarLeading) { createMenu }
            if let filter {
                ToolbarItem(placement: .topBarTrailing) { filter }
                trailingGap
            }
            ToolbarItem(placement: .topBarTrailing) {
                Button {
                    navigator.open(.search)
                } label: {
                    Image("lucide-search")
                }
                .accessibilityLabel(CoreStrings.commonSearch)
                .accessibilityIdentifier("home-search")
            }
            trailingGap
            ToolbarItem(placement: .topBarTrailing) { avatarMenu }
        }
    }

    /// The avatar drawn as an image: the toolbar sets an image in a round glass
    /// button, as search's, where it gives a view a wider capsule.
    private var avatarImage: Image {
        let renderer = ImageRenderer(content:
            AvatarView(name: person.name ?? person.email, size: 32)
                .clipShape(RoundedRectangle(cornerRadius: 13, style: .continuous))
                .environment(\.colorScheme, colorScheme)
        )
        renderer.scale = displayScale
        guard let image = renderer.uiImage else { return Image(systemName: "person.crop.circle") }
        return Image(uiImage: image).renderingMode(.original)
    }

    /// Keeps search and the avatar in two glass circles on iOS 26 and later,
    /// rather than one capsule.
    @ToolbarContentBuilder private var trailingGap: some ToolbarContent {
        if #available(iOS 26.0, *) {
            ToolbarSpacer(.fixed, placement: .topBarTrailing)
        }
    }

    /// New: a private message, a group or a channel.
    private var createMenu: some View {
        Menu {
            Button {
                navigator.sheet = .newMessage
            } label: {
                Label(ChatStrings.homeComposeMessage, systemImage: "square.and.pencil")
            }
            .accessibilityIdentifier("compose-message")
            Button {
                navigator.sheet = .newDm(group: true)
            } label: {
                Label(ChatStrings.dmsComposeGroup, systemImage: "person.2")
                Text(ChatStrings.dmsComposeGroupHint)
            }
            .accessibilityIdentifier("compose-group")
            Button {
                navigator.sheet = .newChannel(sectionID: nil)
            } label: {
                Label(ChatStrings.homeComposeChannel, systemImage: "number")
                Text(ChatStrings.homeComposeChannelHint)
            }
            .accessibilityIdentifier("compose-channel")
        } label: {
            Image("lucide-plus")
        }
        .accessibilityLabel(ChatStrings.homeNewItem)
        .accessibilityIdentifier("home-compose")
    }

    /// The avatar: profile and settings, then the workspaces, the current one
    /// ticked (shown even when it is the only one).
    private var avatarMenu: some View {
        Menu {
            Section(person.email ?? person.name ?? "") {
                Button {
                    navigator.open(.settings)
                } label: {
                    Label(ChatStrings.homeProfileAndSettings, systemImage: "gearshape")
                }
                .accessibilityIdentifier("home-settings")
            }
            Section(ChatStrings.homeSwitchWorkspace) {
                ForEach(workspaces.isEmpty ? [workspace] : workspaces) { option in
                    Button {
                        if option.id != workspace.id { env.chooseWorkspace(option.id) }
                    } label: {
                        let name = option.name.isEmpty ? ChatStrings.homeWorkspaceFallback : option.name
                        if option.id == workspace.id {
                            Label(name, systemImage: "checkmark")
                        } else {
                            Text(name)
                        }
                    }
                    .accessibilityIdentifier("home-workspace-\(option.id)")
                }
            }
        } label: {
            avatarImage
        }
        .accessibilityLabel(ChatStrings.homeProfileAndSettings)
        .accessibilityIdentifier("home-avatar")
    }
}
