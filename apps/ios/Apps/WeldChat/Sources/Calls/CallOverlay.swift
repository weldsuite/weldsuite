import SwiftUI
import WeldCall
import WeldCore
import WeldUI

/// The call over the whole app (port of the Expo app's `CallHost` and
/// `InCallRoom`): the app's own ring screen, the full-screen call, or, once
/// minimized, the bar at the top while the person moves through the app.
/// Not a screen of its own, so the call survives navigation.
struct CallOverlay: View {
    let manager: CallManager
    let onOpenChat: (_ channelID: String, _ isDirect: Bool) -> Void
    @Environment(Toaster.self) private var toaster: Toaster?

    init(manager: CallManager, onOpenChat: @escaping (_ channelID: String, _ isDirect: Bool) -> Void) {
        self.manager = manager
        self.onOpenChat = onOpenChat
    }

    var body: some View {
        // In a container, so the screens fade in and out rather than swap.
        ZStack { content }
            .animation(.easeInOut(duration: 0.25), value: manager.minimized)
            .animation(.easeInOut(duration: 0.25), value: manager.session?.callID)
            .animation(.easeInOut(duration: 0.25), value: manager.incoming == nil)
            .task(id: coversScreen) {
                guard coversScreen else { manager.coversScreen = false; return }
                // Once it has faded in over the app.
                try? await Task.sleep(for: .milliseconds(300))
                if !Task.isCancelled { manager.coversScreen = true }
            }
            .onChange(of: manager.notice) { _, notice in
                guard let notice else { return }
                toaster?.show(notice)
                manager.clearNotice()
            }
    }

    /// The full-screen call is up (not the ring screen, not the bar).
    private var coversScreen: Bool {
        manager.incoming == nil && manager.session != nil && !manager.minimized
    }

    @ViewBuilder
    private var content: some View {
        if let ring = manager.incoming {
            IncomingCallView(
                ring: ring,
                onAccept: { manager.acceptIncoming() },
                onDecline: { manager.declineIncoming() }
            )
            .transition(.opacity)
        } else if let session = manager.session {
            if manager.minimized {
                VStack(spacing: 0) {
                    MinimizedCallBar(manager: manager, session: session)
                    Spacer(minLength: 0)
                }
                .transition(.opacity)
            } else {
                InCallView(manager: manager, session: session) { openChat(session) }
                    .transition(.opacity)
            }
        }
    }

    /// The call goes on in the bar; its chat opens underneath.
    private func openChat(_ session: CallSession) {
        manager.minimize()
        onOpenChat(session.channelID, session.isDirect)
    }
}

/// The full-screen call, copied from WhatsApp's: always dark, one flat
/// colour behind; minimize and add-people at the top with
/// the name and status between them; the avatar in the middle (or the
/// cameras); and the controls on a panel at the bottom, Speaker, Video and
/// Mute over More, End and Share. Sizes and colours measured from its
/// screenshot on an iPhone 17 Pro (`InCallStyle`).
private struct InCallView: View {
    let manager: CallManager
    let session: CallSession
    let onOpenChat: () -> Void

    private typealias S = InCallStyle

    private var title: String {
        if let name = session.peerName, !name.isEmpty { return name }
        return session.callType == .video ? ChatStrings.inCallVideoCall : ChatStrings.inCallVoiceCall
    }

    /// The camera can go on once someone answered, as WhatsApp's Video does.
    private var videoReady: Bool {
        manager.roomJoined && (manager.peerJoined || !session.isDirect)
    }

    var body: some View {
        let remotes = manager.tiles.filter { !$0.isLocal }
        let local = manager.tiles.first { $0.isLocal }
        ZStack {
            S.background
                .ignoresSafeArea()
            backdrop(remotes: remotes, local: local)
                .ignoresSafeArea()
            VStack(spacing: 0) {
                header
                    .padding(.top, S.headerTop)
                stage(remotes: remotes, local: local)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                controls
            }
            .ignoresSafeArea(.container, edges: .bottom)
        }
        .environment(\.colorScheme, .dark)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("call-overlay")
    }

