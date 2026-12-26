package com.weldsuite.weldmeet

import java.math.BigDecimal
import java.time.Instant
import java.time.LocalDate
import org.weldsuite.core.WorkspaceClock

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

/** A contact of the workspace (WeldCRM), with every field the platform's person panel shows (`person-panel.tsx`). */
data class Contact(
    val id: String,
    val name: String,
    val email: String?,
    /** The number to call them on: the mobile, else the direct line. */
    val phone: String?,
    val jobTitle: String?,
    val avatar: String?,
    val firstName: String? = null,
    val lastName: String? = null,
    val department: String? = null,
    val notes: String? = null,
    val directPhone: String? = null,
    val mobilePhone: String? = null,
    val linkedinUrl: String? = null,
    val address: PostalAddress? = null,
    /** Member user ids. */
    val ownerId: String? = null,
    val accountManagerId: String? = null,
    /** A built-in status, or the slug of one of the workspace's own. */
    val status: String? = null,
    val lifecycleStage: String? = null,
    /** A language code (nl, en, …). */
    val language: String? = null,
    val tags: List<String> = emptyList(),
)

data class PostalAddress(
    val line1: String? = null,
    val line2: String? = null,
    val street: String? = null,
    val houseNumber: String? = null,
    val postalCode: String? = null,
    val city: String? = null,
    val state: String? = null,
    val country: String? = null,
)

/** One of the workspace's own contact statuses. */
data class ContactStatus(val slug: String, val name: String, val color: String?)

data class WorkspaceMember(val userId: String, val name: String, val picture: String?)

/** A company a contact works for. */
data class PersonCompany(
    val id: String,
    val companyId: String,
    val name: String,
    val industry: String?,
    val role: String?,
    val isPrimary: Boolean,
    val avatar: String?,
)

/** An activity or a note about a contact. */
data class PersonActivity(val id: String, val type: String, val subject: String, val detail: String?, val date: Instant?)

data class PersonDeal(
    val id: String,
    val name: String,
    val company: String?,
    val amount: BigDecimal?,
    val currency: String?,
    val stage: String?,
    val status: String?,
)

data class PersonTask(
    val id: String,
    val title: String,
    val status: String,
    val priority: String?,
    /** As the server sent it; its day is in the workspace's time zone ([due]). */
    val dueDate: String?,
    /** The company it's about, when it isn't only about the contact. */
    val company: String?,
) {
    val completed: Boolean get() = status == "done"
    val due: LocalDate? get() = WorkspaceClock.day(dueDate)

    /** Its day has passed; a task due today isn't late yet. */
    fun isOverdue(today: LocalDate): Boolean = !completed && status != "cancelled" && due?.isBefore(today) == true
}

data class PersonEmail(
    val id: String,
    val from: String,
    val subject: String?,
    val preview: String?,
    val date: Instant?,
    val unread: Boolean,
)

data class PersonCall(val id: String, val inbound: Boolean, val number: String?, val date: Instant?, val durationSeconds: Int?)

data class PersonFile(val id: String, val name: String, val size: Long?, val mimeType: String?, val url: String?, val date: Instant?)

/** One change to a contact, in the audit log's words. */
data class HistoryEntry(val id: String, val text: String, val by: String?, val date: Instant?)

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
