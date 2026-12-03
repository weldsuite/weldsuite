import AVFoundation
import Foundation
import Observation
import UIKit
import WeldCall
import WeldCore

enum RoomPhase: Equatable {
    case idle, joining, waitingForHost, inRoom, ended, failed
}

enum RoomProblem: Equatable {
    case unjoinable, locked, failed
}

/// The meeting the person is in (ADR MEET-007): joining its session over
/// `/api/meeting-sessions`, the LiveKit room (WeldCall's `CallRoom`), the
/// meeting chat and, for the host, the waiting room. One per app, so a
/// meeting keeps going while the person moves through the app or leaves it
/// (the `audio` background mode keeps it playing). The Android app has the
/// same in `room/MeetingRoom.kt`.
@MainActor
@Observable
final class MeetingRoom {
    private(set) var phase: RoomPhase = .idle
    private(set) var meetingID: String?
    private(set) var sessionID: String?
    private(set) var title = ""
    private(set) var joinCode: String?
    private(set) var isHost = false
    private(set) var audioOnly = false
    private(set) var waitingRoom = false
    private(set) var problem: RoomProblem?
    private(set) var reconnecting = false
    private(set) var micOn = true
    private(set) var cameraOn = false
    private(set) var micDenied = false
    private(set) var cameraDenied = false
    private(set) var participants: [CallParticipant] = []
    private(set) var recentSpeakers: [ObjectIdentifier] = []
    /// When the room was joined, for its clock.
    private(set) var joinedAt: Date?
    private(set) var messages: [ChatMessage] = []
    private(set) var unread = 0
    private(set) var waiting: [WaitingGuest] = []

    /// Joining, waiting for the host, or in the room.
    var inMeeting: Bool { phase == .joining || phase == .waitingForHost || phase == .inRoom }

    /// Whoever shares their screen (the first, when more do).
    var sharer: CallParticipant? { participants.first { $0.screen != nil } }

    /// The workspace the meeting belongs to: another one leaves it.
    @ObservationIgnored private(set) var workspaceID: String?

    @ObservationIgnored private let env: AppEnvironment
    @ObservationIgnored private let store: MeetStore
    @ObservationIgnored private let liveKit: LiveKitServer
    @ObservationIgnored private var room: CallRoom?
    @ObservationIgnored private var tasks: [Task<Void, Never>] = []
    @ObservationIgnored private var chatOpen = false
    /// Bumped whenever the room is torn down: a step of an older join stops there.
    @ObservationIgnored private var generation = 0
    @ObservationIgnored private var signature: [ParticipantSignature] = []

    /// What a participant's tile shows, to redraw only when it changes.
    private struct ParticipantSignature: Equatable {
        let id: ObjectIdentifier
        let name: String?
        let speaking: Bool
        let micOn: Bool
        let camera: ObjectIdentifier?
        let screen: ObjectIdentifier?
    }

    init(env: AppEnvironment, store: MeetStore) {
        self.env = env
        self.store = store
        liveKit = LiveKitServer(serverURL: env.serverURL)
    }

    /// Join `meetingID` as `userID`, unless already in it.
    func enter(meetingID: String, userID: String) {
        if self.meetingID == meetingID, inMeeting { return }
        // One meeting at a time: out of the other first.
        if inMeeting { leave() } else { reset() }
        phase = .joining
        self.meetingID = meetingID
        workspaceID = env.session?.activeWorkspaceID
        run { [self] generation in
            let meeting = try await store.meeting(meetingID)
            guard live(generation) else { return }
            describe(meeting, userID: userID)
            guard let url = await liveKit.url() else {
                if live(generation) { fail(.unjoinable) }
                return
            }
            let joined = try await store.join(meetingID)
            guard live(generation) else { return }
            switch joined {
            case let .joined(sessionID, token):
                try await connect(url: url, sessionID: sessionID, token: token, generation: generation)
            case let .waitingForHost(sessionID):
                try await waitForHost(url: url, meetingID: meetingID, sessionID: sessionID, generation: generation)
            }
        }
    }

    /// Into the room of a meeting just started with "Start a meeting now".
    func enterInstant(_ started: InstantMeeting, title: String, userID: String) {
        if inMeeting { leave() } else { reset() }
        phase = .joining
        meetingID = started.meetingID
        sessionID = started.sessionID
        self.title = title
        joinCode = started.joinCode
        isHost = true
        workspaceID = env.session?.activeWorkspaceID
        run { [self] generation in
            guard let url = await liveKit.url() else {
                if live(generation) { fail(.unjoinable) }
                return
            }
            try await connect(url: url, sessionID: started.sessionID, token: started.token, generation: generation)
            // The rest of what the room shows (the waiting room setting).
            if let meeting = try? await store.meeting(started.meetingID), live(generation) {
                describe(meeting, userID: userID)
            }
        }
    }

