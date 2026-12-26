import Foundation
import LiveKit

/// A camera in the call, the person's own included.
public struct VideoTile: Identifiable {
    public let id: ObjectIdentifier
    public let name: String?
    public let track: VideoTrack
    public let isLocal: Bool

    public init(id: ObjectIdentifier, name: String?, track: VideoTrack, isLocal: Bool) {
        self.id = id
        self.name = name
        self.track = track
        self.isLocal = isLocal
    }
}

/// Someone in the room, as the call screens draw them.
public struct CallParticipant: Identifiable {
    /// Stable while they stay in the room.
    public let id: ObjectIdentifier
    /// Who they are to the server: the WeldSuite user id (`custom_participant_id`).
    public let identity: String?
    public let name: String?
    public let isLocal: Bool
    public let isSpeaking: Bool
    public let micOn: Bool
    /// Their camera, when it's on.
    public let camera: VideoTrack?
    /// The screen they share, when they do.
    public let screen: VideoTrack?
}

/// What a call does after its connection is gone: LiveKit restores a short
/// drop itself, and gives up after a while.
public enum CallRecovery {
    /// The waits before each attempt to get back in: at once, then backing off
    /// to every 15 seconds, for about five minutes. A phone call can take the
    /// mobile network away for as long as it lasts.
    public static let rejoinDelays: [Duration] =
        [.zero, .seconds(1), .seconds(2), .seconds(4), .seconds(8)] + Array(repeating: .seconds(15), count: 20)

    /// Whether a room left with this error was only lost (no network, the app
    /// asleep), so the call goes on and can be joined again. Not when this
    /// phone left, someone removed it, or the room was closed.
    static func isLost(_ type: LiveKitErrorType) -> Bool {
        switch type {
        case .cancelled, .duplicateIdentity, .participantRemoved, .roomDeleted: return false
        default: return true
        }
    }

    /// Whether the server's refusal to join again is final: the call ended or
    /// this person may not come back. No answer, a server error and a rate
    /// limit pass.
    public static func isFinal(status: Int?) -> Bool {
        guard let status else { return false }
        return (400 ..< 500).contains(status) && status != 408 && status != 429
    }
}

/// One LiveKit room (ADR CHAT-008, MEET-007): joined with the server's
/// token, the phone's microphone and camera published into it, and what the
/// others send. Shared by WeldChat's calls and WeldMeet's meetings; what
/// rings and each app's call screens stay in the app. The owner follows the
/// room by reading it (four times a second in both apps).
@MainActor
public final class CallRoom {
    public let room = Room()
    private let inbox = BroadcastInbox()
    private let interruptions = InterruptionWatch()

    public init() {
        room.add(delegate: inbox)
    }

    /// The topic of the meeting's broadcast messages, as the web's
    /// `broadcastMessage` (weldmeet-ui's LiveKit client): hand raises, host
    /// controls, the meeting tools, reactions.
    public static let broadcastTopic = "weldsuite.broadcast"

    /// A message to everyone in the room on the broadcast topic, as the web
    /// sends them: `{ type, payload, timestamp }`.
    public func broadcast(type: String, payload: [String: String]) async {
        let body: [String: Any] = ["type": type, "payload": payload, "timestamp": Int(Date().timeIntervalSince1970 * 1000)]
        guard let data = try? JSONSerialization.data(withJSONObject: body) else { return }
        try? await room.localParticipant.publish(data: data, options: DataPublishOptions(topic: Self.broadcastTopic, reliable: true))
    }

    /// The broadcast messages that came in since the last call, oldest first.
    public func takeBroadcasts() -> [CallBroadcast] {
        inbox.take()
    }

    public func connect(url: String, token: String) async throws {
        try await room.connect(url: url, token: token)
        interruptions.start()
    }

    public func disconnect() async {
        interruptions.stop()
        await room.disconnect()
    }

    /// The connection dropped and LiveKit is bringing it back.
    public var isReconnecting: Bool { room.connectionState == .reconnecting }

    /// Out of the room: left, removed, or the connection is gone for good.
    public var isDisconnected: Bool { room.connectionState == .disconnected }

