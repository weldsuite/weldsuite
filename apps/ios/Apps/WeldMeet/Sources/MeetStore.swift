import Foundation
import WeldCore
import WeldMeetAPI

/// WeldMeet's calls. The generated API types are mapped to the app's own
/// models here and nowhere else, so a rename in the generated code stays in
/// this file.
@MainActor
final class MeetStore {
    private let env: AppEnvironment
    /// The contacts the People tab loaded, for the contact's page (the contract has no single-contact read).
    private var contacts: [String: Contact] = [:]

    init(env: AppEnvironment) {
        self.env = env
    }

    private func client() throws -> Client {
        guard let api = env.api else { throw APIError(status: nil, code: nil) }
        return Client(serverURL: api.serverURL, transport: api.transport, middlewares: api.middlewares)
    }

    func cachedContact(_ id: String) -> Contact? { contacts[id] }

    /// Forget what belongs to the workspace (another one was chosen).
    func clear() {
        contacts = [:]
    }

    // MARK: - Meetings

    /// `upcoming`, `history` (with each meeting's last session) or every meeting.
    func meetings(view: String?, cursor: String? = nil, search: String? = nil, personID: String? = nil) async throws -> MeetingPage {
        let query = search?.trimmingCharacters(in: .whitespacesAndNewlines)
        do {
            let output = try await client().listMeetings(query: .init(
                view: view,
                include: view == "history" ? "lastSession" : nil,
                search: query?.isEmpty == false ? query : nil,
                personId: personID,
                cursor: cursor,
                limit: MeetLogic.pageSize
            ))
            switch output {
            case let .ok(ok):
                let page = try ok.body.json
                return MeetingPage(meetings: page.data.map { Self.meeting($0) }, hasMore: page.pagination.hasMore, cursor: page.pagination.cursor)
            case let .default(status, response):
                throw APIError(status: status, code: try? response.body.json.error.code)
            }
        } catch {
            throw APIError.from(error)
        }
    }

    func meeting(_ id: String) async throws -> Meeting {
        do {
            switch try await client().getMeeting(path: .init(meetingId: id)) {
            case let .ok(ok):
                return Self.meeting(try ok.body.json.data)
            case let .default(status, response):
                throw APIError(status: status, code: try? response.body.json.error.code)
            }
        } catch {
            throw APIError.from(error)
        }
    }

    func meeting(code: String) async throws -> Meeting {
        do {
            switch try await client().getMeetingByJoinCode(path: .init(code: code)) {
            case let .ok(ok):
                return Self.meeting(try ok.body.json.data)
            case let .default(status, response):
                throw APIError(status: status, code: try? response.body.json.error.code)
            }
        } catch {
            throw APIError.from(error)
        }
    }

    /// Schedules a meeting; its id.
    func create(title: String, description: String?, start: Date?, end: Date?, audioOnly: Bool, waitingRoom: Bool) async throws -> String {
        let about = description?.trimmingCharacters(in: .whitespacesAndNewlines)
        let input = Components.Schemas.CreateMeetingInput(
            title: title.trimmingCharacters(in: .whitespacesAndNewlines),
            description: about?.isEmpty == false ? about : nil,
            meetingType: audioOnly ? "audio" : "video",
            waitingRoom: waitingRoom,
            scheduledStart: start.map { WeldDate.timestampString($0) },
            scheduledEnd: end.map { WeldDate.timestampString($0) }
        )
        do {
            switch try await client().createMeeting(body: .json(input)) {
            case let .created(created):
                return try created.body.json.data.id
            case let .default(status, response):
                throw APIError(status: status, code: try? response.body.json.error.code)
            }
        } catch {
            throw APIError.from(error)
        }
    }

    func startInstant(title: String?) async throws -> InstantMeeting {
        let name = title?.trimmingCharacters(in: .whitespacesAndNewlines)
        let input = Components.Schemas.InstantMeetingInput(title: name?.isEmpty == false ? name : nil)
        do {
            switch try await client().startInstantMeeting(body: .json(input)) {
            case let .created(created):
                let started = try created.body.json.data
                return InstantMeeting(meetingID: started.meetingId, sessionID: started.sessionId, token: started.authToken, joinCode: started.joinCode)
            case let .default(status, response):
                throw APIError(status: status, code: try? response.body.json.error.code)
            }
        } catch {
            throw APIError.from(error)
        }
    }

