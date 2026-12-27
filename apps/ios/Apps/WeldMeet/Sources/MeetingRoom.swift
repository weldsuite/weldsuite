import AVFoundation
import Foundation
import Observation
import UIKit
import WeldCall
import WeldCore

/// Where the person is with the room. `left`: they left it themselves, and
/// can come back in; `ended`: it ended for everyone (by them, or the host).
enum RoomPhase: Equatable {
    case idle, joining, waitingForHost, inRoom, left, ended, failed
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
    private(set) var waitingRoom = false
    private(set) var problem: RoomProblem?
    /// The meeting ended because this person ended it for everyone.
    private(set) var endedByYou = false
    /// Ending the meeting for everyone is on its way: the room the server
    /// closes meanwhile is this person's own doing, not the host's.
    @ObservationIgnored private var ending = false
    /// Bumped when this person comes into a meeting or out of it: its status
    /// may have changed (started, ended), so the lists and its page load
    /// again, without waiting for the realtime event.
    private(set) var changes = 0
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
    /// Someone mentioned you in the chat since you last opened it.
    private(set) var mentioned = false
    /// The newest message from someone else, for a moment over the stage.
    private(set) var chatNotice: ChatNotice?
    private(set) var waiting: [WaitingGuest] = []
    /// Emoji reactions rising over the stage, oldest first; each goes after `MeetLogic.reactionLife`.
    private(set) var reactions: [RoomReaction] = []

    /// Joining, waiting for the host, or in the room.
    var inMeeting: Bool { phase == .joining || phase == .waitingForHost || phase == .inRoom }

    /// Whoever shares their screen (the first, when more do).
    var sharer: CallParticipant? {
        participants.first { $0.screen != nil }
    }

    /// The signed-in person's name, on their own tile.
    var myName: String? {
        guard let person = env.session?.person else { return nil }
        return person.name ?? person.email
    }

    /// The meeting's link, to share with the code.
    var shareLink: String? {
        guard let joinCode, let workspaceID else { return nil }
        return MeetLogic.shareLink(origin: env.serverURL.absoluteString, workspaceID: workspaceID, code: joinCode)
    }

    /// The workspace the meeting belongs to: another one leaves it.
    @ObservationIgnored private(set) var workspaceID: String?

