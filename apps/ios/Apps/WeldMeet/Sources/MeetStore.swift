import Foundation
import WeldCore
import WeldMeetAPI

/// WeldMeet's calls. The generated API types are mapped to the app's own
/// models here and nowhere else, so a rename in the generated code stays in
/// this file.
@MainActor
final class MeetStore {
    private let env: AppEnvironment
    /// The contacts read so far, for the first paint of a contact's page.
    private var contacts: [String: Contact] = [:]
    /// The workspace's own statuses and its members, read once per workspace.
    private var statuses: [ContactStatus]?
    private var members: [WorkspaceMember]?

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
        statuses = nil
        members = nil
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
    func create(title: String, description: String?, start: Date?, end: Date?, waitingRoom: Bool) async throws -> String {
        let about = description?.trimmingCharacters(in: .whitespacesAndNewlines)
        let input = Components.Schemas.CreateMeetingInput(
            title: title.trimmingCharacters(in: .whitespacesAndNewlines),
            description: about?.isEmpty == false ? about : nil,
            // Every meeting is the same: a video meeting, the camera yours to turn on.
            meetingType: "video",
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

    func send(_ meetingID: String, content: String, attachments: [ChatFile] = []) async throws -> ChatMessage {
        let files = attachments.map {
            Components.Schemas.MeetingMessageAttachment(id: $0.id, fileName: $0.fileName, fileSize: $0.fileSize, mimeType: $0.mimeType, url: $0.url)
        }
        let input = Components.Schemas.SendMessageInput(
            meetingId: meetingID,
            content: content.trimmingCharacters(in: .whitespacesAndNewlines),
            attachments: files.isEmpty ? nil : files
        )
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

    /// Uploads a photo or file for the chat. The upload isn't JSON, so it isn't in
    /// the contract: `POST /api/storage/generate-upload-url` (public, as the web's
    /// meeting chat, so guests open it without a session), `PUT` the bytes to the
    /// one-time URL (its token is the permission, so no session headers), then
    /// `POST /api/storage/confirm-upload` for the file's link.
    /// The bytes go from the file, never read into memory whole.
    func upload(_ file: PendingFile) async throws -> ChatFile {
        guard let size = try? file.url.resourceValues(forKeys: [.fileSizeKey]).fileSize else {
            throw APIError(status: 0, code: nil)
        }
        let target = try await storage("generate-upload-url", UploadRequest(fileName: file.name, contentType: file.mimeType, fileSize: size, isPublic: true), as: UploadTarget.self)
        guard let uploadURL = URL(string: target.uploadUrl) else { throw APIError(status: 0, code: nil) }
        var put = URLRequest(url: uploadURL)
        put.httpMethod = "PUT"
        put.timeoutInterval = 300
        put.setValue(file.mimeType, forHTTPHeaderField: "Content-Type")
        let response: URLResponse
        do {
            response = try await URLSession.shared.upload(for: put, fromFile: file.url).1
        } catch {
            throw APIError(status: nil, code: nil)
        }
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard (200..<300).contains(status) else { throw APIError(status: status, code: nil) }
        let confirmed = try await storage("confirm-upload", ConfirmRequest(uploadToken: target.uploadToken, fileKey: target.fileKey), as: Confirmed.self)
        return ChatFile(
            id: confirmed.file.id ?? target.fileKey,
            fileName: file.name,
            fileSize: Double(size),
            mimeType: file.mimeType,
            url: confirmed.file.url
        )
    }

    private struct UploadRequest: Encodable {
        let fileName: String
        let contentType: String
        let fileSize: Int
        let isPublic: Bool
    }

    private struct UploadTarget: Decodable {
        let uploadUrl: String
        let uploadToken: String
        let fileKey: String
    }

    private struct ConfirmRequest: Encodable {
        let uploadToken: String
        let fileKey: String
    }

    private struct Confirmed: Decodable {
        struct File: Decodable {
            let id: String?
            let url: String
        }

        let file: File
    }

    /// A JSON call to `/api/storage/…` with the headers every call carries; a 401 refreshes the token once.
    private func storage<Body: Encodable, Answer: Decodable>(_ path: String, _ body: Body, as: Answer.Type) async throws -> Answer {
        var request = URLRequest(url: env.serverURL.appendingPathComponent("api/storage").appendingPathComponent(path))
        request.httpMethod = "POST"
        request.timeoutInterval = 60
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        request.httpBody = try? JSONEncoder().encode(body)
        let (data, status) = try await authorised(request)
        guard (200..<300).contains(status), let answer = try? JSONDecoder().decode(Answer.self, from: data) else {
            throw APIError(status: status, code: nil)
        }
        return answer
    }

    /// A call outside the generated client with the headers every call
    /// carries (the session's token, `X-Weld-App`, `X-Weld-Workspace`); a 401
    /// refreshes the token once. The body and status, whatever the status.
    private func authorised(_ base: URLRequest) async throws -> (Data, Int) {
        guard let session = env.session, let workspace = session.activeWorkspaceID else { throw APIError(status: nil, code: nil) }
        var request = base
        request.setValue(env.app.code, forHTTPHeaderField: "X-Weld-App")
        request.setValue(workspace, forHTTPHeaderField: "X-Weld-Workspace")
        var token = await session.token()
        for attempt in 0..<2 {
            if let token { request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization") }
            let result: (Data, URLResponse)
            do {
                result = try await URLSession.shared.data(for: request)
            } catch {
                throw APIError(status: nil, code: nil)
            }
            let status = (result.1 as? HTTPURLResponse)?.statusCode ?? 0
            if status == 401, attempt == 0, let fresh = await session.refreshedToken() {
                token = fresh
                continue
            }
            return (result.0, status)
        }
        throw APIError(status: 401, code: nil)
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

    /// One contact, every field of it.
    func person(_ id: String) async throws -> Contact {
        do {
            switch try await client().getPerson(path: .init(personId: id)) {
            case let .ok(ok):
                let contact = Self.contact(try ok.body.json.data)
                contacts[contact.id] = contact
                return contact
            case let .default(status, response):
                throw APIError(status: status, code: try? response.body.json.error.code)
            }
        } catch {
            throw APIError.from(error)
        }
    }

    /// The companies a contact works for, the primary one first.
    func personCompanies(_ id: String) async throws -> [PersonCompany] {
        do {
            switch try await client().listPersonCompanies(path: .init(personId: id)) {
            case let .ok(ok):
                return try ok.body.json.data.map { link in
                    let company = link.company
                    let name = [company.displayName, company.name].compactMap { Self.nonBlank($0) }.first ?? ""
                    return PersonCompany(
                        id: link.id,
                        companyID: link.companyId,
                        name: name,
                        industry: Self.nonBlank(company.industry),
                        role: Self.nonBlank(link.role),
                        isPrimary: link.isPrimary,
                        avatar: company.avatarUrl
                    )
                }
            case let .default(status, response):
                throw APIError(status: status, code: try? response.body.json.error.code)
            }
        } catch {
            throw APIError.from(error)
        }
    }

    /// The workspace's own contact statuses. A failed read is no statuses:
    /// the page then shows the raw value, as it does for one it doesn't know.
    func contactStatuses() async -> [ContactStatus] {
        if let statuses { return statuses }
        guard case let .ok(ok)? = try? await client().listCustomerStatuses(),
              let list = try? ok.body.json.data else { return [] }
        let found = list.map { ContactStatus(slug: $0.slug, name: $0.name, color: Self.nonBlank($0.color)) }
        statuses = found
        return found
    }

    /// The workspace's members, for the names of a contact's owner and
    /// account manager. A failed read is no members (the rows stay empty).
    func workspaceMembers() async -> [WorkspaceMember] {
        if let members { return members }
        guard case let .ok(ok)? = try? await client().listTeamMembers(query: .init(limit: 100)),
              let list = try? ok.body.json.data else { return [] }
        let found = list.map { member in
            WorkspaceMember(userID: member.userId, name: Self.nonBlank(member.name) ?? "", picture: member.picture)
        }
        members = found
        return found
    }

    // MARK: - A contact's tabs

    /// Their activity, newest first; `notes` only the notes.
    func personActivity(_ id: String, notes: Bool = false) async throws -> [PersonActivity] {
        do {
            switch try await client().listActivities(query: .init(
                _type: notes ? "note" : nil,
                personId: notes ? nil : id,
                contactId: notes ? id : nil,
                limit: 50
            )) {
            case let .ok(ok):
                return try ok.body.json.data.map { row in
                    PersonActivity(
                        id: row.id,
                        type: row._type,
                        subject: row.subject,
                        detail: Self.nonBlank(row.description),
                        date: WeldDate.parse(row.createdAt)
                    )
                }
            case let .default(status, response):
                throw APIError(status: status, code: try? response.body.json.error.code)
            }
        } catch {
            throw APIError.from(error)
        }
    }

    func personDeals(_ id: String) async throws -> [PersonDeal] {
        do {
            switch try await client().listOpportunities(query: .init(personId: id, limit: 100)) {
            case let .ok(ok):
                return try ok.body.json.data.map { row in
                    PersonDeal(
                        id: row.id,
                        name: row.name,
                        company: Self.nonBlank(row.customerName),
                        amount: Money.parse(row.amount),
                        currency: Self.nonBlank(row.currency),
                        stage: Self.nonBlank(row.stage),
                        status: Self.nonBlank(row.status),
                        closeDate: WeldDate.parse(row.closeDate)
                    )
                }
            case let .default(status, response):
                throw APIError(status: status, code: try? response.body.json.error.code)
            }
        } catch {
            throw APIError.from(error)
        }
    }

    /// Their tasks, the soonest due first.
    func personTasks(_ id: String) async throws -> [PersonTask] {
        do {
            switch try await client().listTasks(query: .init(personId: id, crmLinked: true, sortField: "dueDate", sortDirection: "asc", limit: 100)) {
            case let .ok(ok):
                return try ok.body.json.data.map(Self.task)
            case let .default(status, response):
                throw APIError(status: status, code: try? response.body.json.error.code)
            }
        } catch {
            throw APIError.from(error)
        }
    }

    /// The member's mail with them, found by their address.
    func personEmails(_ email: String) async throws -> [PersonEmail] {
        do {
            switch try await client().listMailMessages(query: .init(search: email, limit: 50)) {
            case let .ok(ok):
                return try ok.body.json.data.map { row in
                    let from = row.from?.value1
                    return PersonEmail(
                        id: row.id,
                        from: Self.nonBlank(from?.name) ?? Self.nonBlank(from?.email) ?? email,
                        subject: Self.nonBlank(row.subject),
                        preview: Self.nonBlank(row.preview),
                        date: WeldDate.parse(row.receivedDate) ?? WeldDate.parse(row.sentDate),
                        unread: row.isRead == false,
                        hasAttachments: row.hasAttachments == true
                    )
                }
            case let .default(status, response):
                throw APIError(status: status, code: try? response.body.json.error.code)
            }
        } catch {
            throw APIError.from(error)
        }
    }

    /// One of those emails, with its bodies and files (WeldMail's `getMessage`).
    func email(_ id: String) async throws -> EmailMessage {
        do {
            switch try await client().getMailMessage(path: .init(messageId: id)) {
            case let .ok(ok):
                let row = try ok.body.json.data
                let address = { (value: Components.Schemas.MailAddress?) -> EmailAddress? in
                    guard let email = Self.nonBlank(value?.email) else { return nil }
                    return EmailAddress(email: email, name: Self.nonBlank(value?.name))
                }
                return EmailMessage(
                    id: row.id,
                    from: address(row.from?.value1),
                    to: (row.to ?? []).compactMap(address),
                    cc: (row.cc ?? []).compactMap(address),
                    subject: Self.nonBlank(row.subject),
                    preview: Self.nonBlank(row.preview),
                    textBody: Self.nonBlank(row.textBody),
                    htmlBody: Self.nonBlank(row.htmlBody),
                    date: WeldDate.parse(row.receivedDate) ?? WeldDate.parse(row.sentDate),
                    // Inline images are part of the body, not files to open.
                    attachments: (row.attachments ?? []).filter { $0.isInline != true }.map {
                        EmailAttachment(id: $0.id, fileName: $0.fileName ?? "", size: $0.size ?? 0)
                    }
                )
            case let .default(status, response):
                throw APIError(status: status, code: try? response.body.json.error.code)
            }
        } catch {
            throw APIError.from(error)
        }
    }

    /// An email's file, downloaded into the caches for Quick Look. Its bytes
    /// aren't JSON, so they aren't in the OpenAPI file: `GET
    /// /api/mail-attachments/{id}/download` with the session's headers, as
    /// WeldMail does (the mailbox's access check; no public URL).
    func attachmentFile(_ attachment: EmailAttachment, name: String) async throws -> URL {
        let file = Self.attachmentFolder(attachment.id).appendingPathComponent(Self.safeFileName(name))
        let url = env.serverURL
            .appendingPathComponent("api/mail-attachments")
            .appendingPathComponent(attachment.id)
            .appendingPathComponent("download")
        var request = URLRequest(url: url)
        request.setValue("*/*", forHTTPHeaderField: "Accept")
        request.timeoutInterval = 120
        let (data, status) = try await authorised(request)
        guard (200..<300).contains(status) else { throw APIError(status: status, code: nil) }
        do {
            try data.write(to: file, options: .atomic)
        } catch {
            throw APIError(status: 0, code: nil)
        }
        return file
    }

    private static func attachmentFolder(_ id: String) -> URL {
        let caches = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first ?? FileManager.default.temporaryDirectory
        let folder = caches.appendingPathComponent("mail-attachments", isDirectory: true).appendingPathComponent(safeFileName(id), isDirectory: true)
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        return folder
    }

    /// A name that stays inside its folder: no slashes, no leading dots.
    private static func safeFileName(_ name: String) -> String {
        let cleaned = name.map { "/\\:".contains($0) ? "_" : $0 }.drop { $0 == "." }
        let text = String(cleaned).trimmingCharacters(in: .whitespacesAndNewlines)
        return text.isEmpty ? "file" : String(text.prefix(120))
    }

    func personCalls(_ id: String) async throws -> [PersonCall] {
        do {
            switch try await client().listCalls(query: .init(contactId: id, limit: 50)) {
            case let .ok(ok):
                return try ok.body.json.data.map { row in
                    let inbound = row.direction == "inbound"
                    let number = inbound
                        ? Self.nonBlank(row.fromNumberFormatted) ?? Self.nonBlank(row.fromNumber)
                        : Self.nonBlank(row.toNumberFormatted) ?? Self.nonBlank(row.toNumber)
                    return PersonCall(id: row.id, inbound: inbound, number: number, date: WeldDate.parse(row.initiatedAt), duration: row.duration)
                }
            case let .default(status, response):
                throw APIError(status: status, code: try? response.body.json.error.code)
            }
        } catch {
            throw APIError.from(error)
        }
    }

    func personFiles(_ id: String) async throws -> [PersonFile] {
        do {
            switch try await client().listFiles(query: .init(entityType: "person", entityId: id, pageSize: 100)) {
            case let .ok(ok):
                return try ok.body.json.data.map { row in
                    PersonFile(
                        id: row.id,
                        name: Self.nonBlank(row.name) ?? Self.nonBlank(row.fileName) ?? "",
                        size: row.fileSize,
                        url: Self.nonBlank(row.url),
                        date: WeldDate.parse(row.createdAt)
                    )
                }
            case let .default(status, response):
                throw APIError(status: status, code: try? response.body.json.error.code)
            }
        } catch {
            throw APIError.from(error)
        }
    }

    /// What changed on them, newest first.
    func personHistory(_ id: String) async throws -> [HistoryEntry] {
        do {
            switch try await client().listRecordHistory(path: .init(entityType: "person", entityId: id), query: .init(limit: 100)) {
            case let .ok(ok):
                return try ok.body.json.data.map { row in
                    HistoryEntry(
                        id: row.id,
                        text: Self.nonBlank(row.description) ?? row.action,
                        by: Self.nonBlank(row.performedByName),
                        date: WeldDate.parse(row.createdAt),
                        changes: Self.changes(row.changes?.value)
                    )
                }
            case let .default(status, response):
                throw APIError(status: status, code: try? response.body.json.error.code)
            }
        } catch {
            throw APIError.from(error)
        }
    }

    // MARK: - A row's own record

    /// An activity or note (WeldCRM's `getActivity`).
    func activity(_ id: String) async throws -> ActivityDetail {
        do {
            switch try await client().getActivity(path: .init(activityId: id)) {
            case let .ok(ok):
                let row = try ok.body.json.data
                return ActivityDetail(
                    id: row.id,
                    type: row._type,
                    subject: row.subject,
                    description: Self.nonBlank(row.description),
                    status: Self.nonBlank(row.status),
                    relatedName: row.relatedTo == "person" ? nil : Self.nonBlank(row.relatedToName),
                    assignedToID: Self.nonBlank(row.assignedToId),
                    createdAt: WeldDate.parse(row.createdAt)
                )
            case let .default(status, response):
                throw APIError(status: status, code: try? response.body.json.error.code)
            }
        } catch {
            throw APIError.from(error)
        }
    }

    /// A deal (WeldCRM's `getOpportunity`).
    func deal(_ id: String) async throws -> DealDetail {
        do {
            switch try await client().getOpportunity(path: .init(opportunityId: id)) {
            case let .ok(ok):
                let row = try ok.body.json.data
                return DealDetail(
                    id: row.id,
                    name: row.name,
                    description: Self.nonBlank(row.description),
                    company: Self.nonBlank(row.customerName),
                    amount: Money.parse(row.amount),
                    currency: Self.nonBlank(row.currency),
                    stage: Self.nonBlank(row.stage),
                    pipeline: Self.nonBlank(row.pipeline),
                    probability: row.probability,
                    status: Self.nonBlank(row.status),
                    closeDate: WeldDate.parse(row.closeDate),
                    closedOn: WeldDate.parse(row.actualCloseDate),
                    ownerID: Self.nonBlank(row.ownerId),
                    leadSource: Self.nonBlank(row.leadSource),
                    type: Self.nonBlank(row._type),
                    nextStep: Self.nonBlank(row.nextStep),
                    tags: (row.tags ?? []).compactMap { Self.nonBlank($0) },
                    createdAt: WeldDate.parse(row.createdAt)
                )
            case let .default(status, response):
                throw APIError(status: status, code: try? response.body.json.error.code)
            }
        } catch {
            throw APIError.from(error)
        }
    }

    /// A task (`getTask`, which WeldCRM's and WeldFlow's apps share).
    func task(_ id: String) async throws -> PersonTask {
        do {
            switch try await client().getTask(path: .init(taskId: id)) {
            case let .ok(ok):
                return Self.task(try ok.body.json.data)
            case let .default(status, response):
                throw APIError(status: status, code: try? response.body.json.error.code)
            }
        } catch {
            throw APIError.from(error)
        }
    }

    /// Sets a task's status (a tick, or the status picker), then reads it
    /// again for what the server changed with it. Nil when the change was
    /// saved but the task couldn't be read again: the caller keeps its own copy.
    func updateTask(_ id: String, status: String) async throws -> PersonTask? {
        do {
            switch try await client().updateTask(path: .init(taskId: id), body: .json(.init(status: status))) {
            case .ok:
                return try? await task(id)
            case let .default(status, response):
                throw APIError(status: status, code: try? response.body.json.error.code)
            }
        } catch {
            throw APIError.from(error)
        }
    }

    func deleteTask(_ id: String) async throws {
        do {
            switch try await client().deleteTask(path: .init(taskId: id)) {
            case .noContent:
                return
            case let .default(status, response):
                throw APIError(status: status, code: try? response.body.json.error.code)
            }
        } catch {
            throw APIError.from(error)
        }
    }

    /// A task as WeldCRM maps it: older statuses on today's, the company it's
    /// about before the person.
    nonisolated static func task(_ row: Components.Schemas.Task) -> PersonTask {
        let record: TaskRecordRef?
        if let company = row.linkedCompany?.value1 {
            record = TaskRecordRef(isCompany: true, id: company.id, name: nonBlank(company.name))
        } else if let person = row.linkedPerson?.value1 {
            record = TaskRecordRef(isCompany: false, id: person.id, name: nonBlank(person.name))
        } else {
            record = nil
        }
        return PersonTask(
            id: row.id,
            number: row.number,
            title: row.title,
            description: nonBlank(row.description),
            status: taskStatus(row.status),
            priority: nonBlank(row.priority),
            dueDate: nonBlank(row.dueDate),
            labels: (row.labels ?? []).compactMap { nonBlank($0) },
            repeatFrequency: nonBlank(row._repeat?.value1.frequency),
            assignees: (row.assignees ?? []).map {
                TaskPerson(id: $0.id, name: nonBlank($0.name) ?? "", avatar: nonBlank($0.avatar))
            },
            record: record,
            createdAt: WeldDate.parse(row.createdAt)
        )
    }

    /// `CRMLogic.normalizeTaskStatus`: older spellings on today's; anything unknown is `todo`.
    nonisolated static func taskStatus(_ status: String?) -> String {
        switch status {
        case "in-progress": return "in_progress"
        case "in_review": return "review"
        case "blocked": return "backlog"
        case "completed": return "done"
        default:
            let known = ["backlog", "todo", "in_progress", "review", "testing", "done", "cancelled"]
            if let status, known.contains(status) { return status }
            return "todo"
        }
    }

    /// A call (WeldCall's `GET /api/calls/{id}`).
    func call(_ id: String) async throws -> CallDetail {
        do {
            switch try await client().getCall(path: .init(callId: id)) {
            case let .ok(ok):
                let row = try ok.body.json.data
                return CallDetail(
                    id: row.id,
                    inbound: row.direction == "inbound",
                    status: row.status,
                    from: Self.nonBlank(row.fromNumberFormatted) ?? Self.nonBlank(row.fromNumber),
                    to: Self.nonBlank(row.toNumberFormatted) ?? Self.nonBlank(row.toNumber),
                    startedAt: WeldDate.parse(row.initiatedAt),
                    duration: row.duration,
                    outcome: Self.nonBlank(row.outcome)
                )
            case let .default(status, response):
                throw APIError(status: status, code: try? response.body.json.error.code)
            }
        } catch {
            throw APIError.from(error)
        }
    }

    /// A company (WeldCRM's `getCompany`).
    func company(_ id: String) async throws -> CompanyDetail {
        do {
            switch try await client().getCompany(path: .init(companyId: id)) {
            case let .ok(ok):
                let row = try ok.body.json.data
                let address = row.primaryAddress?.value1
                return CompanyDetail(
                    id: row.id,
                    name: Self.nonBlank(row.displayName) ?? row.name,
                    industry: Self.nonBlank(row.industry),
                    website: Self.nonBlank(row.website),
                    email: Self.nonBlank(row.email),
                    phone: Self.nonBlank(row.phone),
                    description: Self.nonBlank(row.description),
                    avatar: Self.nonBlank(row.avatarUrl),
                    linkedinURL: Self.nonBlank(row.linkedinUrl),
                    vatNumber: Self.nonBlank(row.vatNumber),
                    registrationNumber: Self.nonBlank(row.registrationNumber),
                    employees: Self.nonBlank(row.employeeCount),
                    address: address.map {
                        PostalAddress(
                            line1: $0.line1, line2: $0.line2, street: $0.street, houseNumber: $0.houseNumber,
                            postalCode: $0.postalCode, city: $0.city, state: $0.state ?? $0.province, country: $0.country
                        )
                    },
                    ownerID: Self.nonBlank(row.ownerId),
                    accountManagerID: Self.nonBlank(row.accountManagerId),
                    status: Self.nonBlank(row.status),
                    lifecycleStage: Self.nonBlank(row.lifecycleStage),
                    language: Self.nonBlank(row.preferredLanguage),
                    tags: (row.tags ?? []).compactMap { Self.nonBlank($0) }
                )
            case let .default(status, response):
                throw APIError(status: status, code: try? response.body.json.error.code)
            }
        } catch {
            throw APIError.from(error)
        }
    }

    /// A contact's file, downloaded into the caches for Quick Look. A file on
    /// this server goes with the session's headers (a private one has no
    /// public URL); one elsewhere is fetched as it is.
    func fileCopy(_ file: PersonFile) async throws -> URL {
        let target = Self.attachmentFolder("file-\(file.id)").appendingPathComponent(Self.safeFileName(file.name))
        guard let link = file.url.flatMap(URL.init(string:)) else { throw APIError(status: 404, code: nil) }
        var request = URLRequest(url: link)
        request.setValue("*/*", forHTTPHeaderField: "Accept")
        request.timeoutInterval = 120
        let data: Data
        let status: Int
        if link.host() == env.serverURL.host() {
            (data, status) = try await authorised(request)
        } else {
            do {
                let (body, response) = try await URLSession.shared.data(for: request)
                (data, status) = (body, (response as? HTTPURLResponse)?.statusCode ?? 0)
            } catch {
                throw APIError.from(error)
            }
        }
        guard (200..<300).contains(status) else { throw APIError(status: status, code: nil) }
        do {
            try data.write(to: target, options: .atomic)
        } catch {
            throw APIError(status: 0, code: nil)
        }
        return target
    }

    /// An audit entry's `changes`, `{ field: { from, to } }`, as text. Any
    /// other shape is no changes: the entry's description still says it.
    nonisolated static func changes(_ value: (any Sendable)?) -> [FieldChange] {
        guard let fields = value as? [String: (any Sendable)?] else { return [] }
        return fields.keys.sorted().compactMap { field in
            guard let pair = fields[field] as? [String: (any Sendable)?] else { return nil }
            let from = changeText(pair["from"] ?? nil)
            let to = changeText(pair["to"] ?? nil)
            if from == nil, to == nil { return nil }
            return FieldChange(field: field, from: from, to: to)
        }
    }

    /// One side of a change as text: a list joined, a date as a date.
    nonisolated static func changeText(_ value: (any Sendable)?) -> String? {
        switch value {
        case let text as String:
            guard let text = nonBlank(text) else { return nil }
            if text.count >= 10, text.first?.isNumber == true, text.contains("-"), let date = WeldDate.parse(text) {
                return text.count > 10 ? WeldDate.short(date) : date.formatted(.dateTime.day().month(.abbreviated).year())
            }
            return text
        case let flag as Bool:
            return flag ? MeetStrings.recordYes : MeetStrings.recordNo
        case let number as Int:
            return String(number)
        case let number as Double:
            return number.formatted()
        case let list as [(any Sendable)?]:
            let parts = list.compactMap { changeText($0) }
            return parts.isEmpty ? nil : parts.joined(separator: ", ")
        default:
            return nil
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
                    participantCount: Set((session.participants ?? []).map(\.userId)).count,
                    recordingStatus: session.recordingStatus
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
        ChatMessage(
            id: item.id, authorID: item.authorId, authorName: item.authorName, authorAvatar: item.authorAvatar,
            content: item.content, createdAt: WeldDate.parse(item.createdAt),
            attachments: (item.attachments ?? []).map {
                ChatFile(id: $0.id, fileName: $0.fileName, fileSize: $0.fileSize, mimeType: $0.mimeType, url: $0.url)
            }
        )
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
        let address = item.primaryAddress?.value1
        return Contact(
            id: item.id,
            name: name,
            email: nonBlank(item.email),
            phone: nonBlank(item.mobilePhone) ?? nonBlank(item.directPhone),
            jobTitle: nonBlank(item.title),
            avatar: item.avatarUrl,
            firstName: nonBlank(item.firstName),
            lastName: nonBlank(item.lastName),
            department: nonBlank(item.department),
            notes: nonBlank(item.notes),
            directPhone: nonBlank(item.directPhone),
            mobilePhone: nonBlank(item.mobilePhone),
            linkedinURL: nonBlank(item.linkedinUrl),
            address: address.map {
                PostalAddress(
                    line1: $0.line1, line2: $0.line2, street: $0.street, houseNumber: $0.houseNumber,
                    postalCode: $0.postalCode, city: $0.city, state: $0.state ?? $0.province, country: $0.country
                )
            },
            ownerID: nonBlank(item.ownerId),
            accountManagerID: nonBlank(item.accountManagerId),
            status: nonBlank(item.status),
            lifecycleStage: nonBlank(item.lifecycleStage),
            language: nonBlank(item.preferredLanguage),
            tags: (item.tags ?? []).compactMap { nonBlank($0) }
        )
    }

    nonisolated static func nonBlank(_ text: String?) -> String? {
        guard let text, !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return nil }
        return text
    }
}
