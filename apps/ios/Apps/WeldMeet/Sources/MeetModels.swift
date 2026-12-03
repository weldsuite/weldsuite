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

/// A contact of the workspace (WeldCRM), on the People tab.
struct Contact: Identifiable, Equatable {
    let id: String
    let name: String
    let email: String?
    let phone: String?
    let jobTitle: String?
    let avatar: String?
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

/// The day groups of the Upcoming tab, in the order they show.
enum UpcomingGroup: CaseIterable, Equatable {
    case live, today, tomorrow, later, noDate
}