    /// One other camera fills the screen; before anyone answers, your own does.
    @ViewBuilder
    private func backdrop(remotes: [VideoTile], local: VideoTile?) -> some View {
        if remotes.count == 1, let remote = remotes.first {
            CallVideoView(remote.track)
        } else if remotes.isEmpty, let local {
            CallVideoView(local.track)
        }
    }

    @ViewBuilder
    private func stage(remotes: [VideoTile], local: VideoTile?) -> some View {
        ZStack(alignment: .bottomTrailing) {
            if remotes.count > 1 {
                VideoGrid(tiles: remotes)
                    .padding(.horizontal, S.panelInset)
                    .padding(.vertical, Tokens.Spacing.m)
            } else if remotes.isEmpty, local == nil {
                avatar
                    .offset(y: S.avatarDrop)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
            }
            if !remotes.isEmpty, let local {
                CallVideoView(local.track)
                    .frame(width: S.previewSize.width, height: S.previewSize.height)
                    .clipShape(RoundedRectangle(cornerRadius: S.previewRadius, style: .continuous))
                    .padding(.trailing, S.panelInset)
                    .padding(.bottom, Tokens.Spacing.m)
            }
        }
    }

    private var header: some View {
        HStack(spacing: 0) {
            HeaderButton(
                icon: "lucide-minimize-2",
                label: ChatStrings.inCallMinimize,
                identifier: "call-minimize",
                action: { manager.minimize() }
            )
            Spacer(minLength: Tokens.Spacing.s)
            // Adding people to a call isn't built yet: here for the look.
            HeaderButton(
                icon: "lucide-user-plus",
                label: ChatStrings.inCallAddPeople,
                identifier: "call-add-people",
                action: {}
            )
        }
        .padding(.horizontal, S.headerInset)
        .overlay {
            VStack(spacing: 0) {
                Text(title)
                    .font(.inter(size: 20, weight: .semibold))
                    .foregroundStyle(.white)
                Text(manager.statusText)
                    .font(.inter(size: 14.5))
                    .monospacedDigit()
                    .foregroundStyle(S.status)
                    .contentTransition(.numericText())
                    .animation(.easeInOut(duration: 0.2), value: manager.statusText)
            }
            .lineLimit(1)
            .padding(.horizontal, S.headerInset + S.headerButton + Tokens.Spacing.s)
        }
    }

    @ViewBuilder
    private var avatar: some View {
        if session.isDirect {
            ChatAvatar(name: session.peerName, url: session.peerAvatar, size: S.avatar)
        } else {
            Image("lucide-hash")
                .renderingMode(.template)
                .resizable()
                .frame(width: 80, height: 80)
                .foregroundStyle(S.status)
                .frame(width: S.avatar, height: S.avatar)
                .background(S.panel, in: AvatarShape())
                .accessibilityHidden(true)
        }
    }

