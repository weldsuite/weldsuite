import SwiftUI
import WeldCall
import WeldCore
import WeldUI

/// At most this many of the others on the stage; the most recent speakers win a place.
private let maxTiles = 6

/// Google Meet's in-call screen on iOS, measured from its screens (2025):
/// always dark, a title row, the stage inset 16 pt, and a control bar of
/// pill buttons that turn into rounded squares while off (pink) or open
/// (white). Points are Meet's dp; the colours that say what's on are
/// WeldSuite's own: white as the house's black buttons on dark, and
/// WeldMeet's green for who speaks, counts and mentions.
private enum MeetRoomStyle {
    static let page = Color(rgb: 0x121212)
    /// The control bar, the reaction strip, the sheets.
    static let surface = Color(rgb: 0x1F1F21)
    /// The buttons, the tiles.
    static let control = Color(rgb: 0x2E3030)
    static let onSurface = Color(rgb: 0xE3E3E3)
    static let onSurfaceVariant = Color(rgb: 0xC4C7C5)
    static let outline = Color(rgb: 0x8E918F)
    static let end = Color(rgb: 0xF0171E)
    /// A control that's off: the microphone, the camera.
    static let offFill = Color(rgb: 0xF9DEDC)
    static let offIcon = Color(rgb: 0x601410)
    /// A control that's open, a primary button.
    static let onFill = Color(rgb: 0xFFFFFF)
    static let onIcon = Color(rgb: 0x0A0A0A)
    /// WeldMeet's green (its logo, the minimized meeting's band): someone
    /// speaking, a count, a mention.
    static let accent = Color(rgb: 0x0FC27B)
    static let onAccent = Color(rgb: 0x0A0A0A)
    /// The chat button's badge: WeldSuite's blue (the dark theme's primary).
    static let chatBadge = Color(rgb: 0x266DF0)
    static let onChatBadge = Color(rgb: 0xFFFFFF)
    /// Who reacted, under the emoji.
    static let chipFill = Color(rgb: 0xFFFFFF)
    static let chipText = Color(rgb: 0x0A0A0A)

    static let margin: CGFloat = 16
    static let headerHeight: CGFloat = 40
    static let barHeight: CGFloat = 80
    /// The control bar's corners: its buttons' plus its padding, so the two curves run alike.
    static let barRadius: CGFloat = 32
    static let buttonHeight: CGFloat = 48
    static let buttonGap: CGFloat = 8
    static let moreWidth: CGFloat = 44
    /// Every bar button's corners, on, off, open or leaving.
    static let buttonRadius: CGFloat = 16
    static let tileRadius: CGFloat = 12
    static let tileGap: CGFloat = 8
    static let icon: CGFloat = 24
}

private typealias Style = MeetRoomStyle

private extension Color {
    init(rgb: UInt32) {
        self.init(
            red: Double((rgb >> 16) & 0xFF) / 255,
            green: Double((rgb >> 8) & 0xFF) / 255,
            blue: Double(rgb & 0xFF) / 255
        )
    }
}

private enum RoomSheet: String, Identifiable {
    case people, chat, waiting, leave, more, alone
    var id: String { rawValue }
}

/// A meeting's room (the web's `$meetingId/room`, on LiveKit, ADR MEET-007):
/// joins, and shows the stage, the controls, the people, the chat and, for
/// the host, the waiting room, laid out as Google Meet's. Minimizing leaves
/// the screen but not the meeting, which goes on in `MeetingRoom`; the bar
/// over the tabs brings it back.
struct RoomView: View {
    let room: MeetingRoom
    let meetingID: String
    let userID: String
    /// Off the room screen: minimized, left, or the ended screen closed.
    let onClose: () -> Void

    @State private var seen = false

    private var mine: Bool { room.meetingID == meetingID }

    var body: some View {
        content
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background { RoomBackground() }
            // A call is dark, whatever the app's theme.
            .environment(\.colorScheme, .dark)
            .preferredColorScheme(.dark)
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("room")
            // Already in it (back from the bar, or started just now) it stays as it is.
            .task { room.enter(meetingID: meetingID, userID: userID) }
            // Left, ended for everyone, or the ended screen closed: back to where the person came from.
            .onChange(of: mine && room.phase != .idle, initial: true) { _, active in
                if active {
                    seen = true
                } else if seen {
                    onClose()
                }
            }
    }

    @ViewBuilder
    private var content: some View {
        if !mine || room.phase == .idle || room.phase == .joining {
            PhaseScreen(
                title: MeetStrings.roomConnecting,
                description: mine && !room.title.isEmpty ? room.title : nil,
                busy: true,
                onMinimize: mine ? onClose : nil,
                button: PhaseButton(title: MeetStrings.roomLeave, identifier: "room-cancel", prominent: false) { leave() }
            )
        } else if room.phase == .waitingForHost {
            PhaseScreen(
                title: MeetStrings.roomWaitingForHost,
                description: MeetStrings.roomWaitingForHostHint,
                busy: true,
                onMinimize: onClose,
                button: PhaseButton(title: MeetStrings.roomLeave, identifier: "room-cancel", prominent: false) { leave() }
            )
            .accessibilityIdentifier("room-waiting-for-host")
        } else if room.phase == .failed {
            PhaseScreen(
                title: failureTitle,
                description: nil,
                icon: room.problem == .locked ? "lock" : "exclamationmark.triangle",
                button: PhaseButton(title: CoreStrings.commonClose, identifier: "room-close", prominent: true) { room.dismiss() }
            )
            .accessibilityIdentifier("room-failed")
        } else if room.phase == .left {
            // Google Meet's "You left the meeting": back in, or away.
            PhaseScreen(
                title: MeetStrings.roomLeft,
                description: room.title.isEmpty ? nil : room.title,
                icon: "phone.down",
                button: PhaseButton(title: MeetStrings.roomRejoin, identifier: "room-rejoin", prominent: true) {
                    room.rejoin(userID: userID)
                },
                secondary: PhaseButton(title: CoreStrings.commonClose, identifier: "room-close", prominent: false) { room.dismiss() }
            )
            .accessibilityIdentifier("room-left")
        } else if room.phase == .ended {
            PhaseScreen(
                title: room.endedByYou ? MeetStrings.roomEndedByYou : MeetStrings.roomEnded,
                description: room.title.isEmpty ? nil : room.title,
                icon: "phone.down",
                button: PhaseButton(title: CoreStrings.commonClose, identifier: "room-close", prominent: true) { room.dismiss() }
            )
            .accessibilityIdentifier("room-ended")
        } else {
            InRoomView(room: room, userID: userID, onMinimize: onClose)
        }
    }

    private var failureTitle: String {
        switch room.problem {
        case .unjoinable: MeetStrings.roomUnjoinable
        case .locked: MeetStrings.roomLocked
        case .failed, nil: MeetStrings.roomFailed
        }
    }

    private func leave() {
        // Not another meeting the room is still in, before this one took over.
        if mine { room.leave() }
        // Before the room was ever this meeting's, nothing else closes the screen.
        if !seen { onClose() }
    }
}

/// Meet's near-black page, flat.
private struct RoomBackground: View {
    var body: some View {
        Style.page.ignoresSafeArea()
    }
}

// MARK: - Joining, waiting, ended, failed

private struct PhaseButton {
    let title: String
    let identifier: String
    let prominent: Bool
    let action: () -> Void
}

/// A full screen with one message: connecting, waiting for the host, left,
/// ended, failed. WeldChat's call screen: near black, a round button in the
/// corner, WeldMeet's camera in the middle (with a calm green pulse while
/// it's on its way in), the message under it and its button low down, with a
/// second one under it when there's a choice.
private struct PhaseScreen: View {
    let title: String
    let description: String?
    var busy = false
    var icon: String?
    var onMinimize: (() -> Void)?
    let button: PhaseButton
    var secondary: PhaseButton?

