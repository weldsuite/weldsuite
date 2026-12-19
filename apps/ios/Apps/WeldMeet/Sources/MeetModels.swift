import Foundation

/// Where a meeting is. The server's value set is open: what this app doesn't know is `other`.
enum MeetingStatus: Equatable {
    case scheduled, live, completed, cancelled, failed, other

    init(server: String?) {
        switch server {
        case "scheduled": self = .scheduled
        case "in_progress": self = .live
        case "completed": self = .completed
        case "cancelled": self = .cancelled
        case "failed": self = .failed
        default: self = .other
        }
    }
}

/// Someone invited to a meeting.
struct Attendee: Equatable {
    let userID: String?
    let name: String?
    let email: String?
    let avatar: String?
    let isOrganizer: Bool

    var label: String {
        if let name, !name.trimmingCharacters(in: .whitespaces).isEmpty { return name }
        return email ?? ""
    }
}

/// A meeting's newest session, in the history list.
struct LastSession: Equatable {
    let status: String
    let startedAt: Date?
    let durationSeconds: Int?
    let participantCount: Int
    /// `recording`, `processing`, `ready` or `failed`; nil when it wasn't recorded.
    var recordingStatus: String? = nil
}

struct Meeting: Identifiable, Equatable {
    let id: String
    let title: String
    let description: String?
    let organizerID: String
    let organizerName: String?
    let organizerAvatar: String?
    let attendees: [Attendee]
    let audioOnly: Bool
    let status: MeetingStatus
    let waitingRoom: Bool
    let joinCode: String?
    let activeSessionID: String?
    let start: Date?
    let end: Date?
    let createdAt: Date?
    let lastSession: LastSession?

    func isOrganizer(_ userID: String) -> Bool { organizerID == userID }

    /// Still to come or running: it can be joined.
    var canJoin: Bool { status == .scheduled || status == .live }
}

struct MeetingPage {
    let meetings: [Meeting]
    let hasMore: Bool
    let cursor: String?
}

/// A contact of the workspace (WeldCRM), on the People tab, with every field
/// the platform's person panel shows (`person-panel.tsx`).
struct Contact: Identifiable, Equatable {
    let id: String
    let name: String
    let email: String?
    /// The number to call them on: the mobile, else the direct line.
    let phone: String?
    let jobTitle: String?
    let avatar: String?
    var firstName: String?
    var lastName: String?
    var department: String?
    var notes: String?
    var directPhone: String?
    var mobilePhone: String?
    var linkedinURL: String?
    var address: PostalAddress?
    /// Member user ids.
    var ownerID: String?
    var accountManagerID: String?
    /// A built-in status or the slug of one of the workspace's own.
    var status: String?
    var lifecycleStage: String?
    /// A language code (nl, en, …).
    var language: String?
    var tags: [String] = []
}

/// Something logged on a contact: a call, email, meeting, note or task.
struct PersonActivity: Identifiable, Equatable {
    let id: String
    /// call, email, meeting, note or task.
    let type: String
    let subject: String
    let detail: String?
    let date: Date?
}

/// A deal with a contact.
struct PersonDeal: Identifiable, Equatable {
    let id: String
    let name: String
    let company: String?
    let amount: Decimal?
    let currency: String?
    let stage: String?
    /// open, won, lost or abandoned.
    let status: String?
    let closeDate: Date?
}

/// A task linked to a contact, as WeldCRM's task list holds it.
struct PersonTask: Identifiable, Equatable {
    let id: String
    let number: Int?
    let title: String
    let description: String?
    /// backlog, todo, in_progress, review, testing, done or cancelled.
    let status: String
    /// low, medium, high or urgent.
    let priority: String?
    /// `2026-12-18`, or a timestamp.
    let dueDate: String?
    let labels: [String]
    /// daily, weekly, biweekly, monthly, yearly or custom: it comes back once done.
    let repeatFrequency: String?
    let assignees: [TaskPerson]
    /// The company or person it's about.
    let record: TaskRecordRef?
    let createdAt: Date?

    /// Done or cancelled: ticked, as WeldCRM shows it.
    var completed: Bool { status == "done" || status == "cancelled" }

    func with(status: String) -> PersonTask {
        PersonTask(
            id: id, number: number, title: title, description: description, status: status, priority: priority,
            dueDate: dueDate, labels: labels, repeatFrequency: repeatFrequency, assignees: assignees, record: record, createdAt: createdAt
        )
    }
}

/// The company or person a task is about.
struct TaskRecordRef: Equatable {
    let isCompany: Bool
    let id: String
    let name: String?
}