    /// Two rows of three, 40 pt apart, on a panel 18 pt from the screen's edges.
    private var controls: some View {
        VStack(spacing: S.rowGap) {
            HStack(alignment: .top, spacing: S.columnGap) {
                Button(action: { manager.toggleSpeaker() }) {
                    CallControlFace(icon: "lucide-volume-2", isOn: manager.speakerEnabled)
                }
                .buttonStyle(CallControlStyle())
                .accessibilityLabel(ChatStrings.inCallSpeaker)
                .accessibilityAddTraits(manager.speakerEnabled ? .isSelected : [])
                .accessibilityIdentifier("call-speaker")
                Button(action: { manager.toggleCamera() }) {
                    CallControlFace(icon: "lucide-video", isOn: manager.cameraEnabled, isEnabled: videoReady)
                }
                .buttonStyle(CallControlStyle())
                .disabled(!videoReady)
                .accessibilityLabel(manager.cameraEnabled ? ChatStrings.inCallTurnOffCamera : ChatStrings.inCallTurnOnCamera)
                .accessibilityIdentifier("call-camera")
                Button(action: { manager.toggleMic() }) {
                    CallControlFace(icon: "lucide-mic-off", isOn: !manager.micEnabled)
                }
                .buttonStyle(CallControlStyle())
                .accessibilityLabel(manager.micEnabled ? ChatStrings.inCallTurnOffMic : ChatStrings.inCallTurnOnMic)
                .accessibilityIdentifier("call-mic")
            }
            HStack(alignment: .top, spacing: S.columnGap) {
                Menu {
                    if manager.cameraEnabled {
                        Button(action: { manager.flipCamera() }) {
                            Label { Text(ChatStrings.inCallFlipCamera) } icon: { Image("lucide-switch-camera") }
                        }
                    }
                    Button(action: onOpenChat) {
                        Label { Text(ChatStrings.inCallBackToChat) } icon: { Image("lucide-message-circle") }
                    }
                } label: {
                    CallControlFace(icon: "lucide-ellipsis")
                }
                .accessibilityLabel(ChatStrings.inCallMoreOptions)
                .accessibilityIdentifier("call-more")
                Button(action: { manager.hangUp() }) {
                    CallControlFace(icon: "lucide-phone-filled", isEnd: true, iconSize: InCallStyle.endIcon, rotation: .degrees(135))
                }
                .buttonStyle(CallControlStyle())
                .accessibilityLabel(ChatStrings.inCallLeaveCall)
                .accessibilityIdentifier("call-leave")
                // Screen sharing isn't built on iOS: dimmed, as WhatsApp dims it while it can't.
                Button(action: {}) {
                    CallControlFace(icon: "lucide-screen-share", isEnabled: false)
                }
                .buttonStyle(CallControlStyle())
                .disabled(true)
                .accessibilityLabel(ChatStrings.inCallShare)
                .accessibilityIdentifier("call-share")
            }
        }
        .padding(.top, S.panelTop)
        .padding(.bottom, S.panelBottom)
        .frame(maxWidth: .infinity)
        .background(S.panel, in: RoundedRectangle(cornerRadius: S.panelRadius, style: .continuous))
        .padding(.horizontal, S.panelInset)
        .padding(.bottom, S.panelInset)
    }
}

/// The full-screen call's colours and sizes, measured from WhatsApp's call
/// screen on an iPhone 17 Pro (402 × 874 pt).
enum InCallStyle {
    static let background = Color(hex: 0x0A0A0A)
    static let status = Color(hex: 0x7D7D7D)
    static let panel = Color(hex: 0x212121)
    /// A control's circle, darker than the panel it sits on, with a lighter rim.
    static let button = Color(hex: 0x141414)
    static let buttonRim = Color.white.opacity(0.12)
    /// The icon of a control that can't be used now.
    static let dimmed = Color(hex: 0x555555)
    static let end = Color(hex: 0xD0002F)
    static let endRim = Color.white.opacity(0.4)
    static let headerRim = Color.white.opacity(0.1)

    /// The top row: 48 pt circles 16 pt from the sides, 16 pt under the status bar.
    static let headerButton: CGFloat = 48
    /// Lucide icons, sized so their strokes cover what WhatsApp's glyphs do.
    static let headerIcon: CGFloat = 20
    static let icon: CGFloat = 27
    /// End's handset, filled (Lucide's phone with its outline filled in).
    static let endIcon: CGFloat = 21
    static let headerInset: CGFloat = 16
    static let headerTop: CGFloat = 16
    static let avatar: CGFloat = 200
    /// The avatar sits a little under the middle of the space it has.
    static let avatarDrop: CGFloat = 4
    /// The panel: 18 pt from the sides and the bottom, its corners the screen's less 18.
    static let panelInset: CGFloat = 18
    static let panelRadius: CGFloat = 44
    static let panelTop: CGFloat = 24
    static let panelBottom: CGFloat = 24
    static let control: CGFloat = 72
    static let columnGap: CGFloat = 40
    static let rowGap: CGFloat = 24
    static let previewSize = CGSize(width: 104, height: 150)
    static let previewRadius: CGFloat = 16
}

/// A 48 pt circle at the top of the call: clear, with a faint rim.
private struct HeaderButton: View {
    let icon: String
    let label: String
    let identifier: String
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Image(icon)
                .renderingMode(.template)
                .resizable()
                .frame(width: InCallStyle.headerIcon, height: InCallStyle.headerIcon)
                .foregroundStyle(.white)
                .frame(width: InCallStyle.headerButton, height: InCallStyle.headerButton)
                .background(InCallStyle.background, in: Circle())
                .overlay(Circle().strokeBorder(InCallStyle.headerRim, lineWidth: 1))
                .contentShape(Circle())
        }
        .buttonStyle(CallControlStyle())
        .accessibilityLabel(label)
        .accessibilityIdentifier(identifier)
    }
}