    var body: some View {
        VStack(spacing: 0) {
            HStack {
                if let onMinimize { MinimizeButton(action: onMinimize) }
                Spacer()
            }
            .frame(height: PhaseStyle.headerButton)
            .padding(.horizontal, PhaseStyle.margin)
            .padding(.top, 8)
            Spacer()
            Group {
                if busy {
                    JoiningMark()
                } else if let icon {
                    Image(systemName: icon)
                        .font(.system(size: 34, weight: .regular))
                        .foregroundStyle(.white)
                        .frame(width: PhaseStyle.iconTile, height: PhaseStyle.iconTile)
                        .background(PhaseStyle.panel, in: Circle())
                        .frame(width: PhaseStyle.mark, height: PhaseStyle.mark)
                        .accessibilityHidden(true)
                }
            }
            .padding(.bottom, 20)
            Text(title)
                .font(.inter(size: 22, weight: .semibold))
                .foregroundStyle(.white)
                .multilineTextAlignment(.center)
            if let description {
                Text(description)
                    .font(.inter(size: 15))
                    .foregroundStyle(PhaseStyle.status)
                    .multilineTextAlignment(.center)
                    .lineLimit(2)
                    .padding(.top, 6)
            }
            Spacer()
            Spacer()
            // Two buttons stack at the wider one's width.
            VStack(spacing: 10) {
                PhaseCapsule(button: button)
                if let secondary { PhaseCapsule(button: secondary) }
            }
            .fixedSize(horizontal: true, vertical: false)
            .padding(.bottom, 24)
        }
        .padding(.horizontal, 24)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .accessibilityElement(children: .contain)
    }
}

/// WeldChat's call colours and sizes, for the screens before and after the meeting.
private enum PhaseStyle {
    /// Under the title: the meeting's name, what happens next.
    static let status = Color(rgb: 0x7D7D7D)
    /// The button low down, the icon's disc.
    static let panel = Color(rgb: 0x212121)
    /// The round button in the corner.
    static let headerFill = Color(rgb: 0x141414)
    static let headerButton: CGFloat = 48
    static let margin: CGFloat = 12
    /// The pulse's widest ring; the camera sits in the middle.
    static let mark: CGFloat = 184
    static let logo: CGFloat = 84
    static let iconTile: CGFloat = 96
    /// One ring's way out; the second starts halfway.
    static let pulse: TimeInterval = 1.8
}

/// WeldMeet's camera with two green rings going out from it, one after the
/// other. Still, with one faint ring, when the person asked for less motion.
private struct JoiningMark: View {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        ZStack {
            if reduceMotion {
                Circle()
                    .strokeBorder(Style.accent.opacity(0.35), lineWidth: 1.5)
                    .scaleEffect(0.85)
            } else {
                TimelineView(.animation) { context in
                    let time = context.date.timeIntervalSinceReferenceDate
                    ZStack {
                        ring(at: time)
                        ring(at: time + PhaseStyle.pulse / 2)
                    }
                }
            }
            Image("Logo")
                .resizable()
                .scaledToFit()
                .frame(width: PhaseStyle.logo, height: PhaseStyle.logo)
        }
        .frame(width: PhaseStyle.mark, height: PhaseStyle.mark)
        .accessibilityHidden(true)
    }

    /// From 70% of the mark to its full width, fading out, easing off at the end.
    private func ring(at time: TimeInterval) -> some View {
        let progress = time.truncatingRemainder(dividingBy: PhaseStyle.pulse) / PhaseStyle.pulse
        let eased = 1 - (1 - progress) * (1 - progress)
        return Circle()
            .stroke(Style.accent, lineWidth: 1.5)
            .frame(width: PhaseStyle.mark * (0.56 + 0.44 * eased), height: PhaseStyle.mark * (0.56 + 0.44 * eased))
            .opacity(0.7 * (1 - eased))
    }
}

/// The one button: dark grey to leave, white to close.
private struct PhaseCapsule: View {
    let button: PhaseButton

    var body: some View {
        Button(action: button.action) {
            Text(button.title)
                .font(.inter(size: 16, weight: .medium))
                .lineLimit(1)
                .foregroundStyle(button.prominent ? Style.onIcon : .white)
                .padding(.horizontal, 32)
                .frame(maxWidth: .infinity)
                .frame(height: 50)
                .background(button.prominent ? Style.onFill : PhaseStyle.panel, in: Capsule())
                .contentShape(Capsule())
        }
        .buttonStyle(MeetPress(radius: 25))
        .accessibilityIdentifier(button.identifier)
    }
}

/// Off the room screen, still in the meeting: WeldChat's round header button.
private struct MinimizeButton: View {
    let action: () -> Void

    var body: some View {
        Button {
            MeetFeel.toggle()
            action()
        } label: {
            Image(systemName: "chevron.down")
                .font(.system(size: 17, weight: .semibold))
                .foregroundStyle(.white)
                .frame(width: PhaseStyle.headerButton, height: PhaseStyle.headerButton)
                .background(PhaseStyle.headerFill, in: Circle())
                .overlay(Circle().strokeBorder(Color.white.opacity(0.1), lineWidth: 1))
                .contentShape(Circle())
        }
        .buttonStyle(MeetPress(radius: PhaseStyle.headerButton / 2))
        .accessibilityLabel(MeetStrings.roomMinimize)
        .accessibilityIdentifier("room-minimize")
    }
}

/// Material's press: a light layer over the control while it's held.
private struct MeetPress: ButtonStyle {
    var radius: CGFloat = 24

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .overlay {
                RoundedRectangle(cornerRadius: radius, style: .continuous)
                    .fill(Color.white.opacity(configuration.isPressed ? 0.1 : 0))
                    .allowsHitTesting(false)
            }
    }
}

// MARK: - In the room

private struct InRoomView: View {
    let room: MeetingRoom
    let userID: String
    let onMinimize: () -> Void

    @Environment(Toaster.self) private var toaster
    @Environment(\.openURL) private var openURL
    @State private var sheet: RoomSheet?
    @State private var reactionsOpen = false
    @AppStorage(AppAppearance.storageKey(app: "weldmeet")) private var appearance = AppAppearance.system
    @State private var pinned: ObjectIdentifier?
    /// The invitation sheet came up once already, alone in the room.
    @State private var aloneShown = false

    /// Nobody else here (and nothing shared), with a code to invite them.
    private var alone: Bool {
        room.joinCode != nil && room.sharer == nil && !room.participants.contains { !$0.isLocal }
    }