/// A message in the member's mail with a contact.
struct PersonEmail: Identifiable, Equatable {
    let id: String
    let from: String
    let subject: String?
    let preview: String?
    let date: Date?
    let unread: Bool
    let hasAttachments: Bool
}

/// One of those emails opened: who it's from and to, its body and files.
struct EmailAddress: Equatable {
    let email: String
    let name: String?

    /// The name, or the address when there's none.
    var shown: String { name ?? email }
}

struct EmailAttachment: Identifiable, Equatable {
    let id: String
    let fileName: String
    let size: Int
}

struct EmailMessage: Identifiable, Equatable {
    let id: String
    let from: EmailAddress?
    let to: [EmailAddress]
    let cc: [EmailAddress]
    let subject: String?
    let preview: String?
    let textBody: String?
    let htmlBody: String?
    let date: Date?
    let attachments: [EmailAttachment]
}

/// A phone call with a contact.
struct PersonCall: Identifiable, Equatable {
    let id: String
    let inbound: Bool
    let number: String?
    let date: Date?
    /// Seconds.
    let duration: Int?
}

/// A file attached to a contact.
struct PersonFile: Identifiable, Equatable {
    let id: String
    let name: String
    let size: Int64?
    let url: String?
    let date: Date?
}

/// One change to a contact.
struct HistoryEntry: Identifiable, Hashable {
    let id: String
    let text: String
    let by: String?
    let date: Date?
    /// The fields it changed, as the platform's audit panel lists them.
    var changes: [FieldChange] = []
}

/// One field of a change: its value before and after, as text.
struct FieldChange: Hashable {
    let field: String
    let from: String?
    let to: String?
}

/// A record another app keeps, opened from a row of a contact's tabs.
enum LinkedRecord: Hashable {
    /// An activity or a note (WeldCRM).
    case activity(String)
    case deal(String)
    /// A call (WeldCall).
    case call(String)
    case company(String)
    /// An Auditlog entry: the list already holds all of it.
    case change(HistoryEntry)
}

/// An activity or note, as WeldCRM shows it.
struct ActivityDetail: Equatable {
    let id: String
    /// call, email, meeting, note, task, sms, …
    let type: String
    let subject: String
    /// A note's is HTML.
    let description: String?
    let status: String?
    /// The record it's logged on, when that's not the contact.
    let relatedName: String?
    let assignedToID: String?
    let createdAt: Date?
}

/// A deal, as WeldCRM's deal screen shows it.
struct DealDetail: Equatable {
    let id: String
    let name: String
    let description: String?
    let company: String?
    let amount: Decimal?
    let currency: String?
    let stage: String?
    let pipeline: String?
    /// 0 to 100.
    let probability: Int?
    /// open, won, lost or abandoned.
    let status: String?
    let closeDate: Date?
    let closedOn: Date?
    let ownerID: String?
    let leadSource: String?
    let type: String?
    let nextStep: String?
    let tags: [String]
    let createdAt: Date?
}

/// A task's assignee.
struct TaskPerson: Identifiable, Equatable {
    let id: String
    let name: String
    let avatar: String?
}

/// A call, with both ends and how it went.
struct CallDetail: Equatable {
    let id: String
    let inbound: Bool
    let status: String
    let from: String?
    let to: String?
    let startedAt: Date?
    /// Seconds.
    let duration: Int?
    let outcome: String?
}

/// A company in WeldCRM: the fields of the platform's company panel.
struct CompanyDetail: Equatable {
    let id: String
    let name: String
    let industry: String?
    let website: String?
    let email: String?
    let phone: String?
    let description: String?
    let avatar: String?
    let linkedinURL: String?
    let vatNumber: String?
    let registrationNumber: String?
    let employees: String?
    let address: PostalAddress?
    let ownerID: String?
    let accountManagerID: String?
    let status: String?
    let lifecycleStage: String?
    let language: String?
    let tags: [String]
}

/// A postal address; every part optional.
struct PostalAddress: Hashable {
    var line1: String?
    var line2: String?
    var street: String?
    var houseNumber: String?
    var postalCode: String?
    var city: String?
    var state: String?
    var country: String?
}

/// A company a contact works for.
struct PersonCompany: Identifiable, Equatable {
    /// The link's id.
    let id: String
    let companyID: String
    let name: String
    let industry: String?
    let role: String?
    let isPrimary: Bool
    let avatar: String?
}

/// One of the workspace's own contact statuses.
struct ContactStatus: Equatable {
    let slug: String
    let name: String
    /// A hex value or a colour name.
    let color: String?
}

/// A workspace member, who owns or manages contacts.
struct WorkspaceMember: Equatable {
    let userID: String
    let name: String
    let picture: String?
}