    func rename(_ id: String, title: String) async throws {
        try await update(id, .init(title: title.trimmingCharacters(in: .whitespacesAndNewlines)))
    }

    func setWaitingRoom(_ id: String, on: Bool) async throws {
        try await update(id, .init(waitingRoom: on))
    }

    private func update(_ id: String, _ input: Components.Schemas.UpdateMeetingInput) async throws {
        do {
            switch try await client().updateMeeting(path: .init(meetingId: id), body: .json(input)) {
            case .ok:
                return
            case let .default(status, response):
                throw APIError(status: status, code: try? response.body.json.error.code)
            }
        } catch {
            throw APIError.from(error)
        }
    }

    func cancel(_ id: String) async throws {
        do {
            switch try await client().cancelMeeting(path: .init(meetingId: id)) {
            case .ok:
                return
            case let .default(status, response):
                throw APIError(status: status, code: try? response.body.json.error.code)
            }
        } catch {
            throw APIError.from(error)
        }
    }

    /// Invites `email` and sends the invitation; the meeting's attendees now.
    @discardableResult
    func invite(_ id: String, email: String, name: String? = nil) async throws -> [Attendee] {
        let input = Components.Schemas.InviteInput(
            invitees: [.init(email: email.trimmingCharacters(in: .whitespacesAndNewlines), name: name)],
            sendEmail: true
        )
        do {
            switch try await client().inviteToMeeting(path: .init(meetingId: id), body: .json(input)) {
            case let .ok(ok):
                return try ok.body.json.data.attendees.map { Self.attendee($0) }
            case let .default(status, response):
                throw APIError(status: status, code: try? response.body.json.error.code)
            }
        } catch {
            throw APIError.from(error)
        }
    }

    /// The newest recording; nil when the meeting has none.
    func recording(_ id: String) async throws -> Recording? {
        do {
            switch try await client().getMeetingRecording(path: .init(meetingId: id)) {
            case let .ok(ok):
                guard let found = try ok.body.json.data?.value1 else { return nil }
                return Recording(status: RecordingStatus(server: found.status), durationSeconds: found.durationSeconds, videoURL: found.url, audioURL: found.audioUrl)
            case let .default(status, response):
                throw APIError(status: status, code: try? response.body.json.error.code)
            }
        } catch {
            throw APIError.from(error)
        }
    }

    /// The transcript of the newest recording; nil when there is none.
    func transcript(_ id: String) async throws -> Transcript? {
        do {
            switch try await client().getMeetingTranscription(path: .init(meetingId: id)) {
            case let .ok(ok):
                return Self.transcript(try ok.body.json.data)
            case let .default(status, response):
                if status == 404 { return nil }
                throw APIError(status: status, code: try? response.body.json.error.code)
            }
        } catch {
            throw APIError.from(error)
        }
    }

    // MARK: - Sessions

    /// Into the meeting's room: its running session (the web's flow), else a
    /// new one this person starts and joins. Someone starting it at the same
    /// moment (409) means joining theirs.
    func join(_ meetingID: String) async throws -> JoinResult {
        if let active = try await activeSession(meetingID), active.status != "ended" {
            return try await joinSession(active.id)
        }
        do {
            switch try await client().startSession(query: .init(join: "true"), body: .json(.init(meetingId: meetingID))) {
            case let .created(created):
                let started = try created.body.json.data
                guard let token = started.authToken else { return try await joinSession(started.sessionId) }
                return .joined(sessionID: started.sessionId, token: token)
            case let .default(status, response):
                if status == 409, let running = try await activeSession(meetingID) {
                    return try await joinSession(running.id)
                }
                throw APIError(status: status, code: try? response.body.json.error.code)
            }
        } catch let locked as MeetingLocked {
            throw locked
        } catch {
            throw APIError.from(error)
        }
    }