    private func describe(_ meeting: Meeting, userID: String) {
        title = meeting.title
        joinCode = meeting.joinCode
        isHost = meeting.isOrganizer(userID)
        audioOnly = meeting.audioOnly
        waitingRoom = meeting.waitingRoom
    }

    /// Asks again every few seconds until the host is in. When the session
    /// waited on is gone (400 "Session has ended", 404), it joins the
    /// meeting's current session instead; a refusal (403 locked) ends the
    /// wait through `run`. A network failure or a server error (5xx) only
    /// skips a round.
    private func waitForHost(url: String, meetingID: String, sessionID: String, generation: Int) async throws {
        phase = .waitingForHost
        self.sessionID = sessionID
        var waitingOn = sessionID
        while !Task.isCancelled, live(generation), phase == .waitingForHost {
            try? await Task.sleep(for: MeetLogic.waitingPoll)
            guard live(generation), phase == .waitingForHost else { return }
            let joined: JoinResult?
            do {
                joined = try await store.joinSession(waitingOn)
            } catch let error as APIError where MeetLogic.isPassing(status: error.status) {
                joined = nil
            } catch let error as APIError where error.status == 400 || error.status == 404 {
                do {
                    joined = try await store.join(meetingID)
                } catch let again as APIError where MeetLogic.isPassing(status: again.status) {
                    joined = nil
                }
            }
            guard live(generation), phase == .waitingForHost else { return }
            switch joined {
            case let .joined(session, token)?:
                try await connect(url: url, sessionID: session, token: token, generation: generation)
                return
            case let .waitingForHost(session)?:
                if session != waitingOn {
                    waitingOn = session
                    self.sessionID = session
                }
            case nil:
                break
            }
        }
    }

    private func connect(url: String, sessionID: String, token: String, generation: Int) async throws {
        let current = CallRoom()
        room = current
        self.sessionID = sessionID
        // A meeting plays on the speaker until a headset (or the earpiece) is chosen.
        CallAudio.configure(video: true)
        try await current.connect(url: url, token: token)
        guard live(generation) else { return }
        let mic = await Self.allowMicrophone()
        var camera = false
        if !audioOnly { camera = await Self.allowCamera() }
        guard live(generation) else { return }
        if mic { await current.setMicrophone(enabled: true) }
        if camera { await current.setCamera(enabled: true) }
        guard live(generation) else { return }
        phase = .inRoom
        joinedAt = Date()
        micOn = mic
        cameraOn = camera
        micDenied = !mic
        cameraDenied = !audioOnly && !camera
        UIApplication.shared.isIdleTimerDisabled = true
        refresh()
        follow(current, generation: generation)
        poll(generation: generation)
    }