/// One control: a 72 pt circle. Dark with a white icon,
/// white with a dark icon while it's on (Speaker, Video, Mute), red for End.
private struct CallControlFace: View {
    /// A Lucide icon from the asset catalog.
    let icon: String
    var isOn = false
    var isEnabled = true
    var isEnd = false
    var iconSize = InCallStyle.icon
    /// End turns the phone on its side, as a hung-up handset.
    var rotation: Angle = .zero

    private var fill: Color {
        if isEnd { return InCallStyle.end }
        return isOn ? .white : InCallStyle.button
    }

    private var rim: Color {
        if isEnd { return InCallStyle.endRim }
        return isOn ? .clear : InCallStyle.buttonRim
    }

    private var glyph: Color {
        if isOn { return InCallStyle.button }
        return isEnabled ? .white : InCallStyle.dimmed
    }

    var body: some View {
        Image(icon)
            .renderingMode(.template)
            .resizable()
            .frame(width: iconSize, height: iconSize)
            .rotationEffect(rotation)
            .foregroundStyle(glyph)
            .frame(width: InCallStyle.control, height: InCallStyle.control)
            .background(fill, in: Circle())
            .overlay(Circle().strokeBorder(rim, lineWidth: 1))
            .animation(.easeInOut(duration: 0.18), value: isOn)
            .animation(.easeInOut(duration: 0.18), value: isEnabled)
            .contentShape(Circle())
    }
}

/// Pressed, a control fades a little, as iOS's own buttons do.
private struct CallControlStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .opacity(configuration.isPressed ? 0.6 : 1)
            .animation(.easeOut(duration: 0.12), value: configuration.isPressed)
    }
}

/// The other people's cameras: one fills the stage, more share it in two columns.
private struct VideoGrid: View {
    let tiles: [VideoTile]

    var body: some View {
        GeometryReader { proxy in
            let columns = tiles.count > 2 ? 2 : 1
            let rows = (tiles.count + columns - 1) / columns
            let spacing = Tokens.Spacing.s
            let height = max(80, (proxy.size.height - spacing * CGFloat(rows - 1)) / CGFloat(max(rows, 1)))
            LazyVGrid(
                columns: Array(repeating: GridItem(.flexible(), spacing: spacing), count: columns),
                spacing: spacing
            ) {
                ForEach(tiles) { tile in
                    CallVideoView(tile.track)
                        .frame(height: height)
                        .frame(maxWidth: .infinity)
                        .clipShape(RoundedRectangle(cornerRadius: Tokens.Radius.medium))
                        .accessibilityLabel(tile.name ?? "")
                }
            }
        }
    }
}

/// The call screens' colours: the minimized call's band, copied from
/// WhatsApp's (measured on an iPhone 17 Pro), and the ring's Decline and
/// Accept (`bg-red-600`, `bg-green-600`).
enum CallStyle {
    /// The band over the app while the call is minimized.
    static let band = Color(hex: 0x242625)
    static let bandText = Color(hex: 0x6DEE83)
    static let bandButton = Color(hex: 0x0F0F0F)
    static let bandButtonRim = Color.white.opacity(0.12)
    static let bandEnd = Color(hex: 0xE80038)
    /// The app sits this far under the status bar while the band shows,
    /// its top corners rounded, its content as far again from its top.
    static let bandDrop: CGFloat = 60
    static let cardRadius: CGFloat = 30
    static let cardInset: CGFloat = 19
    static let decline = Color(hex: 0xDC2626)
    static let accept = Color(hex: 0x16A34A)
}

/// The call while it is minimized, as WhatsApp's: a dark band over the app
/// (which moves down under it, `ContentView`), mute on the left, a green
/// phone with the name and status in the middle, the red hang-up on the
/// right. Tapping the middle brings the call back.
private struct MinimizedCallBar: View {
    let manager: CallManager
    let session: CallSession

    private var title: String {
        if let name = session.peerName, !name.isEmpty {
            return ChatStrings.callBarTitle(name: name, status: manager.statusText)
        }
        return manager.statusText
    }