    private func activeSession(_ meetingID: String) async throws -> (id: String, status: String)? {
        do {
            switch try await client().getActiveSession(query: .init(meetingId: meetingID)) {
            case let .ok(ok):
                guard let session = try ok.body.json.data?.value1 else { return nil }
                return (session.id, session.status)
            case let .default(status, response):
                throw APIError(status: status, code: try? response.body.json.error.code)
            }
        } catch {
            throw APIError.from(error)
        }
    }

    /// A 403 that says the meeting is locked throws `MeetingLocked`.
    func joinSession(_ sessionID: String) async throws -> JoinResult {
        do {
            switch try await client().joinSession(path: .init(sessionId: sessionID)) {
            case let .ok(ok):
                let joined = try ok.body.json.data
                guard let token = joined.authToken else { return .waitingForHost(sessionID: joined.sessionId) }
                return .joined(sessionID: joined.sessionId, token: token)
            case let .default(status, response):
                let body = try? response.body.json.error
                if status == 403, body?.message?.localizedCaseInsensitiveContains("locked") == true { throw MeetingLocked() }
                throw APIError(status: status, code: body?.code)
            }
        } catch let locked as MeetingLocked {
            throw locked
        } catch {
            throw APIError.from(error)
        }
    }

    func leave(_ sessionID: String) async throws {
        do {
            switch try await client().leaveSession(path: .init(sessionId: sessionID)) {
            case .ok:
                return
            case let .default(status, response):
                throw APIError(status: status, code: try? response.body.json.error.code)
            }
        } catch {
            throw APIError.from(error)
        }
    }

    func end(_ sessionID: String) async throws {
        do {
            switch try await client().endSession(path: .init(sessionId: sessionID)) {
            case .ok:
                return
            case let .default(status, response):
                throw APIError(status: status, code: try? response.body.json.error.code)
            }
        } catch {
            throw APIError.from(error)
        }
    }

    // MARK: - Chat and the waiting room

    /// The newest chat messages, oldest first.
    func messages(_ meetingID: String) async throws -> [ChatMessage] {
        do {
            switch try await client().listMeetingMessages(query: .init(meetingId: meetingID, limit: 100)) {
            case let .ok(ok):
                return Array(try ok.body.json.data.messages.map { Self.message($0) }.reversed())
            case let .default(status, response):
                throw APIError(status: status, code: try? response.body.json.error.code)
            }
        } catch {
            throw APIError.from(error)
        }
    }

    func send(_ meetingID: String, content: String) async throws -> ChatMessage {
        let input = Components.Schemas.SendMessageInput(meetingId: meetingID, content: content.trimmingCharacters(in: .whitespacesAndNewlines))
        do {
            switch try await client().sendMeetingMessage(body: .json(input)) {
            case let .created(created):
                return Self.message(try created.body.json.data)
            case let .default(status, response):
                throw APIError(status: status, code: try? response.body.json.error.code)
            }
        } catch {
            throw APIError.from(error)
        }
    }

    /// Guests waiting to be let into the session.
    func waiting(_ sessionID: String) async throws -> [WaitingGuest] {
        do {
            switch try await client().listWaitlist(query: .init(sessionId: sessionID, status: "pending", limit: 50)) {
            case let .ok(ok):
                return try ok.body.json.data.map { WaitingGuest(id: $0.id, name: $0.name, email: $0.email) }
            case let .default(status, response):
                throw APIError(status: status, code: try? response.body.json.error.code)
            }
        } catch {
            throw APIError.from(error)
        }
    }

    func admit(_ entryID: String) async throws {
        do {
            switch try await client().admitWaitlistEntry(path: .init(entryId: entryID)) {
            case .ok:
                return
            case let .default(status, response):
                throw APIError(status: status, code: try? response.body.json.error.code)
            }
        } catch {
            throw APIError.from(error)
        }
    }

    func deny(_ entryID: String) async throws {
        do {
            switch try await client().denyWaitlistEntry(path: .init(entryId: entryID)) {
            case .ok:
                return
            case let .default(status, response):
                throw APIError(status: status, code: try? response.body.json.error.code)
            }
        } catch {
            throw APIError.from(error)
        }
    }

