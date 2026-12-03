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

/// One LiveKit room (ADR CHAT-008, MEET-007): joined with the server's
/// token, the phone's microphone and camera published into it, and what the
/// others send. Shared by WeldChat's calls and WeldMeet's meetings; what
/// rings and each app's call screens stay in the app. The owner follows the
/// room by reading it (four times a second in both apps).
@MainActor
public final class CallRoom {
    public let room = Room()

    public init() {}

    public func connect(url: String, token: String) async throws {
        try await room.connect(url: url, token: token)
    }

    public func disconnect() async {
        await room.disconnect()
    }

    /// The connection dropped and LiveKit is bringing it back.
    public var isReconnecting: Bool { room.connectionState == .reconnecting }

    /// Out of the room: left, removed, or the connection is gone for good.
    public var isDisconnected: Bool { room.connectionState == .disconnected }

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