    var body: some View {
        VStack(spacing: 0) {
            header
            StageView(room: room, pinned: $pinned) { sheet = .people }
                .overlay(alignment: .top) { notices }
                .overlay { ReactionsLayer(reactions: room.reactions) }
                .overlay(alignment: .bottom) {
                    VStack(spacing: 8) {
                        if let notice = room.chatNotice {
                            ChatToast(notice: notice) {
                                sheet = .chat
                            } onClose: {
                                room.dismissNotice(notice.id)
                            }
                            .id(notice.id)
                            .transition(.move(edge: .bottom).combined(with: .opacity))
                            .task(id: notice.id) {
                                try? await Task.sleep(for: notice.mention ? MeetLogic.mentionLife : MeetLogic.noticeLife)
                                room.dismissNotice(notice.id)
                            }
                        }
                        if reactionsOpen {
                            ReactionStrip { room.react($0) }
                                .transition(.move(edge: .bottom).combined(with: .opacity))
                        }
                    }
                    .padding(8)
                }
                .padding(.horizontal, Style.margin)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            controls
                .padding(.horizontal, Style.margin)
                .padding(.top, Style.margin)
        }
        .sheet(item: $sheet) { which in
            Group {
                switch which {
                case .people:
                    PeopleSheet(room: room)
                        .presentationDetents([.medium, .large])
                case .chat:
                    MeetChatView(room: room, userID: userID) { toaster.show(MeetStrings.chatFailed) }
                        .presentationDetents([.large])
                case .waiting:
                    WaitingSheet(room: room)
                        .presentationDetents([.medium, .large])
                case .leave:
                    LeaveSheet(room: room) { sheet = nil }
                case .more:
                    MoreSheet(room: room) { choose($0) }
                case .alone:
                    AloneSheet(room: room) { choose($0) }
                }
            }
            // The call's sheets are dark; the chat is WeldChat's, in the app's own appearance.
            .environment(\.colorScheme, which == .chat ? appScheme : .dark)
            .preferredColorScheme(which == .chat ? appScheme : .dark)
            .toastOverlay(toaster)
        }
        // Alone a moment after coming in (not while the others are still
        // arriving): the invitation, once. Someone walking in closes it.
        .task(id: alone) {
            guard alone else {
                if sheet == .alone { sheet = nil }
                return
            }
            guard !aloneShown else { return }
            try? await Task.sleep(for: .seconds(1.5))
            guard !Task.isCancelled, alone, sheet == nil else { return }
            aloneShown = true
            sheet = .alone
        }
        .animation(.spring(duration: 0.3), value: reactionsOpen)
        .animation(.spring(duration: 0.35), value: room.chatNotice?.id)
        .sensoryFeedback(trigger: room.chatNotice?.id) { _, _ in
            room.chatNotice?.mention == true ? .impact(weight: .medium) : nil
        }
        // A sheet opening, the reactions, a pin: a light touch.
        .sensoryFeedback(trigger: sheet) { _, next in next == nil ? nil : .impact(weight: .light) }
        .sensoryFeedback(.selection, trigger: reactionsOpen)
        .sensoryFeedback(.selection, trigger: pinned)
    }

    /// What a pill in the ⋮ or the invitation sheet does.
    private func choose(_ choice: MoreChoice) {
        switch choice {
        case .minimize:
            MeetFeel.toggle()
            sheet = nil
            // Once the sheet is down, the room's screen goes.
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.35) { onMinimize() }
        case .flipCamera:
            room.flipCamera()
            sheet = nil
        case let .copy(text, done):
            UIPasteboard.general.string = text
            MeetFeel.success()
            sheet = nil
            toaster.show(done)
        case let .open(next):
            sheet = next
        }
    }

    /// The app's appearance, under the call's own dark: the setting, else the phone's.
    private var appScheme: ColorScheme {
        if let chosen = appearance.colorScheme { return chosen }
        let scene = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first
        return scene?.traitCollection.userInterfaceStyle == .dark ? .dark : .light
    }

    // MARK: The title row

    /// The meeting's name (how to join it, in the system's glass menu, on a
    /// tap), then the chat and the audio output.
    private var header: some View {
        HStack(spacing: 0) {
            titleMenu
                .accessibilityIdentifier("room-title")
            Spacer(minLength: 8)
            HStack(spacing: 4) {
                Button {
                    sheet = .chat
                } label: {
                    RoomIcon("lucide-messages-square", color: .white)
                        .frame(width: 48, height: 48)
                        .overlay(alignment: .topTrailing) {
                            ChatBadge(count: room.unread, mention: room.mentioned)
                                .offset(x: -4, y: 6)
                        }
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .animation(.spring(duration: 0.3), value: room.unread)
                .accessibilityLabel(MeetStrings.roomChat)
                .accessibilityValue(room.unread > 0 ? String(room.unread) : "")
                .accessibilityIdentifier("room-chat-button")
            }
        }
        .padding(.leading, Style.margin)
        .padding(.trailing, 4)
        .frame(height: Style.headerHeight)
    }

    private var titleText: some View {
        Text(room.title.isEmpty ? MeetStrings.listUntitled : room.title)
            .font(.inter(size: 18))
            .lineLimit(1)
            .foregroundStyle(.white)
            .contentShape(Rectangle())
    }

    /// The code, copy the link or the code, share the invitation: the iPhone's own menu.
    @ViewBuilder
    private var titleMenu: some View {
        if let code = room.joinCode {
            let link = room.shareLink
            Menu {
                Section {
                    if let link {
                        Button {
                            UIPasteboard.general.string = link
                            toaster.show(MeetStrings.meetingLinkCopied)
                        } label: {
                            Label(MeetStrings.meetingCopyLink, image: "lucide-link")
                        }
                        .accessibilityIdentifier("room-copy-link")
                    }
                    Button {
                        UIPasteboard.general.string = code
                        toaster.show(MeetStrings.meetingCodeCopied)
                    } label: {
                        Label(MeetStrings.meetingCopyCode, image: "lucide-copy")
                    }
                    .accessibilityIdentifier("room-copy-code")
                    ShareLink(item: MeetStrings.meetingShareText(title: room.title, link: link ?? code)) {
                        Label(MeetStrings.meetingShare, image: "lucide-share-2")
                    }
                    .accessibilityIdentifier("room-share")
                } header: {
                    Text(verbatim: "\(MeetStrings.meetingJoinCode): \(code)")
                }
            } label: {
                titleText
            }
            .buttonStyle(.plain)
        } else {
            titleText
        }
    }

    // MARK: The control bar

    /// Camera, microphone, reactions, more, and leaving, as Meet's bar on iOS.
    private var controls: some View {
        HStack(spacing: Style.buttonGap) {
            BarButton(
                icon: room.cameraOn ? "lucide-video" : "lucide-video-off",
                look: room.cameraOn ? .normal : .off,
                label: room.cameraOn ? MeetStrings.roomCameraOff : MeetStrings.roomCameraOn,
                identifier: "room-camera"
            ) { room.toggleCamera() }
            BarButton(
                icon: room.micOn ? "lucide-mic" : "lucide-mic-off",
                look: room.micOn ? .normal : .off,
                label: room.micOn ? MeetStrings.roomMute : MeetStrings.roomUnmute,
                identifier: "room-mic"
            ) { room.toggleMic() }
            BarButton(
                icon: "lucide-smile",
                look: reactionsOpen ? .active : .normal,
                label: MeetStrings.roomReactions,
                identifier: "room-reactions"
            ) { reactionsOpen.toggle() }
            BarButton(
                icon: "lucide-ellipsis-vertical",
                label: MeetStrings.roomMoreOptions,
                identifier: "room-more",
                badge: room.isHost ? room.waiting.count : 0
            ) { sheet = .more }
                .frame(width: Style.moreWidth)
            BarButton(
                icon: "lucide-phone-filled",
                look: .end,
                rotation: .degrees(135),
                label: MeetStrings.roomLeave,
                identifier: "room-leave"
            ) {
                if room.isHost { sheet = .leave } else { room.leave(showingLeft: true) }
            }
        }
        .padding(Style.margin)
        .frame(height: Style.barHeight)
        .background(Style.surface, in: RoundedRectangle(cornerRadius: Style.barRadius, style: .continuous))
    }

    // MARK: Notices

    /// Reconnecting, guests waiting, a permission missing: cards over the top of the stage.
    @ViewBuilder
    private var notices: some View {
        VStack(spacing: 8) {
            if room.reconnecting {
                NoticeCard(text: MeetStrings.roomReconnecting, icon: nil, identifier: "room-reconnecting")
            }
            if room.isHost, !room.waiting.isEmpty {
                NoticeCard(text: MeetStrings.roomWaiting(room.waiting.count), icon: "lucide-door-open", identifier: "room-waiting") {
                    sheet = .waiting
                }
            }
            if room.micDenied {
                NoticeCard(text: MeetStrings.roomMicDenied, icon: "lucide-mic-off", identifier: "room-mic-denied", action: openSettings)
            } else if room.cameraDenied {
                NoticeCard(text: MeetStrings.roomCameraDenied, icon: "lucide-video-off", identifier: "room-camera-denied", action: openSettings)
            }
        }
        .padding(8)
    }

    private func openSettings() {
        if let url = URL(string: UIApplication.openSettingsURLString) { openURL(url) }
    }
}