    /// Who's in the room and who's speaking, four times a second; a room that's gone ends the meeting here.
    private func follow(_ current: CallRoom, generation: Int) {
        tasks.append(Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(for: .milliseconds(250))
                guard let self, self.live(generation), self.room === current else { return }
                let isReconnecting = current.isReconnecting
                if self.reconnecting != isReconnecting { self.reconnecting = isReconnecting }
                // The host ended the meeting, or the server removed this person.
                if current.isDisconnected, self.phase == .inRoom {
                    self.finish(.ended)
                    return
                }
                self.refresh()
            }
        })
    }

    private func refresh() {
        guard let room else { return }
        let people = room.participants()
        let speakers = MeetLogic.rememberSpeakers(recentSpeakers, speaking: people.filter(\.isSpeaking).map(\.id))
        if speakers != recentSpeakers { recentSpeakers = speakers }
        let next = people.map { person in
            ParticipantSignature(
                id: person.id,
                name: person.name,
                speaking: person.isSpeaking,
                micOn: person.micOn,
                camera: person.camera.map { ObjectIdentifier($0 as AnyObject) },
                screen: person.screen.map { ObjectIdentifier($0 as AnyObject) }
            )
        }
        guard next != signature else { return }
        signature = next
        participants = people
    }

    /// The chat and, for the host of a meeting with a waiting room, who's waiting.
    private func poll(generation: Int) {
        tasks.append(Task { [weak self] in
            while !Task.isCancelled {
                guard let self, self.live(generation), self.phase == .inRoom else { return }
                if let meetingID = self.meetingID, let incoming = try? await self.store.messages(meetingID), self.live(generation) {
                    self.take(incoming)
                }
                if self.isHost, self.waitingRoom, let sessionID = self.sessionID,
                   let guests = try? await self.store.waiting(sessionID), self.live(generation), guests != self.waiting {
                    self.waiting = guests
                }
                try? await Task.sleep(for: MeetLogic.roomPoll)
            }
        })
    }

    private func take(_ incoming: [ChatMessage]) {
        let known = Set(messages.map(\.id))
        let merged = MeetLogic.mergeMessages(messages, incoming)
        guard merged != messages else { return }
        let added = merged.filter { !known.contains($0.id) }.count
        // The first load is history, not news.
        let news = messages.isEmpty || chatOpen ? 0 : added
        messages = merged
        unread += news
    }

    // MARK: - In the room

    func toggleMic() {
        guard let room else { return }
        Task {
            guard await Self.allowMicrophone() else {
                micDenied = true
                return
            }
            let next = !micOn
            micOn = next
            micDenied = false
            await room.setMicrophone(enabled: next)
        }
    }

    func toggleCamera() {
        guard let room else { return }
        Task {
            guard await Self.allowCamera() else {
                cameraDenied = true
                return
            }
            let next = !cameraOn
            cameraOn = next
            cameraDenied = false
            await room.setCamera(enabled: next)
            refresh()
        }
    }

    func flipCamera() {
        guard let room else { return }
        Task { await room.flipCamera() }
    }

    func chatVisible(_ visible: Bool) {
        chatOpen = visible
        if visible { unread = 0 }
    }

    /// Sends to the meeting chat; false when it didn't go.
    func send(_ text: String) async -> Bool {
        guard let meetingID, !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return false }
        guard let sent = try? await store.send(meetingID, content: text) else { return false }
        messages = MeetLogic.mergeMessages(messages, [sent])
        return true
    }

    /// Admit or deny a guest; false when it didn't work (someone else decided first).
    func decide(_ guest: WaitingGuest, admit: Bool) async -> Bool {
        let ok: Bool
        do {
            if admit { try await store.admit(guest.id) } else { try await store.deny(guest.id) }
            ok = true
        } catch {
            ok = false
        }
        waiting.removeAll { $0.id == guest.id }
        return ok
    }

    /// Out of the meeting; it goes on for the others.
    func leave() {
        let session = sessionID
        let wasIn = inMeeting
        reset()
        if wasIn, let session {
            Task { [store] in try? await store.leave(session) }
        }
    }

    /// The host ends the meeting for everyone.
    func endForAll() async -> Bool {
        guard let sessionID else { return false }
        do {
            try await store.end(sessionID)
            reset()
            return true
        } catch {
            return false
        }
    }

    /// The ended or failed screen was seen.
    func dismiss() {
        if !inMeeting { reset() }
    }

    // MARK: - Ending

    private func fail(_ problem: RoomProblem) {
        finish(.failed)
        self.problem = problem
    }

    private func finish(_ phase: RoomPhase) {
        tearDown()
        self.phase = phase
        participants = []
        reconnecting = false
    }

    private func reset() {
        tearDown()
        phase = .idle
        meetingID = nil
        sessionID = nil
        title = ""
        joinCode = nil
        isHost = false
        audioOnly = false
        waitingRoom = false
        problem = nil
        reconnecting = false
        micOn = true
        cameraOn = false
        micDenied = false
        cameraDenied = false
        participants = []
        recentSpeakers = []
        joinedAt = nil
        messages = []
        unread = 0
        waiting = []
        workspaceID = nil
    }

    private func tearDown() {
        generation += 1
        tasks.forEach { $0.cancel() }
        tasks = []
        chatOpen = false
        signature = []
        UIApplication.shared.isIdleTimerDisabled = false
        guard let old = room else { return }
        room = nil
        Task { [weak self] in
            await old.disconnect()
            // Only once out of the room, and not when another meeting already took the audio over.
            if self?.room == nil { CallAudio.release() }
        }
    }

    /// Runs a step of joining; a failure ends it with the reason.
    private func run(_ step: @escaping @MainActor (Int) async throws -> Void) {
        let generation = generation
        tasks.append(Task { [weak self] in
            do {
                try await step(generation)
            } catch {
                guard let self, self.live(generation), !Task.isCancelled else { return }
                self.fail(error is MeetingLocked ? .locked : .failed)
            }
        })
    }

    private func live(_ generation: Int) -> Bool {
        generation == self.generation
    }

    // MARK: - Permissions

    private static func allowMicrophone() async -> Bool {
        switch AVAudioApplication.shared.recordPermission {
        case .granted: return true
        case .undetermined: return await AVAudioApplication.requestRecordPermission()
        default: return false
        }
    }

    private static func allowCamera() async -> Bool {
        switch AVCaptureDevice.authorizationStatus(for: .video) {
        case .authorized: return true
        case .notDetermined: return await AVCaptureDevice.requestAccess(for: .video)
        default: return false
        }
    }
}