    // MARK: - People

    func people(search: String?, cursor: String?) async throws -> ContactPage {
        let query = search?.trimmingCharacters(in: .whitespacesAndNewlines)
        do {
            switch try await client().listPeople(query: .init(search: query?.isEmpty == false ? query : nil, cursor: cursor, limit: MeetLogic.pageSize)) {
            case let .ok(ok):
                let page = try ok.body.json
                let found = page.data.map { Self.contact($0) }
                for contact in found { contacts[contact.id] = contact }
                return ContactPage(contacts: found, hasMore: page.pagination.hasMore, cursor: page.pagination.cursor)
            case let .default(status, response):
                throw APIError(status: status, code: try? response.body.json.error.code)
            }
        } catch {
            throw APIError.from(error)
        }
    }

    // MARK: - Mapping

    nonisolated static func meeting(_ item: Components.Schemas.Meeting) -> Meeting {
        Meeting(
            id: item.id,
            title: item.title,
            description: nonBlank(item.description),
            organizerID: item.organizerId,
            organizerName: nonBlank(item.organizer?.value1.name),
            organizerAvatar: item.organizer?.value1.avatar,
            attendees: (item.attendees ?? []).map { attendee($0) },
            audioOnly: item.meetingType == "audio",
            status: MeetingStatus(server: item.status),
            waitingRoom: item.waitingRoom == true,
            joinCode: nonBlank(item.joinCode),
            activeSessionID: item.activeSessionId,
            start: WeldDate.parse(item.scheduledStart),
            end: WeldDate.parse(item.scheduledEnd),
            createdAt: WeldDate.parse(item.createdAt),
            lastSession: item.lastSession.map { wrapped in
                let session = wrapped.value1
                return LastSession(
                    status: session.status,
                    startedAt: WeldDate.parse(session.startedAt),
                    durationSeconds: session.duration,
                    participantCount: Set((session.participants ?? []).map(\.userId)).count
                )
            }
        )
    }

    nonisolated static func attendee(_ item: Components.Schemas.Attendee) -> Attendee {
        Attendee(
            userID: item.userId,
            name: nonBlank(item.name),
            email: nonBlank(item.email),
            avatar: item.avatar,
            isOrganizer: item.role == "organizer"
        )
    }

    nonisolated static func message(_ item: Components.Schemas.MeetingMessage) -> ChatMessage {
        ChatMessage(id: item.id, authorID: item.authorId, authorName: item.authorName, authorAvatar: item.authorAvatar, content: item.content, createdAt: WeldDate.parse(item.createdAt))
    }

    nonisolated static func transcript(_ item: Components.Schemas.Transcription) -> Transcript {
        let lines: [TranscriptLine] = (item.segments ?? []).compactMap { segment in
            guard let text = nonBlank(segment.text?.trimmingCharacters(in: .whitespacesAndNewlines)) else { return nil }
            return TranscriptLine(speaker: segment.speakerName ?? segment.speakerLabel, text: text, startSeconds: segment.startTime)
        }
        let summary = item.summaryStatus == nil || item.summaryStatus == "completed" ? nonBlank(item.summary) : nil
        return Transcript(status: item.status, summary: summary, lines: lines)
    }

    nonisolated static func contact(_ item: Components.Schemas.Person) -> Contact {
        let parts = [item.firstName, item.lastName].compactMap { $0 }.joined(separator: " ").trimmingCharacters(in: .whitespaces)
        let name = [item.fullName, item.displayName, parts, item.email].compactMap { nonBlank($0) }.first ?? ""
        return Contact(
            id: item.id,
            name: name,
            email: nonBlank(item.email),
            phone: nonBlank(item.mobilePhone ?? item.directPhone),
            jobTitle: nonBlank(item.title),
            avatar: item.avatarUrl
        )
    }

    nonisolated private static func nonBlank(_ text: String?) -> String? {
        guard let text, !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return nil }
        return text
    }
}
