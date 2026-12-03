package com.weldsuite.weldmeet

import java.time.Instant

/** Where a meeting is. The server's value set is open: what this app doesn't know is [OTHER]. */
enum class MeetingStatus {
    SCHEDULED, LIVE, COMPLETED, CANCELLED, FAILED, OTHER;

    companion object {
        fun of(raw: String?): MeetingStatus = when (raw) {
            "scheduled" -> SCHEDULED
            "in_progress" -> LIVE
            "completed" -> COMPLETED
            "cancelled" -> CANCELLED
            "failed" -> FAILED
            else -> OTHER
        }
    }
}

/** Someone invited to a meeting. */
data class Attendee(
    val userId: String?,
    val name: String?,
    val email: String?,
    val avatar: String?,
    val isOrganizer: Boolean,
) {
    val label: String get() = name?.takeIf { it.isNotBlank() } ?: email.orEmpty()
}

/** A meeting's newest session, in the history list. */
data class LastSession(
    val status: String,
    val startedAt: Instant?,
    val durationSeconds: Int?,
    val participantCount: Int,
)

data class Meeting(
    val id: String,
    val title: String,
    val description: String?,
    val organizerId: String,
    val organizerName: String?,
    val organizerAvatar: String?,
    val attendees: List<Attendee>,
    val audioOnly: Boolean,
    val status: MeetingStatus,
    val waitingRoom: Boolean,
    val joinCode: String?,
    val activeSessionId: String?,
    val start: Instant?,
    val end: Instant?,
    val createdAt: Instant?,
    val lastSession: LastSession?,
) {
    fun isOrganizer(userId: String): Boolean = organizerId == userId

    /** Still to come or running: it can be joined. */
    val canJoin: Boolean get() = status == MeetingStatus.SCHEDULED || status == MeetingStatus.LIVE
}

data class MeetingPage(val meetings: List<Meeting>, val hasMore: Boolean, val cursor: String?)

/** A contact of the workspace (WeldCRM), on the People tab. */
data class Contact(
    val id: String,
    val name: String,
    val email: String?,
    val phone: String?,
    val jobTitle: String?,
    val avatar: String?,
)

data class ContactPage(val contacts: List<Contact>, val hasMore: Boolean, val cursor: String?)

data class ChatMessage(
    val id: String,
    val authorId: String,
    val authorName: String,
    val authorAvatar: String?,
    val content: String,
    val createdAt: Instant?,
)

/** A guest from the meeting link asking to be let in. */
data class WaitingGuest(val id: String, val name: String, val email: String)

enum class RecordingStatus {
    RECORDING, PROCESSING, READY, FAILED, OTHER;

    companion object {
        fun of(raw: String?): RecordingStatus = when (raw) {
            "recording" -> RECORDING
            "processing", "uploading", "pending" -> PROCESSING
            "ready" -> READY
            "failed" -> FAILED
            else -> OTHER
        }
    }
}

data class Recording(val status: RecordingStatus, val durationSeconds: Int?, val videoUrl: String?, val audioUrl: String?)

data class TranscriptLine(val speaker: String?, val text: String, val startSeconds: Double?)

data class Transcript(val status: String, val summary: String?, val lines: List<TranscriptLine>) {
    val isDone: Boolean get() = status == "completed"
    val isFailed: Boolean get() = status == "failed"
}

/** What joining a meeting's room gave. */
sealed interface JoinResult {
    /** In: the session and the LiveKit token for its room. */
    data class Joined(val sessionId: String, val token: String) : JoinResult

    /** The organizer must join first and hasn't yet. */
    data class WaitingForHost(val sessionId: String) : JoinResult
}

/** A meeting code typed or pasted in: the code, and the workspace a link named. */
data class JoinTarget(val code: String, val workspaceId: String?)

/** The places the app opens: tabs, a meeting, its room, the new-meeting page, joining by code. */
sealed interface MeetRoute {
    data object Upcoming : MeetRoute
    data object History : MeetRoute
    data object Settings : MeetRoute
    data object New : MeetRoute
    data class Meeting(val id: String) : MeetRoute
    data class Room(val id: String) : MeetRoute
    data class Join(val code: String?) : MeetRoute
}