    var body: some View {
        let muted = !manager.micEnabled
        HStack(spacing: Tokens.Spacing.s) {
            Button(action: { manager.toggleMic() }) {
                Image("lucide-mic-off")
                    .renderingMode(.template)
                    .resizable()
                    .frame(width: 19, height: 19)
                    .foregroundStyle(muted ? CallStyle.bandButton : .white)
                    .frame(width: 40, height: 40)
                    .background(muted ? .white : CallStyle.bandButton, in: Circle())
                    .overlay(Circle().strokeBorder(muted ? .clear : CallStyle.bandButtonRim, lineWidth: 1))
                    .animation(.easeInOut(duration: 0.18), value: muted)
            }
            .buttonStyle(CallControlStyle())
            .accessibilityLabel(muted ? ChatStrings.callUnmute : ChatStrings.callMute)
            .accessibilityIdentifier("call-bar-mute")
            Button(action: { manager.expand() }) {
                HStack(spacing: 6) {
                    Image("lucide-phone-filled")
                        .renderingMode(.template)
                        .resizable()
                        .frame(width: 14, height: 14)
                    Text(title)
                        .font(.inter(size: 14.5, weight: .semibold))
                        .monospacedDigit()
                        .lineLimit(1)
                }
                .foregroundStyle(CallStyle.bandText)
                .frame(maxWidth: .infinity, minHeight: 40)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel(ChatStrings.callReturnToCall)
            .accessibilityIdentifier("call-bar")
            Button(action: { manager.hangUp() }) {
                Image("lucide-phone-filled")
                    .renderingMode(.template)
                    .resizable()
                    .frame(width: 16, height: 16)
                    .rotationEffect(.degrees(135))
                    .foregroundStyle(.white)
                    .frame(width: 40, height: 40)
                    .background(CallStyle.bandEnd, in: Circle())
            }
            .buttonStyle(CallControlStyle())
            .accessibilityLabel(ChatStrings.callEndCall)
            .accessibilityIdentifier("call-bar-end")
        }
        .padding(.horizontal, Tokens.Spacing.l)
        .padding(.top, Tokens.Spacing.s)
    }
}

/// Cross-fades the whole screen into its next layout: a picture of the screen
/// as it is goes over it and fades away while the app lays out anew under it.
/// So the app doesn't slide back up when a minimized call ends.
@MainActor
enum ScreenCrossfade {
    static func run(duration: TimeInterval = 0.25) {
        let windows = UIApplication.shared.connectedScenes
            .compactMap { $0 as? UIWindowScene }
            .flatMap(\.windows)
        guard let window = windows.first(where: \.isKeyWindow),
              let picture = window.snapshotView(afterScreenUpdates: false) else { return }
        picture.isUserInteractionEnabled = false
        window.addSubview(picture)
        UIView.animate(withDuration: duration, delay: 0, options: .curveEaseInOut) {
            picture.alpha = 0
        } completion: { _ in
            picture.removeFromSuperview()
        }
    }
}

/// White status bar text over the call's dark screens, whatever the app's
/// appearance: a see-through window over the app whose controller only asks
/// for light content. Touches go through it to the app.
@MainActor
enum CallStatusBar {
    private static var window: UIWindow?

    static func setLight(_ light: Bool) {
        guard light else {
            window?.isHidden = true
            window = nil
            return
        }
        let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        guard window == nil, let scene = scenes.first(where: { $0.activationState == .foregroundActive }) ?? scenes.first else { return }
        let overlay = PassThroughWindow(windowScene: scene)
        overlay.windowLevel = .normal + 1
        overlay.backgroundColor = .clear
        overlay.rootViewController = LightStatusBarController()
        overlay.isHidden = false
        window = overlay
    }

    private final class PassThroughWindow: UIWindow {
        override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? { nil }
    }

    private final class LightStatusBarController: UIViewController {
        override var preferredStatusBarStyle: UIStatusBarStyle { .lightContent }

        override func loadView() {
            view = UIView()
            view.backgroundColor = .clear
            view.isUserInteractionEnabled = false
            view.accessibilityElementsHidden = true
        }
    }
}
