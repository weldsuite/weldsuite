import AVFoundation
import AVKit
import LiveKit
import SwiftUI
import UIKit

/// The phone's audio for a call the app (not CallKit) set up.
public enum CallAudio {
    /// The person's choice of loudspeaker or earpiece; nil while the session's own default applies.
    @MainActor private static var speaker: Bool?

    /// Voice calls play on the earpiece, video calls on the speaker; a
    /// Bluetooth headset takes over either.
    @MainActor
    public static func configure(video: Bool) {
        let session = AVAudioSession.sharedInstance()
        try? session.setCategory(
            .playAndRecord,
            mode: video ? .videoChat : .voiceChat,
            options: video ? [.allowBluetooth, .defaultToSpeaker] : [.allowBluetooth]
        )
        // A phone that only rings (as a banner) leaves the call's sound and
        // microphone alone; only answering it takes them.
        try? session.setPrefersNoInterruptionsFromSystemAlerts(true)
        try? session.setActive(true)
    }

    /// The loudspeaker, or the earpiece again. A Bluetooth headset keeps the
    /// sound either way. LiveKit is told too, so it keeps the choice when it
    /// sets the audio up again.
    @MainActor
    public static func setSpeaker(_ on: Bool) {
        speaker = on
        AudioManager.shared.isSpeakerOutputPreferred = on
        try? AVAudioSession.sharedInstance().overrideOutputAudioPort(on ? .speaker : .none)
    }

    /// The sound comes out of the earpiece: the phone is held to the ear.
    public static var isOnEarpiece: Bool {
        AVAudioSession.sharedInstance().currentRoute.outputs.contains { $0.portType == .builtInReceiver }
    }

    /// Take the audio back after a phone call took it: the session active
    /// again, and the engine that plays and records started anew. False while
    /// iOS refuses: the phone call still runs, or the app is in the background.
    @MainActor
    static func resume() -> Bool {
        do {
            try AVAudioSession.sharedInstance().setActive(true)
        } catch {
            return false
        }
        try? AudioManager.shared.setEngineAvailability(.none)
        try? AudioManager.shared.setEngineAvailability(.default)
        if let speaker { setSpeaker(speaker) }
        return true
    }

    /// Only once out of the room: iOS stops what still plays into a session it deactivates.
    @MainActor
    public static func release() {
        speaker = nil
        try? AVAudioSession.sharedInstance().setPrefersNoInterruptionsFromSystemAlerts(false)
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }
}

/// Brings a call's sound and microphone back after a phone call (or Siri, or
/// an alarm) interrupted them. iOS doesn't always say that an interruption
/// ended, and refuses the audio to an app in the background, so it is asked
/// for again when the app comes to the front.
@MainActor
final class InterruptionWatch {
    private var observers: [NSObjectProtocol] = []
    private var interrupted = false

    func start() {
        guard observers.isEmpty else { return }
        let center = NotificationCenter.default
        observers = [
            center.addObserver(forName: AVAudioSession.interruptionNotification, object: nil, queue: .main) { [weak self] note in
                let raw = note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt
                let began = raw == AVAudioSession.InterruptionType.began.rawValue
                MainActor.assumeIsolated { self?.changed(began: began) }
            },
            center.addObserver(forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main) { [weak self] _ in
                MainActor.assumeIsolated { self?.resume() }
            },
        ]
    }

    func stop() {
        observers.forEach { NotificationCenter.default.removeObserver($0) }
        observers = []
        interrupted = false
    }

    private func changed(began: Bool) {
        if began { interrupted = true } else { resume() }
    }

    private func resume() {
        guard interrupted, CallAudio.resume() else { return }
        interrupted = false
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