    /// Out of the room because the connection was lost, while the call goes on: it can be joined again.
    public var isLost: Bool {
        guard isDisconnected, let error = room.disconnectError else { return false }
        return CallRecovery.isLost(error.type)
    }

    /// Someone else is in the room.
    public var hasOthers: Bool { !room.remoteParticipants.isEmpty }

    public func setMicrophone(enabled: Bool) async {
        _ = try? await room.localParticipant.setMicrophone(enabled: enabled)
    }

    public func setCamera(enabled: Bool) async {
        _ = try? await room.localParticipant.setCamera(enabled: enabled)
    }

    /// The front camera to the back one, and back.
    public func flipCamera() async {
        guard let track = room.localParticipant.firstCameraVideoTrack as? LocalVideoTrack,
              let capturer = track.capturer as? CameraCapturer
        else { return }
        _ = try? await capturer.switchCameraPosition()
    }

    /// The others' cameras, then the phone's own while [includeLocal].
    public func tiles(includeLocal: Bool) -> [VideoTile] {
        var tiles: [VideoTile] = []
        for participant in room.remoteParticipants.values {
            if let track = participant.firstCameraVideoTrack {
                tiles.append(VideoTile(id: ObjectIdentifier(participant), name: participant.name, track: track, isLocal: false))
            }
        }
        if includeLocal, let track = room.localParticipant.firstCameraVideoTrack {
            tiles.append(VideoTile(id: ObjectIdentifier(room.localParticipant), name: nil, track: track, isLocal: true))
        }
        return tiles
    }

    /// Everyone in the room: the phone first, then the others by name.
    public func participants() -> [CallParticipant] {
        let others = room.remoteParticipants.values.sorted { ($0.name ?? "") < ($1.name ?? "") }
        return [describe(room.localParticipant, isLocal: true)] + others.map { describe($0, isLocal: false) }
    }

    /// Who is speaking now, loudest first.
    public func activeSpeakers() -> [ObjectIdentifier] {
        room.activeSpeakers.map { ObjectIdentifier($0) }
    }

    private func describe(_ participant: Participant, isLocal: Bool) -> CallParticipant {
        let name = participant.name.flatMap { $0.isEmpty ? nil : $0 }
        return CallParticipant(
            id: ObjectIdentifier(participant),
            identity: participant.identity?.stringValue,
            name: name,
            isLocal: isLocal,
            isSpeaking: participant.isSpeaking,
            micOn: participant.isMicrophoneEnabled(),
            camera: participant.isCameraEnabled() ? participant.firstCameraVideoTrack : nil,
            screen: participant.isScreenShareEnabled() ? participant.firstScreenShareVideoTrack : nil
        )
    }
}

/// A message someone sent on the room's broadcast topic.
public struct CallBroadcast: Sendable {
    /// The sender's LiveKit identity.
    public let identity: String?
    public let type: String
    /// The payload's text values.
    public let payload: [String: String]
}

/// Keeps the broadcast messages LiveKit delivers (off the main thread)
/// until the owner reads them on its next look at the room.
private final class BroadcastInbox: RoomDelegate, @unchecked Sendable {
    private let lock = NSLock()
    private var messages: [CallBroadcast] = []

    func take() -> [CallBroadcast] {
        lock.lock()
        defer { lock.unlock() }
        let taken = messages
        messages = []
        return taken
    }

    func room(_ room: Room, participant: RemoteParticipant?, didReceiveData data: Data, forTopic topic: String, encryptionType: EncryptionType) {
        guard topic == CallRoom.broadcastTopic,
              let body = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let type = body["type"] as? String
        else { return }
        let payload = (body["payload"] as? [String: Any] ?? [:]).compactMapValues { $0 as? String }
        let message = CallBroadcast(identity: participant?.identity?.stringValue, type: type, payload: payload)
        lock.lock()
        // A room nobody reads for a while keeps only the latest.
        if messages.count > 50 { messages.removeFirst() }
        messages.append(message)
        lock.unlock()
    }
}