    @ObservationIgnored private let env: AppEnvironment
    @ObservationIgnored private let store: MeetStore
    @ObservationIgnored private let liveKit: LiveKitServer
    @ObservationIgnored private var room: CallRoom?
    @ObservationIgnored private var tasks: [Task<Void, Never>] = []
    @ObservationIgnored private var chatOpen = false
    /// The chat's first load is history, not news.
    @ObservationIgnored private var chatLoaded = false
    /// Bumped whenever the room is torn down: a step of an older join stops there.
    @ObservationIgnored private var generation = 0
    @ObservationIgnored private var signature: [ParticipantSignature] = []
    /// The others at the last look, to chime when someone comes or goes; nil until the first.
    @ObservationIgnored private var others: Set<ObjectIdentifier>?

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
        let camera = await Self.allowCamera()
        guard live(generation) else { return }
        if mic { await current.setMicrophone(enabled: true) }
        if camera { await current.setCamera(enabled: true) }
        guard live(generation) else { return }
        phase = .inRoom
        changes += 1
        joinedAt = Date()
        micOn = mic
        cameraOn = camera
        micDenied = !mic
        cameraDenied = !camera
        UIApplication.shared.isIdleTimerDisabled = true
        MeetFeel.allowWhileRecording()
        MeetSounds.play(.joined)
        MeetFeel.success()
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
                    // Ending it for everyone: `endForAll` finishes, as the one who ended it.
                    if self.ending { continue }
                    if current.isLost {
                        self.rejoin(from: current, generation: generation)
                        return
                    }
                    self.finish(.ended)
                    return
                }
                self.refresh()
                for message in current.takeBroadcasts() where message.type == MeetLogic.reactionType {
                    guard let emoji = message.payload["emoji"], MeetLogic.isReaction(emoji) else { continue }
                    let sender = self.participants.first { $0.identity != nil && $0.identity == message.identity }
                    self.showReaction(emoji, from: sender?.name ?? message.identity ?? "")
                }
                self.pruneReactions()
            }
        })
    }

    /// LiveKit gave up on the connection (a long phone call, no network, the
    /// app asleep) while the meeting goes on: back into the same session with
    /// a fresh token, the microphone and camera as they were.
    private func rejoin(from old: CallRoom, generation: Int) {
        guard let sessionID else { return finish(.ended) }
        reconnecting = true
        tasks.append(Task { [weak self] in
            await old.disconnect()
            for wait in CallRecovery.rejoinDelays {
                try? await Task.sleep(for: wait)
                guard let self, self.live(generation) else { return }
                do {
                    guard let url = await self.liveKit.url(),
                          case let .joined(_, token) = try await self.store.joinSession(sessionID)
                    else { continue }
                    let next = CallRoom()
                    try await next.connect(url: url, token: token)
                    guard self.live(generation) else {
                        await next.disconnect()
                        return
                    }
                    self.room = next
                    if self.micOn { await next.setMicrophone(enabled: true) }
                    if self.cameraOn { await next.setCamera(enabled: true) }
                    guard self.live(generation) else { return }
                    self.reconnecting = false
                    self.others = nil
                    self.refresh()
                    self.follow(next, generation: generation)
                    return
                } catch is MeetingLocked {
                    break
                } catch let error as APIError where CallRecovery.isFinal(status: error.status) {
                    // The meeting ended meanwhile, or this person may not come back.
                    break
                } catch {
                    continue
                }
            }
            guard let self, self.live(generation) else { return }
            self.finish(.ended)
        })
    }

    private func refresh() {
        guard let room else { return }
        let people = room.participants()
        chime(people)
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

    /// Someone came in or left: a chime, in a small meeting.
    private func chime(_ people: [CallParticipant]) {
        let now = Set(people.filter { !$0.isLocal }.map(\.id))
        defer { others = now }
        guard phase == .inRoom, let before = others else { return }
        switch MeetLogic.chime(before: before, after: now) {
        case .arrived: MeetSounds.play(.arrived)
        case .departed: MeetSounds.play(.departed)
        case nil: break
        }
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
                    // Someone new at the door: a knock.
                    let known = Set(self.waiting.map(\.id))
                    if guests.contains(where: { !known.contains($0.id) }) {
                        MeetSounds.play(.knock)
                        MeetFeel.firm()
                    }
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
        let mine = env.session?.person?.id
        let fresh = merged.filter { !known.contains($0.id) && $0.authorID != mine }
        let isNews = chatLoaded && !chatOpen
        chatLoaded = true
        messages = merged
        guard isNews, let newest = fresh.last else { return }
        unread += fresh.count
        // A mention wins over a later message, so it isn't missed.
        let shown = fresh.last { MeetLogic.mentions($0.content, name: myName) } ?? newest
        let mention = MeetLogic.mentions(shown.content, name: myName)
        if mention { mentioned = true }
        MeetSounds.play(mention ? .mention : .message)
        // Only photos or files: their names stand in for the text.
        let text = shown.content.isEmpty ? shown.attachments.map(\.fileName).joined(separator: ", ") : shown.content
        chatNotice = ChatNotice(id: shown.id, name: shown.authorName, text: text, mention: mention)
    }

    /// The notice for message `id` is done: its time is up or it was swiped away.
    func dismissNotice(_ id: String) {
        if chatNotice?.id == id { chatNotice = nil }
    }

    // MARK: - In the room

    func toggleMic() {
        MeetFeel.toggle()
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
            MeetFeel.allowWhileRecording()
        }
    }

    func toggleCamera() {
        MeetFeel.toggle()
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
        MeetFeel.toggle()
        guard let room else { return }
        Task { await room.flipCamera() }
    }

    /// An emoji reaction: rises over everyone's stage, this phone's included.
    func react(_ emoji: String) {
        guard phase == .inRoom, MeetLogic.isReaction(emoji) else { return }
        MeetFeel.toggle()
        showReaction(emoji, from: nil)
        guard let room else { return }
        Task { await room.broadcast(type: MeetLogic.reactionType, payload: ["emoji": emoji]) }
    }

    /// A reaction on the stage; nil `from` is this person.
    private func showReaction(_ emoji: String, from name: String?) {
        pruneReactions()
        reactions.append(RoomReaction(emoji: emoji, name: name, at: Date(), lane: Double.random(in: 0 ... 1)))
        if reactions.count > MeetLogic.reactionLimit { reactions.removeFirst(reactions.count - MeetLogic.reactionLimit) }
    }

    private func pruneReactions() {
        let now = Date()
        guard reactions.contains(where: { now.timeIntervalSince($0.at) > MeetLogic.reactionLife }) else { return }
        reactions.removeAll { now.timeIntervalSince($0.at) > MeetLogic.reactionLife }
    }

    func chatVisible(_ visible: Bool) {
        chatOpen = visible
        if visible {
            unread = 0
            mentioned = false
            chatNotice = nil
        }
    }

    /// Sends to the meeting chat, the photos and files uploaded first; false when it didn't go.
    func send(_ text: String, files: [PendingFile] = []) async -> Bool {
        guard let meetingID, !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || !files.isEmpty else { return false }
        var attachments: [ChatFile] = []
        for file in files {
            guard let uploaded = try? await store.upload(file) else { return false }
            attachments.append(uploaded)
        }
        guard let sent = try? await store.send(meetingID, content: text, attachments: attachments) else { return false }
        messages = MeetLogic.mergeMessages(messages, [sent])
        // Sent: the picked files' copies are no longer needed.
        files.forEach(PickedFiles.discard)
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
        if ok { admit ? MeetFeel.success() : MeetFeel.toggle() } else { MeetFeel.error() }
        return ok
    }

    /// Out of the meeting; it goes on for the others. `showingLeft`: from the
    /// room screen, which then says so and offers the way back in; otherwise
    /// (the band, another workspace, signing out) it's simply gone.
    func leave(showingLeft: Bool = false) {
        let session = sessionID
        let wasIn = inMeeting
        let wasInRoom = phase == .inRoom
        if wasIn { MeetFeel.firm() }
        if wasInRoom { MeetSounds.play(.left) }
        if showingLeft, wasInRoom { finish(.left) } else { reset() }
        if wasIn, let session {
            Task { [store] in try? await store.leave(session) }
        }
        if wasIn { changes += 1 }
    }

    /// Back into the meeting just left.
    func rejoin(userID: String) {
        guard phase == .left, let meetingID else { return }
        enter(meetingID: meetingID, userID: userID)
    }

    /// The host ends the meeting for everyone.
    func endForAll() async -> Bool {
        guard let sessionID, !ending else { return false }
        ending = true
        defer { ending = false }
        do {
            try await store.end(sessionID)
            MeetFeel.firm()
            MeetSounds.play(.left)
            endedByYou = true
            finish(.ended)
            return true
        } catch {
            return false
        }
    }

    /// The left, ended or failed screen was closed.
    func dismiss() {
        if !inMeeting { reset() }
    }

    // MARK: - Ending

    private func fail(_ problem: RoomProblem) {
        MeetFeel.error()
        finish(.failed)
        self.problem = problem
    }

    private func finish(_ phase: RoomPhase) {
        // The host ended it, or this person was removed.
        if phase == .ended, self.phase == .inRoom, !endedByYou {
            MeetSounds.play(.left)
            MeetFeel.warning()
        }
        if phase == .ended { changes += 1 }
        tearDown()
        self.phase = phase
        participants = []
        reactions = []
        chatNotice = nil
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
        waitingRoom = false
        problem = nil
        endedByYou = false
        ending = false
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
        mentioned = false
        chatNotice = nil
        waiting = []
        reactions = []
        workspaceID = nil
    }

    private func tearDown() {
        generation += 1
        tasks.forEach { $0.cancel() }
        tasks = []
        chatOpen = false
        chatLoaded = false
        signature = []
        others = nil
        UIApplication.shared.isIdleTimerDisabled = false
        guard let old = room else { return }
        room = nil
        Task { [weak self] in
            // The leaving sound plays out first, the microphone already off.
            if MeetSounds.isPlaying {
                await old.setMicrophone(enabled: false)
                await MeetSounds.settle()
            }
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