/// A Lucide icon at Meet's 24 pt.
private struct RoomIcon: View {
    let name: String
    var color: Color = Style.onSurface
    var size: CGFloat = Style.icon

    init(_ name: String, color: Color = Style.onSurface, size: CGFloat = Style.icon) {
        self.name = name
        self.color = color
        self.size = size
    }

    var body: some View {
        Image(name)
            .renderingMode(.template)
            .resizable()
            .scaledToFit()
            .frame(width: size, height: size)
            .foregroundStyle(color)
            .accessibilityHidden(true)
    }
}

/// One of the bar's buttons, all with the same corners: grey; off, pink;
/// open, blue; or the red one that leaves.
private struct BarButton: View {
    enum Look: Equatable { case normal, off, active, end }

    let icon: String
    var look = Look.normal
    var rotation = Angle.zero
    let label: String
    let identifier: String
    var badge = 0
    let action: () -> Void

    var body: some View {
        let radius = Style.buttonRadius
        Button(action: action) {
            RoomIcon(icon, color: iconColor)
                .rotationEffect(rotation)
                .frame(maxWidth: .infinity)
                .frame(height: Style.buttonHeight)
                .background(fill, in: RoundedRectangle(cornerRadius: radius, style: .continuous))
                .overlay(alignment: .topTrailing) {
                    if badge > 0 {
                        Circle()
                            .fill(Style.accent)
                            .frame(width: 8, height: 8)
                            .offset(x: -6, y: 8)
                    }
                }
                .contentShape(RoundedRectangle(cornerRadius: radius, style: .continuous))
        }
        .buttonStyle(MeetPress(radius: radius))
        .animation(.spring(duration: 0.3), value: look)
        .accessibilityLabel(label)
        .accessibilityIdentifier(identifier)
    }

    private var fill: Color {
        switch look {
        case .normal: Style.control
        case .off: Style.offFill
        case .active: Style.onFill
        case .end: Style.end
        }
    }

    private var iconColor: Color {
        switch look {
        case .normal: Style.onSurface
        case .off: Style.offIcon
        case .active: Style.onIcon
        case .end: .white
        }
    }
}

/// A card over the top of the stage: reconnecting, guests waiting, a permission missing.
private struct NoticeCard: View {
    let text: String
    let icon: String?
    let identifier: String
    var action: (() -> Void)?

    var body: some View {
        let card = HStack(spacing: 12) {
            if let icon {
                RoomIcon(icon, size: 20)
            } else {
                ProgressView().controlSize(.small).tint(Style.onSurface)
            }
            Text(text)
                .font(.inter(size: 14))
                .foregroundStyle(Style.onSurface)
                .frame(maxWidth: .infinity, alignment: .leading)
            if action != nil {
                Image(systemName: "chevron.right")
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(Style.onSurfaceVariant)
            }
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 12)
        .background(Style.surface.opacity(0.96), in: RoundedRectangle(cornerRadius: Style.tileRadius, style: .continuous))
        Group {
            if let action {
                Button(action: action) { card }.buttonStyle(.plain)
            } else {
                card
            }
        }
        .accessibilityIdentifier(identifier)
    }
}

// MARK: - The chat's news

/// On the header's chat button: how many new messages, or `@` when one mentions you.
private struct ChatBadge: View {
    let count: Int
    let mention: Bool

    var body: some View {
        if mention {
            RoomIcon("lucide-at-sign", color: Style.onChatBadge, size: 11)
                .frame(width: 18, height: 18)
                .background(Style.chatBadge, in: Circle())
                .transition(.scale.combined(with: .opacity))
        } else if count > 0 {
            Text(count > 9 ? "9+" : String(count))
                .font(.inter(size: 11, weight: .semibold))
                .foregroundStyle(Style.onChatBadge)
                .padding(.horizontal, 5)
                .frame(minWidth: 18, minHeight: 18)
                .background(Style.chatBadge, in: Capsule())
                .transition(.scale.combined(with: .opacity))
        }
    }
}

/// Someone else's message, for a moment over the bottom of the stage, as
/// Meet's: who and what; a mention of you says so in green. A tap opens the
/// chat, a swipe down puts it away.
private struct ChatToast: View {
    let notice: ChatNotice
    let onOpen: () -> Void
    let onClose: () -> Void

