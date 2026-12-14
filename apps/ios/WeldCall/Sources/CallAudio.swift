import AVFoundation
import AVKit
import LiveKit
import SwiftUI

/// The phone's audio for a call the app (not CallKit) set up.
public enum CallAudio {
    /// Voice calls play on the earpiece, video calls on the speaker; a
    /// Bluetooth headset takes over either.
    public static func configure(video: Bool) {
        let session = AVAudioSession.sharedInstance()
        try? session.setCategory(
            .playAndRecord,
            mode: video ? .videoChat : .voiceChat,
            options: video ? [.allowBluetooth, .defaultToSpeaker] : [.allowBluetooth]
        )
        try? session.setActive(true)
    }

    /// The loudspeaker, or the earpiece again. A Bluetooth headset keeps the
    /// sound either way. LiveKit is told too, so it keeps the choice when it
    /// sets the audio up again.
    public static func setSpeaker(_ on: Bool) {
        AudioManager.shared.isSpeakerOutputPreferred = on
        try? AVAudioSession.sharedInstance().overrideOutputAudioPort(on ? .speaker : .none)
    }

    /// Only once out of the room: iOS stops what still plays into a session it deactivates.
    public static func release() {
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }
}

/// The system's audio route button (speaker, earpiece, AirPods and other
/// Bluetooth devices): iOS lists the routes and switches them itself.
public struct AudioRoutePicker: UIViewRepresentable {
    private let tint: UIColor

    public init(tint: UIColor = .label) {
        self.tint = tint
    }

    public func makeUIView(context: Context) -> AVRoutePickerView {
        let view = AVRoutePickerView()
        view.prioritizesVideoDevices = false
        view.tintColor = tint
        view.activeTintColor = tint
        return view
    }

    public func updateUIView(_ view: AVRoutePickerView, context: Context) {
        view.tintColor = tint
        view.activeTintColor = tint
    }
}