struct ContactPage {
    let contacts: [Contact]
    let hasMore: Bool
    let cursor: String?
}

struct ChatMessage: Identifiable, Equatable {
    let id: String
    let authorID: String
    let authorName: String
    let authorAvatar: String?
    let content: String
    let createdAt: Date?
    var attachments: [ChatFile] = []
}

/// A photo or file sent with a chat message; its link is public, so guests open it too.
struct ChatFile: Identifiable, Equatable {
    let id: String
    let fileName: String
    let fileSize: Double
    let mimeType: String
    let url: String

    var isImage: Bool { mimeType.hasPrefix("image/") }
}

/// Someone else's chat message, for a moment over the stage; a mention of you stays longer.
struct ChatNotice: Identifiable, Equatable {
    /// The message's id.
    let id: String
    let name: String
    let text: String
    let mention: Bool
}

/// A guest from the meeting link asking to be let in.
struct WaitingGuest: Identifiable, Equatable {
    let id: String
    let name: String
    let email: String
}

enum RecordingStatus: Equatable {
    case recording, processing, ready, failed, other

    init(server: String?) {
        switch server {
        case "recording": self = .recording
        case "processing", "uploading", "pending": self = .processing
        case "ready": self = .ready
        case "failed": self = .failed
        default: self = .other
        }
    }
}

struct Recording: Equatable {
    let status: RecordingStatus
    let durationSeconds: Int?
    let videoURL: String?
    let audioURL: String?
}

struct TranscriptLine: Equatable {
    let speaker: String?
    let text: String
    let startSeconds: Double?
}

struct Transcript: Equatable {
    let status: String
    let summary: String?
    let lines: [TranscriptLine]

    var isDone: Bool { status == "completed" }
    var isFailed: Bool { status == "failed" }
}

/// An instant meeting, started and joined in one call.
struct InstantMeeting: Equatable {
    let meetingID: String
    let sessionID: String
    let token: String
    let joinCode: String
}

/// What joining a meeting's room gave.
enum JoinResult: Equatable {
    /// In: the session and the LiveKit token for its room.
    case joined(sessionID: String, token: String)
    /// The organizer must join first and hasn't yet.
    case waitingForHost(sessionID: String)
}

/// The join route's 403 for a meeting locked after it started.
struct MeetingLocked: Error {}

/// A meeting code typed or pasted in: the code, and the workspace a link named.
struct JoinTarget: Equatable {
    let code: String
    let workspaceID: String?
}

/// The places the app opens: tabs, a meeting, its room, the new-meeting page, joining by code.
enum MeetRoute: Equatable {
    case upcoming
    case history
    case settings
    case new
    case meeting(String)
    case room(String)
    case join(String?)
}

/// Whose meetings a list shows: the quick filters under the header.
enum MeetingOwner: CaseIterable, Hashable {
    case all, mine, invited
}

/// When, in Upcoming's filter menu.
enum MeetingWhen: CaseIterable, Hashable {
    case anyTime, today, thisWeek
}

/// How to reach someone, in People's filter menu.
enum PersonReach: CaseIterable, Hashable {
    case everyone, withEmail, withPhone
}

/// What the People list is filtered by: how to reach them, and their role.
struct PeopleFilter: Equatable {
    var reach = PersonReach.everyone
    var role: String?

    var active: Bool { reach != .everyone || role != nil }

    func matches(_ contact: Contact) -> Bool {
        switch reach {
        case .everyone: break
        case .withEmail: guard contact.email != nil else { return false }
        case .withPhone: guard contact.phone != nil else { return false }
        }
        if let role, contact.jobTitle != role { return false }
        return true
    }
}

/// Recorded or not, in History's filter menu.
enum MeetingRecorded: CaseIterable, Hashable {
    case any, recorded, notRecorded
}

/// What a meeting list is filtered by.
struct MeetingFilter: Equatable {
    var owner = MeetingOwner.all
    var when = MeetingWhen.anyTime
    var recorded = MeetingRecorded.any

    /// The header's menu is off its defaults (the chips aren't in it).
    var menuActive: Bool { when != .anyTime || recorded != .any }
}

/// The day groups of the Upcoming tab, in the order they show.
enum UpcomingGroup: CaseIterable, Equatable {
    case live, today, tomorrow, later, noDate
}

/// An emoji reaction rising over the stage.
struct RoomReaction: Identifiable, Equatable {
    let id = UUID()
    let emoji: String
    /// Who sent it; nil for this person.
    let name: String?
    let at: Date
    /// Where across the left of the stage it rises, 0 to 1.
    let lane: Double
}