    var body: some View {
        Button(action: onOpen) {
            HStack(alignment: .top, spacing: 12) {
                AvatarView(name: notice.name, size: 36)
                    .overlay(alignment: .bottomTrailing) {
                        if notice.mention {
                            RoomIcon("lucide-at-sign", color: Style.onAccent, size: 10)
                                .frame(width: 18, height: 18)
                                .background(Style.accent, in: Circle())
                                .overlay(Circle().strokeBorder(Style.surface, lineWidth: 2))
                                .offset(x: 6, y: 6)
                        }
                    }
                VStack(alignment: .leading, spacing: 2) {
                    Text(notice.mention ? MeetStrings.roomMentionedYou(name: notice.name) : notice.name)
                        .font(.inter(size: 14, weight: .medium))
                        .foregroundStyle(notice.mention ? Style.accent : Style.onSurface)
                        .lineLimit(1)
                    Text(notice.text)
                        .font(.inter(size: 14))
                        .foregroundStyle(Style.onSurfaceVariant)
                        .lineLimit(2)
                        .multilineTextAlignment(.leading)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .padding(12)
            .background(Style.surface, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
            .overlay {
                if notice.mention {
                    RoundedRectangle(cornerRadius: 16, style: .continuous)
                        .strokeBorder(Style.accent.opacity(0.7), lineWidth: 1)
                }
            }
            .contentShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
        }
        .buttonStyle(MeetPress(radius: 16))
        .simultaneousGesture(DragGesture(minimumDistance: 12).onEnded { value in
            if value.translation.height > 16 { onClose() }
        })
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isButton)
        .accessibilityIdentifier("room-chat-notice")
    }
}

// MARK: - Reactions

/// The emoji to react with, in a strip over the bottom of the stage, as Meet's.
private struct ReactionStrip: View {
    let onPick: (String) -> Void

    var body: some View {
        HStack(spacing: 0) {
            ForEach(MeetLogic.reactions, id: \.self) { emoji in
                Button {
                    onPick(emoji)
                } label: {
                    Text(emoji)
                        .font(.system(size: 26))
                        .frame(maxWidth: .infinity)
                        .frame(height: 48)
                        .contentShape(Rectangle())
                }
                .buttonStyle(MeetPress(radius: 24))
                .accessibilityIdentifier("room-reaction")
            }
        }
        .padding(.horizontal, 8)
        .frame(height: 56)
        .background(Style.surface, in: Capsule())
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("room-reaction-strip")
    }
}

/// Reactions rising up the left of the stage, each with who sent it, then fading.
private struct ReactionsLayer: View {
    let reactions: [RoomReaction]

    var body: some View {
        GeometryReader { geometry in
            TimelineView(.animation(paused: reactions.isEmpty)) { context in
                ZStack(alignment: .bottomLeading) {
                    ForEach(reactions) { reaction in
                        let motion = Motion(reaction: reaction, now: context.date, stage: geometry.size)
                        ReactionBubble(reaction: reaction)
                            .scaleEffect(motion.scale, anchor: .bottom)
                            .opacity(motion.opacity)
                            .offset(motion.offset)
                    }
                }
                .frame(width: geometry.size.width, height: geometry.size.height, alignment: .bottomLeading)
            }
        }
        .clipped()
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }
}

/// Where a reaction is in its rise: it pops in, drifts up with a sway, and fades near the top.
private struct Motion {
    let scale: CGFloat
    let opacity: Double
    let offset: CGSize

    init(reaction: RoomReaction, now: Date, stage: CGSize) {
        let age = now.timeIntervalSince(reaction.at)
        let progress = min(1, max(0, age / MeetLogic.reactionLife))
        scale = progress < 0.08 ? 0.6 + progress / 0.08 * 0.4 : 1
        opacity = progress < 0.7 ? 1 : max(0, (1 - progress) / 0.3)
        let sway = sin(progress * .pi * 3) * 8
        let x = 12 + reaction.lane * stage.width * 0.4 + sway
        let y = -72 - progress * stage.height * 0.55
        offset = CGSize(width: x, height: y)
    }
}

private struct ReactionBubble: View {
    let reaction: RoomReaction

    var body: some View {
        VStack(spacing: 4) {
            Text(reaction.emoji).font(.system(size: 34))
            Text(reaction.name ?? MeetStrings.roomYou)
                .font(.inter(size: 12, weight: .medium))
                .foregroundStyle(Style.chipText)
                .lineLimit(1)
                .padding(.horizontal, 8)
                .padding(.vertical, 3)
                .background(Style.chipFill, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
        }
        .fixedSize()
    }
}

// MARK: - The stage

/// Who the stage shows, the phone's own camera always a tile of its own, last:
/// a screen someone shares above a strip of tiles; else everyone in the grid
/// (or the pinned one and the phone's own, half and half); alone, the phone's
/// own camera on the whole stage.
private struct StageView: View {
    let room: MeetingRoom
    @Binding var pinned: ObjectIdentifier?
    /// The +N tile: everyone in the meeting.
    let onShowPeople: () -> Void

    /// The shared screen fills the stage, over the people under it.
    @State private var screenLarge = false

    var body: some View {
        let people = room.participants
        let me = people.first(where: \.isLocal)
        let others = people.filter { !$0.isLocal }
        GeometryReader { geometry in
            ZStack(alignment: .bottom) {
                if let sharer = room.sharer {
                    let strip = Array(ordered(others).prefix(2)) + (me.map { [$0] } ?? [])
                    let stripHeight = geometry.size.height * 0.28
                    // Made larger, the screen grows over the strip of people.
                    ZStack(alignment: .top) {
                        if !strip.isEmpty {
                            HStack(spacing: Style.tileGap) {
                                ForEach(strip) { person in tile(person) }
                            }
                            .frame(height: stripHeight)
                            .frame(maxHeight: .infinity, alignment: .bottom)
                            .accessibilityHidden(screenLarge)
                        }
                        ScreenTile(room: room, sharer: sharer, large: $screenLarge)
                            .frame(height: screenLarge || strip.isEmpty ? geometry.size.height : geometry.size.height - stripHeight - Style.tileGap)
                    }
                } else if others.isEmpty {
                    if let me { tile(me) }
                } else if let pinned, let person = others.first(where: { $0.id == pinned }) {
                    grid([.person(person)] + (me.map { [.person($0)] } ?? []))
                } else {
                    grid(crowd(others) + (me.map { [.person($0)] } ?? []))
                }
            }
            .frame(width: geometry.size.width, height: geometry.size.height)
        }
        .onChange(of: room.participants.map(\.id)) { _, ids in
            if let pinned, !ids.contains(pinned) { self.pinned = nil }
        }
        .onChange(of: room.sharer == nil) { _, stopped in
            if stopped { screenLarge = false }
        }
    }

    /// The others in stage order: who spoke last first.
    private func ordered(_ others: [CallParticipant]) -> [CallParticipant] {
        let keys = MeetLogic.stageOrder(others.map(\.id), recentSpeakers: room.recentSpeakers, limit: maxTiles)
        return keys.compactMap { key in others.first { $0.id == key } }
    }

    /// Everyone who fits, who spoke last first; with more than fit, the last
    /// place is a +N tile for the rest.
    private func crowd(_ others: [CallParticipant]) -> [StageItem] {
        guard others.count > maxTiles else { return ordered(others).map { .person($0) } }
        let keys = MeetLogic.stageOrder(others.map(\.id), recentSpeakers: room.recentSpeakers, limit: maxTiles - 1)
        let shown = keys.compactMap { key in others.first { $0.id == key } }
        let onStage = Set(keys)
        return shown.map { .person($0) } + [.more(others.filter { !onStage.contains($0.id) })]
    }

    /// One or two above each other (a call of two: half and half); three or
    /// more two by two, an odd last one (the phone's own) across.
    private func grid(_ shown: [StageItem]) -> some View {
        let columns = shown.count <= 2 ? 1 : 2
        let rows = stride(from: 0, to: shown.count, by: columns).map { Array(shown[$0 ..< min($0 + columns, shown.count)]) }
        return VStack(spacing: Style.tileGap) {
            ForEach(Array(rows.enumerated()), id: \.offset) { _, row in
                HStack(spacing: Style.tileGap) {
                    ForEach(row) { item in
                        switch item {
                        case let .person(person):
                            tile(person)
                        case let .more(hidden):
                            MoreTile(hidden: hidden, action: onShowPeople)
                                .frame(maxWidth: .infinity, maxHeight: .infinity)
                        }
                    }
                }
            }
        }
    }

    private func tile(_ person: CallParticipant) -> some View {
        TileView(person: person, room: room, pinned: $pinned)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}

/// A place on the stage: someone, or the +N tile for those who don't fit.
private enum StageItem: Identifiable {
    case person(CallParticipant)
    case more([CallParticipant])

    var id: String {
        switch self {
        case let .person(person): "\(person.id.hashValue)"
        case .more: "more"
        }
    }
}

/// The people who don't fit on the stage: a tile like the others with a few
/// of their avatars overlapping and how many there are. Opens People.
private struct MoreTile: View {
    let hidden: [CallParticipant]
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            GeometryReader { geometry in
                let avatar = min(56, max(32, min(geometry.size.width, geometry.size.height) * 0.24))
                VStack(spacing: 10) {
                    HStack(spacing: -avatar * 0.28) {
                        ForEach(hidden.prefix(3)) { person in
                            AvatarView(name: person.name ?? "", size: avatar)
                                .padding(2.5)
                                .background(Style.control, in: RoundedRectangle(cornerRadius: (avatar + 5) * 0.32, style: .continuous))
                        }
                    }
                    Text(verbatim: "+\(hidden.count)")
                        .font(.inter(size: 22, weight: .semibold))
                        .monospacedDigit()
                        .foregroundStyle(.white)
                }
                .frame(width: geometry.size.width, height: geometry.size.height)
                .background(Style.control)
            }
            .clipShape(RoundedRectangle(cornerRadius: Style.tileRadius, style: .continuous))
            .contentShape(RoundedRectangle(cornerRadius: Style.tileRadius, style: .continuous))
        }
        .buttonStyle(MeetPress(radius: Style.tileRadius))
        .accessibilityLabel(MeetStrings.historyParticipants(hidden.count))
        .accessibilityIdentifier("room-tile-more")
    }
}

/// One person: their camera, else their avatar on Meet's grey; their name,
/// the microphone's state and a menu.
private struct TileView: View {
    let person: CallParticipant
    let room: MeetingRoom
    @Binding var pinned: ObjectIdentifier?

    var body: some View {
        let name = displayName(person)
        GeometryReader { geometry in
            ZStack {
                Style.control
                if let camera = person.camera {
                    // LiveKit mirrors the local front camera itself.
                    CallVideoView(camera)
                } else {
                    AvatarView(name: person.isLocal ? room.myName : name, size: min(112, max(48, min(geometry.size.width, geometry.size.height) * 0.34)))
                }
            }
            .frame(width: geometry.size.width, height: geometry.size.height)
        }
        .overlay(alignment: .topTrailing) {
            MicBadge(micOn: person.micOn, speaking: person.isSpeaking)
                .padding(8)
        }
        .overlay(alignment: .bottom) {
            HStack(spacing: 0) {
                Text(name)
                    .font(.inter(size: 14, weight: .medium))
                    .foregroundStyle(.white)
                    .lineLimit(1)
                    .shadow(color: .black.opacity(0.5), radius: 2)
                Spacer(minLength: 4)
                TileMenu(person: person, room: room, pinned: $pinned)
            }
            .padding(.leading, 12)
            .padding(.bottom, 8)
        }
        .clipShape(RoundedRectangle(cornerRadius: Style.tileRadius, style: .continuous))
        .overlay {
            if person.isSpeaking, person.micOn {
                RoundedRectangle(cornerRadius: Style.tileRadius, style: .continuous)
                    .strokeBorder(Style.accent, lineWidth: 3)
            }
        }
        .animation(.easeOut(duration: 0.2), value: person.isSpeaking)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("room-tile")
    }
}

/// A tile's top corner: the microphone off on black, or someone speaking on blue.
private struct MicBadge: View {
    let micOn: Bool
    let speaking: Bool

    var body: some View {
        if !micOn {
            RoomIcon("lucide-mic-off", color: .white, size: 14)
                .frame(width: 24, height: 24)
                .background(Color.black, in: Circle())
                .accessibilityElement()
                .accessibilityLabel(MeetStrings.roomMuted)
        } else if speaking {
            SpeakingBars()
        }
    }
}

/// Meet's sound bars, moving while someone speaks.
private struct SpeakingBars: View {
    var body: some View {
        TimelineView(.animation) { context in
            let time = context.date.timeIntervalSinceReferenceDate
            HStack(spacing: 2) {
                ForEach(0 ..< 3, id: \.self) { index in
                    Capsule()
                        .fill(Style.onAccent)
                        .frame(width: 3, height: 4 + 7 * abs(sin(time * 7 + Double(index) * 1.3)))
                }
            }
            .frame(width: 24, height: 24)
            .background(Style.accent, in: Circle())
        }
        .accessibilityHidden(true)
    }
}

/// A tile's ⋮: pin someone to the whole stage; on the phone's own, the camera.
private struct TileMenu: View {
    let person: CallParticipant
    let room: MeetingRoom
    @Binding var pinned: ObjectIdentifier?

    var body: some View {
        Menu {
            if person.isLocal {
                CameraChoices(room: room)
            } else if pinned == person.id {
                Button { pinned = nil } label: { Label(MeetStrings.roomUnpin, image: "lucide-pin-off") }
                    .accessibilityIdentifier("room-unpin")
            } else {
                Button { pinned = person.id } label: { Label(MeetStrings.roomPin, image: "lucide-pin") }
                    .accessibilityIdentifier("room-pin")
            }
        } label: {
            RoomIcon("lucide-ellipsis-vertical", color: .white)
                .shadow(color: .black.opacity(0.5), radius: 2)
                .frame(width: 32, height: 40)
                .contentShape(Rectangle())
        }
        .accessibilityLabel(MeetStrings.roomMoreOptions)
        .accessibilityIdentifier("room-tile-menu")
    }
}

/// The phone's own camera: on or off, and which one.
private struct CameraChoices: View {
    let room: MeetingRoom

    var body: some View {
        if room.cameraOn {
            Button { room.flipCamera() } label: { Label(MeetStrings.roomFlipCamera, image: "lucide-switch-camera") }
        }
        Button { room.toggleCamera() } label: {
            Label(room.cameraOn ? MeetStrings.roomCameraOff : MeetStrings.roomCameraOn, image: room.cameraOn ? "lucide-video-off" : "lucide-video")
        }
    }
}

/// A screen someone shares, whole, with whose it is.
private struct ScreenTile: View {
    let room: MeetingRoom
    let sharer: CallParticipant
    /// Over the people under it, the whole stage high.
    @Binding var large: Bool

    @Environment(\.accessibilityVoiceOverEnabled) private var voiceOver
    @State private var controls = AutoHiding()
    @State private var fullScreen = false

    var body: some View {
        ZStack(alignment: .bottomLeading) {
            Style.control
            ScreenContent(sharer: sharer)
            Text(MeetStrings.roomSharing(name: displayName(sharer)))
                .font(.inter(size: 14, weight: .medium))
                .foregroundStyle(.white)
                .lineLimit(1)
                .shadow(color: .black.opacity(0.5), radius: 2)
                .padding(.leading, 12)
                .padding(.trailing, 112)
                .padding(.bottom, 16)
        }
        .contentShape(Rectangle())
        .onTapGesture { controls.toggle() }
        .overlay(alignment: .bottomTrailing) {
            if controls.shown || voiceOver {
                HStack(spacing: 8) {
                    ScreenControl(
                        icon: large ? "lucide-chevrons-to-axis-horizontal" : "lucide-chevrons-from-axis-horizontal",
                        label: large ? MeetStrings.roomScreenSmaller : MeetStrings.roomScreenLarger,
                        identifier: "room-screen-size"
                    ) {
                        MeetFeel.select()
                        withAnimation(.easeInOut(duration: 0.3)) { large.toggle() }
                        controls.show()
                    }
                    ScreenControl(icon: "lucide-maximize", label: MeetStrings.roomFullScreen, identifier: "room-screen-full") {
                        MeetFeel.toggle()
                        controls.hide()
                        fullScreen = true
                    }
                }
                .padding(8)
                .transition(.opacity)
            }
        }
        .clipShape(RoundedRectangle(cornerRadius: Style.tileRadius, style: .continuous))
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("room-screen")
        .fullScreenCover(isPresented: $fullScreen) {
            ScreenFullView(room: room)
        }
    }
}

/// What the sharer shares: their screen, fitted, black around it.
private struct ScreenContent: View {
    let sharer: CallParticipant

    var body: some View {
        if let screen = sharer.screen {
            CallVideoView(screen, fit: true)
        }
    }
}

/// The shared screen on the whole phone, on its side to start with (screens
/// are wide): pinch or double-tap to zoom. A tap shows the controls: back to
/// the meeting, who presents, and turning it upright or on its side.
private struct ScreenFullView: View {
    let room: MeetingRoom

    @Environment(\.dismiss) private var dismiss
    @Environment(\.accessibilityVoiceOverEnabled) private var voiceOver
    @State private var sideways = true
    @State private var controls = AutoHiding()

    var body: some View {
        GeometryReader { geometry in
            let insets = geometry.safeAreaInsets
            let screen = CGSize(
                width: geometry.size.width + insets.leading + insets.trailing,
                height: geometry.size.height + insets.top + insets.bottom
            )
            // On its side the canvas's top is the phone's right edge and its
            // leading edge the phone's top, with the island.
            let canvas = sideways ? CGSize(width: screen.height, height: screen.width) : screen
            let margins = sideways
                ? EdgeInsets(top: insets.trailing + 20, leading: insets.top, bottom: 20, trailing: insets.bottom + 8)
                : EdgeInsets(top: insets.top + 4, leading: 16, bottom: insets.bottom, trailing: 16)
            content(margins: margins)
                .frame(width: canvas.width, height: canvas.height)
                .rotationEffect(.degrees(sideways ? 90 : 0))
                .frame(width: screen.width, height: screen.height)
                .offset(x: -insets.leading, y: -insets.top)
        }
        .background(Color.black.ignoresSafeArea())
        .statusBarHidden()
        .persistentSystemOverlays(.hidden)
        .preferredColorScheme(.dark)
        .onAppear { controls.show() }
        .onChange(of: room.sharer == nil) { _, stopped in
            if stopped { dismiss() }
        }
        .accessibilityIdentifier("room-screen-fullscreen")
    }

    private func content(margins: EdgeInsets) -> some View {
        ZStack {
            Color.black
            if let sharer = room.sharer {
                ScreenContent(sharer: sharer)
                    .modifier(MeetZoomable())
                    // Turned, it starts again at its full size.
                    .id(sideways)
            }
        }
        .contentShape(Rectangle())
        .onTapGesture { controls.toggle() }
        .overlay(alignment: .top) {
            if controls.shown || voiceOver {
                bar
                    .padding(.top, margins.top)
                    .padding(.leading, margins.leading)
                    .padding(.trailing, margins.trailing)
                    .transition(.opacity)
            }
        }
    }

    private var bar: some View {
        HStack(spacing: 12) {
            ScreenControl(icon: "lucide-minimize", label: MeetStrings.roomExitFullScreen, identifier: "room-screen-exit") {
                MeetFeel.toggle()
                dismiss()
            }
            if let sharer = room.sharer {
                Text(MeetStrings.roomSharing(name: displayName(sharer)))
                    .font(.inter(size: 14, weight: .medium))
                    .foregroundStyle(.white)
                    .lineLimit(1)
                    .shadow(color: .black.opacity(0.6), radius: 2)
            }
            Spacer(minLength: 0)
            ScreenControl(icon: "lucide-rotate-cw", label: MeetStrings.roomRotate, identifier: "room-screen-rotate") {
                MeetFeel.select()
                withAnimation(.easeInOut(duration: 0.3)) { sideways.toggle() }
                controls.show()
            }
        }
    }
}

/// A round button over the shared screen: white on dark, so it reads on any picture.
private struct ScreenControl: View {
    let icon: String
    let label: String
    let identifier: String
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            RoomIcon(icon, color: .white, size: 20)
                .frame(width: 44, height: 44)
                .background(Color.black.opacity(0.6), in: Circle())
                .contentShape(Circle())
        }
        .buttonStyle(MeetPress(radius: 22))
        .accessibilityLabel(label)
        .accessibilityIdentifier(identifier)
    }
}

