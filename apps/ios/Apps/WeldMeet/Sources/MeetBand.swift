import SwiftUI
import UIKit
import WeldCore
import WeldUI

// The meeting while it is minimized, as WeldChat's minimized call
// (Apps/WeldChat/Sources/Calls/CallOverlay.swift): a dark band at the top
// of the screen, the app moved down under it with its top corners rounded.

/// The band's colours and measurements, the same as WeldChat's `CallStyle`.
enum MeetBandStyle {
    /// The band over the app while the meeting is minimized.
    static let band = Color(light: 0x242625, dark: 0x242625)
    static let text = Color(light: 0x6DEE83, dark: 0x6DEE83)
    static let button = Color(light: 0x0F0F0F, dark: 0x0F0F0F)
    static let buttonRim = Color.white.opacity(0.12)
    static let end = Color(light: 0xE80038, dark: 0xE80038)
    /// The app sits this far under the status bar while the band shows,
    /// its top corners rounded, its content as far again from its top.
    static let drop: CGFloat = 60
    static let cardRadius: CGFloat = 30
    static let cardInset: CGFloat = 19
}

/// The band's contents: mute on the left, the green video icon with the
/// meeting's name and how long you've been in it in the middle, the red
/// hang-up on the right. Tapping the middle brings the meeting back.
struct MinimizedMeetingBar: View {
    let room: MeetingRoom
    let onOpen: () -> Void

    var body: some View {
        let muted = !room.micOn
        HStack(spacing: Tokens.Spacing.s) {
            Button(action: { room.toggleMic() }) {
                Image("lucide-mic-off")
                    .renderingMode(.template)
                    .resizable()
                    .frame(width: 19, height: 19)
                    .foregroundStyle(muted ? MeetBandStyle.button : .white)
                    .frame(width: 40, height: 40)
                    .background(muted ? .white : MeetBandStyle.button, in: Circle())
                    .overlay(Circle().strokeBorder(muted ? .clear : MeetBandStyle.buttonRim, lineWidth: 1))
                    .animation(.easeInOut(duration: 0.18), value: muted)
            }
            .buttonStyle(BandControlStyle())
            .accessibilityLabel(muted ? MeetStrings.roomUnmute : MeetStrings.roomMute)
            .accessibilityIdentifier("room-bar-mute")
            Button(action: onOpen) {
                HStack(spacing: 6) {
                    Image("lucide-video")
                        .renderingMode(.template)
                        .resizable()
                        .frame(width: 14, height: 14)
                    TimelineView(.periodic(from: .now, by: 1)) { context in
                        Text(title(at: context.date))
                            .font(.inter(size: 14.5, weight: .semibold))
                            .monospacedDigit()
                            .lineLimit(1)
                    }
                }
                .foregroundStyle(MeetBandStyle.text)
                .frame(maxWidth: .infinity, minHeight: 40)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel(MeetStrings.roomBackToMeeting)
            .accessibilityIdentifier("room-return")
            Button(action: { room.leave() }) {
                Image("lucide-phone-filled")
                    .renderingMode(.template)
                    .resizable()
                    .frame(width: 16, height: 16)
                    .rotationEffect(.degrees(135))
                    .foregroundStyle(.white)
                    .frame(width: 40, height: 40)
                    .background(MeetBandStyle.end, in: Circle())
            }
            .buttonStyle(BandControlStyle())
            .accessibilityLabel(MeetStrings.roomLeave)
            .accessibilityIdentifier("room-bar-leave")
        }
        .padding(.horizontal, Tokens.Spacing.l)
        .padding(.top, Tokens.Spacing.s)
    }

    /// The meeting's name and, once in, how long: "Stand-up - 12:04".
    private func title(at now: Date) -> String {
        let name = room.title.isEmpty ? MeetStrings.listUntitled : room.title
        guard let joined = room.joinedAt else { return name }
        let seconds = max(0, Int(now.timeIntervalSince(joined)))
        let pattern: Duration.TimeFormatStyle.Pattern = seconds >= 3600 ? .hourMinuteSecond : .minuteSecond
        return MeetStrings.roomBarTitle(name: name, status: Duration.seconds(seconds).formatted(.time(pattern: pattern)))
    }
}

private struct BandControlStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .opacity(configuration.isPressed ? 0.6 : 1)
            .animation(.easeOut(duration: 0.12), value: configuration.isPressed)
    }
}

/// Cross-fades the whole screen into its next layout: a picture of the screen
/// as it is goes over it and fades away while the app lays out anew under it.
/// So the app doesn't slide back up when a minimized meeting ends.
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

/// White status bar text over the band, whatever the app's appearance: a
/// see-through window over the app whose controller only asks for light
/// content. Touches go through it to the app.
@MainActor
enum BandStatusBar {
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
