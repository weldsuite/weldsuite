import AVFoundation
import UIKit

/// WeldMeet's own short sounds (`Resources/Sounds`), as Google Meet's: you're
/// in, you left, someone came or went, someone knocks, a chat message.
enum MeetSound: String, CaseIterable {
    case joined = "meet-joined"
    case left = "meet-left"
    case arrived = "meet-arrived"
    case departed = "meet-departed"
    case knock = "meet-knock"
    case message = "meet-message"
    case mention = "meet-mention"
}

/// Plays the meeting's sounds on the call's own route, so they reach a headset
/// or AirPods too, and never the same sound twice within `MeetLogic.soundGap`.
@MainActor
enum MeetSounds {
    private static var players: [MeetSound: AVAudioPlayer] = [:]
    private static var played: [MeetSound: Date] = [:]

    static func play(_ sound: MeetSound) {
        let now = Date()
        if let last = played[sound], now.timeIntervalSince(last) < MeetLogic.soundGap { return }
        played[sound] = now
        guard let player = player(sound) else { return }
        player.currentTime = 0
        player.play()
    }

    /// Whether a sound still plays.
    static var isPlaying: Bool { players.values.contains(where: \.isPlaying) }

    /// Waits for the last sound to play out (a second at most): leaving the
    /// call lets its audio go, and iOS stops what still plays into it.
    static func settle() async {
        for _ in 0 ..< 10 where isPlaying {
            try? await Task.sleep(for: .milliseconds(100))
        }
    }

    private static func player(_ sound: MeetSound) -> AVAudioPlayer? {
        if let player = players[sound] { return player }
        guard let url = Bundle.main.url(forResource: sound.rawValue, withExtension: "wav"),
              let player = try? AVAudioPlayer(contentsOf: url)
        else { return nil }
        player.prepareToPlay()
        players[sound] = player
        return player
    }
}

/// What WeldMeet feels like: one haptic per kind of moment, the same everywhere.
@MainActor
enum MeetFeel {
    /// A control switched: the microphone, the camera, a reaction.
    static func toggle() { UIImpactFeedbackGenerator(style: .light).impactOccurred() }
    /// One of a few chosen: a filter, a pin, a size.
    static func select() { UISelectionFeedbackGenerator().selectionChanged() }
    /// A step that weighs: joining, hanging up, someone at the door.
    static func firm() { UIImpactFeedbackGenerator(style: .medium).impactOccurred() }
    static func success() { UINotificationFeedbackGenerator().notificationOccurred(.success) }
    static func warning() { UINotificationFeedbackGenerator().notificationOccurred(.warning) }
    static func error() { UINotificationFeedbackGenerator().notificationOccurred(.error) }

    /// iOS mutes haptics while the microphone records, unless the app asks it not to.
    static func allowWhileRecording() {
        try? AVAudioSession.sharedInstance().setAllowHapticsAndSystemSoundsDuringRecording(true)
    }
}