/// Controls that show on a tap and go again a few seconds later.
@MainActor
@Observable
private final class AutoHiding {
    private(set) var shown = false
    @ObservationIgnored private var timer: Task<Void, Never>?

    func toggle() {
        if shown { hide() } else { show() }
    }

    /// Shown, for another few seconds.
    func show() {
        withAnimation(.easeOut(duration: 0.2)) { shown = true }
        timer?.cancel()
        timer = Task { [weak self] in
            try? await Task.sleep(for: .seconds(3))
            guard !Task.isCancelled else { return }
            self?.hide()
        }
    }

    func hide() {
        timer?.cancel()
        withAnimation(.easeOut(duration: 0.2)) { shown = false }
    }
}

/// Alone in the room: how to invite the others, on the same Liquid Glass
/// sheet as the ⋮, which floats in from the screen's edges with its corners.
private struct AloneSheet: View {
    let room: MeetingRoom
    let onChoose: (MoreChoice) -> Void

    @State private var height: CGFloat = 300

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text(MeetStrings.roomAlone)
                .font(.inter(size: 18, weight: .semibold))
                .foregroundStyle(.white)
                .padding(.horizontal, 4)
            if let code = room.joinCode {
                let link = room.shareLink
                Text(MeetStrings.roomAloneHint(code: code))
                    .font(.inter(size: 14))
                    .foregroundStyle(Style.onSurfaceVariant)
                    .fixedSize(horizontal: false, vertical: true)
                    .padding(.horizontal, 4)
                    .padding(.top, 6)
                VStack(spacing: 8) {
                    HStack(spacing: 8) {
                        if let link {
                            pill(MeetStrings.meetingCopyLink, icon: "lucide-link", id: "room-alone-copy-link") {
                                onChoose(.copy(link, MeetStrings.meetingLinkCopied))
                            }
                        }
                        pill(MeetStrings.meetingCopyCode, icon: "lucide-copy", id: "room-alone-copy-code") {
                            onChoose(.copy(code, MeetStrings.meetingCodeCopied))
                        }
                    }
                    ShareLink(item: MeetStrings.meetingShareText(title: room.title, link: link ?? code)) {
                        GlassPill(title: MeetStrings.meetingShare, icon: "lucide-share-2")
                    }
                    .buttonStyle(MeetPress(radius: 32))
                    .accessibilityIdentifier("room-alone-share")
                }
                .padding(.top, 20)
            }
        }
        .padding(.horizontal, 20)
        .padding(.top, 32)
        .padding(.bottom, 24)
        .frame(maxWidth: .infinity, alignment: .leading)
        .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { height = $0 }
        .frame(maxHeight: .infinity, alignment: .top)
        .presentationDetents([.height(height)])
        .presentationDragIndicator(.visible)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("room-alone")
    }

    private func pill(_ title: String, icon: String, id: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            GlassPill(title: title, icon: icon)
        }
        .buttonStyle(MeetPress(radius: 32))
        .accessibilityIdentifier(id)
    }
}

private func displayName(_ person: CallParticipant) -> String {
    if person.isLocal { return MeetStrings.roomYou }
    if let name = person.name, !name.trimmingCharacters(in: .whitespaces).isEmpty { return name }
    return person.identity ?? ""
}

// MARK: - More

private enum MoreChoice {
    case open(RoomSheet)
    case flipCamera
    /// The text to copy, and what the toast then says.
    case copy(String, String)
    case minimize
}

/// The ⋮ sheet: the room's other places as wide pills, on the iPhone's own
/// Liquid Glass sheet, which floats in from the screen's edges with its corners.
private struct MoreSheet: View {
    let room: MeetingRoom
    let onChoose: (MoreChoice) -> Void

    private struct Item: Identifiable {
        let id: String
        let title: String
        let icon: String
        let count: Int
        let action: Action
        var enabled = true
    }

    private enum Action {
        case choose(MoreChoice)
        /// The invitation, for the system's share sheet.
        case share(String)
        /// The system's route picker: speaker, earpiece, headset, AirPods.
        case audioRoute
    }

    var body: some View {
        let items = self.items
        // The room's places two to a row; then copy the link and the code side
        // by side, sharing on a row of its own, and minimizing at the bottom.
        let rows = stride(from: 0, to: items.count, by: 2).map { Array(items[$0 ..< min($0 + 2, items.count)]) } + invite + [[minimize]]
        VStack(spacing: 8) {
            ForEach(Array(rows.enumerated()), id: \.offset) { _, row in
                HStack(spacing: 8) {
                    ForEach(row) { item in
                        pill(item)
                    }
                }
            }
        }
        .padding(.horizontal, 20)
        .padding(.top, 32)
        .frame(maxHeight: .infinity, alignment: .top)
        .presentationDetents([.height(CGFloat(24 + rows.count * 72))])
        .presentationDragIndicator(.visible)
    }

    @ViewBuilder
    private func pill(_ item: Item) -> some View {
        switch item.action {
        case let .share(invitation):
            ShareLink(item: invitation) { label(item) }
                .buttonStyle(MeetPress(radius: 32))
                .accessibilityIdentifier(item.id)
        case .audioRoute:
            // The system's picker, invisible over the whole pill, opens its own menu.
            label(item)
                .overlay {
                    AudioRoutePicker(tint: .clear)
                        .clipShape(Capsule())
                }
                .accessibilityElement(children: .combine)
                .accessibilityIdentifier(item.id)
        case let .choose(choice):
            Button {
                onChoose(choice)
            } label: {
                label(item)
            }
            .buttonStyle(MeetPress(radius: 32))
            .disabled(!item.enabled)
            .opacity(item.enabled ? 1 : 0.38)
            .accessibilityIdentifier(item.id)
        }
    }

    private func label(_ item: Item) -> some View {
        GlassPill(title: item.title, icon: item.icon, count: item.count)
    }

    private var items: [Item] {
        var items = [
            Item(id: "room-people", title: MeetStrings.roomPeople, icon: "lucide-users", count: room.participants.count, action: .choose(.open(.people))),
            Item(id: "room-audio-route", title: MeetStrings.roomAudioRoute, icon: "lucide-volume-2", count: 0, action: .audioRoute),
        ]
        items.append(Item(id: "room-flip", title: MeetStrings.roomFlipCamera, icon: "lucide-switch-camera", count: 0, action: .choose(.flipCamera), enabled: room.cameraOn))
        if room.isHost, room.waitingRoom || !room.waiting.isEmpty {
            items.append(Item(id: "room-open-waitlist", title: MeetStrings.waitlistTitle, icon: "lucide-door-open", count: room.waiting.count, action: .choose(.open(.waiting))))
        }
        return items
    }

    /// How to invite: the link and the code to copy, and the invitation to share.
    private var invite: [[Item]] {
        guard let code = room.joinCode else { return [] }
        let link = room.shareLink
        var copies: [Item] = []
        if let link {
            copies.append(Item(id: "room-copy-link", title: MeetStrings.meetingCopyLink, icon: "lucide-link", count: 0, action: .choose(.copy(link, MeetStrings.meetingLinkCopied))))
        }
        copies.append(Item(id: "room-copy-code", title: MeetStrings.meetingCopyCode, icon: "lucide-copy", count: 0, action: .choose(.copy(code, MeetStrings.meetingCodeCopied))))
        let share = Item(
            id: "room-share", title: MeetStrings.meetingShare, icon: "lucide-share-2", count: 0,
            action: .share(MeetStrings.meetingShareText(title: room.title, link: link ?? code))
        )
        return [copies, [share]]
    }

    private var minimize: Item {
        Item(id: "room-minimize", title: MeetStrings.roomMinimize, icon: "lucide-minimize-2", count: 0, action: .choose(.minimize))
    }
}

/// A wide pill on the room's glass sheets: an icon, its name, and a green
/// count; red to end the meeting.
private struct GlassPill: View {
    let title: String
    var icon: String?
    var count = 0
    var fill: Color = .white.opacity(0.1)
    var text: Color = Style.onSurface

    var body: some View {
        HStack(spacing: 8) {
            if let icon { RoomIcon(icon, color: text, size: 20) }
            Text(title)
                .font(.inter(size: 14, weight: .medium))
                .foregroundStyle(text)
                .lineLimit(2)
                .multilineTextAlignment(.center)
            if count > 0 {
                Text(String(count))
                    .font(.inter(size: 12, weight: .medium))
                    .foregroundStyle(Style.onAccent)
                    .padding(.horizontal, 6)
                    .frame(minWidth: 20, minHeight: 20)
                    .background(Style.accent, in: Capsule())
            }
        }
        .padding(.horizontal, 16)
        .frame(maxWidth: .infinity)
        .frame(height: 64)
        .background(fill, in: Capsule())
        .contentShape(Capsule())
    }
}

// MARK: - Sheets

/// A sheet's own navigation bar, with a Close button.
private struct SheetFrame<Content: View>: View {
    let title: String
    @ViewBuilder var content: () -> Content
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            content()
                .navigationTitle(title)
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .topBarTrailing) {
                        Button(CoreStrings.commonClose) { dismiss() }
                    }
                }
        }
    }
}

/// Who's in the room.
private struct PeopleSheet: View {
    let room: MeetingRoom

    var body: some View {
        SheetFrame(title: MeetStrings.roomPeople) {
            List(room.participants) { person in
                let name = displayName(person)
                HStack(spacing: Tokens.Spacing.m) {
                    AvatarView(name: name)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(name).font(.inter(.subheadline)).lineLimit(1)
                        if person.isLocal, room.isHost {
                            Text(MeetStrings.roomHost)
                                .font(.inter(.caption))
                                .foregroundStyle(Tokens.Palette.mutedForeground)
                        }
                    }
                    Spacer()
                    Image(systemName: person.micOn ? "mic.fill" : "mic.slash.fill")
                        .foregroundStyle(person.isSpeaking ? Tokens.Status.success : Tokens.Palette.mutedForeground)
                        .accessibilityLabel(MeetStrings.roomMuted)
                        .accessibilityHidden(person.micOn)
                }
            }
            .listStyle(.plain)
            .accessibilityIdentifier("room-participants-sheet")
        }
    }
}

/// The host's waiting room: let a guest in, or not.
private struct WaitingSheet: View {
    let room: MeetingRoom
    @Environment(Toaster.self) private var toaster

    var body: some View {
        SheetFrame(title: MeetStrings.waitlistTitle) {
            List {
                if room.waiting.isEmpty {
                    Text(MeetStrings.waitlistEmpty)
                        .font(.inter(.subheadline))
                        .foregroundStyle(Tokens.Palette.mutedForeground)
                }
                ForEach(room.waiting) { guest in
                    HStack(spacing: Tokens.Spacing.m) {
                        AvatarView(name: guest.name)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(guest.name).font(.inter(.subheadline)).lineLimit(1)
                            Text(guest.email)
                                .font(.inter(.caption))
                                .foregroundStyle(Tokens.Palette.mutedForeground)
                                .lineLimit(1)
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        // Round icon buttons: the same width in every language, so the name keeps the room.
                        HStack(spacing: 8) {
                            WaitlistButton(icon: "lucide-x", label: MeetStrings.waitlistDeny, fill: .white.opacity(0.1), tint: .white) {
                                decide(guest, admit: false)
                            }
                            .accessibilityIdentifier("waitlist-deny")
                            WaitlistButton(icon: "lucide-check", label: MeetStrings.waitlistAdmit, fill: Style.accent, tint: Style.onAccent) {
                                decide(guest, admit: true)
                            }
                            .accessibilityIdentifier("waitlist-admit")
                        }
                    }
                }
            }
            .listStyle(.plain)
            .accessibilityIdentifier("waitlist")
        }
    }

    private func decide(_ guest: WaitingGuest, admit: Bool) {
        Task {
            if !(await room.decide(guest, admit: admit)) { toaster.show(MeetStrings.meetingActionFailed) }
        }
    }
}

/// Deny or admit, in the waiting room: a round icon button, its name for VoiceOver.
private struct WaitlistButton: View {
    let icon: String
    let label: String
    let fill: Color
    let tint: Color
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            RoomIcon(icon, color: tint, size: 18)
                .frame(width: 40, height: 40)
                .background(fill, in: Circle())
                .contentShape(Circle())
        }
        .buttonStyle(MeetPress(radius: 20))
        .accessibilityLabel(label)
    }
}

/// The host leaves: just them, or the meeting for everyone. The same
/// Liquid Glass sheet as the ⋮, floating in with the screen's corners.
private struct LeaveSheet: View {
    let room: MeetingRoom
    let onDone: () -> Void
    @Environment(Toaster.self) private var toaster
    @State private var height: CGFloat = 300

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text(MeetStrings.roomEndTitle)
                .font(.inter(size: 18, weight: .semibold))
                .foregroundStyle(.white)
                .padding(.horizontal, 4)
            Text(MeetStrings.roomEndMessage)
                .font(.inter(size: 14))
                .foregroundStyle(Style.onSurfaceVariant)
                .fixedSize(horizontal: false, vertical: true)
                .padding(.horizontal, 4)
                .padding(.top, 6)
            VStack(spacing: 8) {
                Button {
                    onDone()
                    room.leave(showingLeft: true)
                } label: {
                    GlassPill(title: MeetStrings.roomLeaveMeeting)
                }
                .buttonStyle(MeetPress(radius: 32))
                .accessibilityIdentifier("room-leave-confirm")
                Button {
                    onDone()
                    Task {
                        if !(await room.endForAll()) { toaster.show(MeetStrings.meetingActionFailed) }
                    }
                } label: {
                    GlassPill(title: MeetStrings.roomEndForAll, fill: Style.end, text: .white)
                }
                .buttonStyle(MeetPress(radius: 32))
                .accessibilityIdentifier("room-end-all")
            }
            .padding(.top, 20)
        }
        .padding(.horizontal, 20)
        .padding(.top, 32)
        .padding(.bottom, 24)
        .frame(maxWidth: .infinity, alignment: .leading)
        .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { height = $0 }
        .frame(maxHeight: .infinity, alignment: .top)
        .presentationDetents([.height(height)])
        .presentationDragIndicator(.visible)
    }
}
