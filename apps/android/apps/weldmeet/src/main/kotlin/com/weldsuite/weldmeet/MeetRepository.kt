package com.weldsuite.weldmeet

import java.time.Instant
import org.weldsuite.api.weldmeet.apis.DefaultApi
import org.weldsuite.api.weldmeet.models.CreateMeetingInput
import org.weldsuite.api.weldmeet.models.InstantMeetingInput
import org.weldsuite.api.weldmeet.models.InviteInput
import org.weldsuite.api.weldmeet.models.Invitee
import org.weldsuite.api.weldmeet.models.SendMessageInput
import org.weldsuite.api.weldmeet.models.StartSessionInput
import org.weldsuite.api.weldmeet.models.UpdateMeetingInput
import org.weldsuite.core.AppEnvironment
import org.weldsuite.core.WeldDate
import org.weldsuite.core.api.ApiException
import org.weldsuite.core.api.apiCall
import org.weldsuite.api.weldmeet.models.Attendee as ApiAttendee
import org.weldsuite.api.weldmeet.models.MeetingMessage as ApiMessage
import org.weldsuite.api.weldmeet.models.Meeting as ApiMeeting
import org.weldsuite.api.weldmeet.models.Person as ApiPerson

/** An instant meeting, started and joined in one call. */
data class InstantMeeting(val meetingId: String, val sessionId: String, val token: String, val joinCode: String)

/**
 * WeldMeet's calls. The generated API types are mapped to the app's own
 * models here and nowhere else, so a rename in the generated code stays in
 * this file.
 */
class MeetRepository(private val env: AppEnvironment) {
    private val api: DefaultApi get() = env.api.create()

    /** The contacts the People tab loaded, for the contact's page (the contract has no single-contact read). */
    private val contacts = mutableMapOf<String, Contact>()

    fun cachedContact(id: String): Contact? = contacts[id]

    /** `upcoming`, `history` (with each meeting's last session) or every meeting. */
    suspend fun meetings(view: String?, cursor: String? = null, search: String? = null, personId: String? = null): MeetingPage {
        val page = apiCall {
            api.listMeetings(
                view = view,
                include = if (view == "history") "lastSession" else null,
                search = search?.trim()?.takeIf { it.isNotEmpty() },
                personId = personId,
                cursor = cursor,
                limit = MeetLogic.PAGE_SIZE,
            )
        }
        return MeetingPage(page.data.map(::meeting), page.pagination.hasMore, page.pagination.cursor)
    }

    suspend fun meeting(id: String): Meeting = meeting(apiCall { api.getMeeting(id) }.data)

    suspend fun meetingByCode(code: String): Meeting = meeting(apiCall { api.getMeetingByJoinCode(code) }.data)

    /** Schedules a meeting; its id. */
    suspend fun create(title: String, description: String?, start: Instant?, end: Instant?, audioOnly: Boolean, waitingRoom: Boolean): String {
        val input = CreateMeetingInput(
            title = title.trim(),
            description = description?.trim()?.takeIf { it.isNotEmpty() },
            meetingType = if (audioOnly) "audio" else "video",
            waitingRoom = waitingRoom,
            scheduledStart = start?.let(WeldDate::timestampString),
            scheduledEnd = end?.let(WeldDate::timestampString),
        )
        return apiCall { api.createMeeting(input) }.data.id
    }

    suspend fun startInstant(title: String?): InstantMeeting {
        val started = apiCall { api.startInstantMeeting(InstantMeetingInput(title = title?.trim()?.takeIf { it.isNotEmpty() })) }.data
        return InstantMeeting(started.meetingId, started.sessionId, started.authToken, started.joinCode)
    }

    suspend fun rename(id: String, title: String) {
        apiCall { api.updateMeeting(id, UpdateMeetingInput(title = title.trim())) }
    }

    suspend fun setWaitingRoom(id: String, on: Boolean) {
        apiCall { api.updateMeeting(id, UpdateMeetingInput(waitingRoom = on)) }
    }

    suspend fun cancel(id: String) {
        apiCall { api.cancelMeeting(id) }
    }

    /** Invites [email] and sends the invitation; the meeting's attendees now. */
    suspend fun invite(id: String, email: String, name: String? = null): List<Attendee> {
        val input = InviteInput(invitees = listOf(Invitee(email = email.trim(), name = name)), sendEmail = true)
        return apiCall { api.inviteToMeeting(id, input) }.data.attendees.map(::attendee)
    }

    /** The newest recording; null when the meeting has none. */
    suspend fun recording(id: String): Recording? = apiCall { api.getMeetingRecording(id) }.data?.let {
        Recording(RecordingStatus.of(it.status), it.durationSeconds, it.url, it.audioUrl)
    }

    /** The transcript of the newest recording; null when there is none. */
    suspend fun transcript(id: String): Transcript? {
        val found = try {
            apiCall { api.getMeetingTranscription(id) }.data
        } catch (error: ApiException) {
            if (error.status == 404) return null
            throw error
        }
        val lines = found.segments.orEmpty().mapNotNull { segment ->
            val text = segment.text?.trim()?.takeIf { it.isNotEmpty() } ?: return@mapNotNull null
            TranscriptLine(segment.speakerName ?: segment.speakerLabel, text, segment.startTime)
        }
        val summary = found.summary?.takeIf { found.summaryStatus == null || found.summaryStatus == "completed" }
        return Transcript(found.status, summary?.takeIf { it.isNotBlank() }, lines)
    }

    /**
     * Into the meeting's room: its running session (the web's flow), else a
     * new one this person starts and joins. Someone starting it at the same
     * moment (409) means joining theirs.
     */
    suspend fun join(meetingId: String): JoinResult {
        val active = apiCall { api.getActiveSession(meetingId) }.data
        if (active != null && active.status != "ended") return joinSession(active.id)
        val started = try {
            apiCall { api.startSession(StartSessionInput(meetingId), join = "true") }.data
        } catch (error: ApiException) {
            if (error.status != 409) throw error
            val running = apiCall { api.getActiveSession(meetingId) }.data ?: throw error
            return joinSession(running.id)
        }
        val token = started.authToken ?: return joinSession(started.sessionId)
        return JoinResult.Joined(started.sessionId, token)
    }

    suspend fun joinSession(sessionId: String): JoinResult {
        val joined = apiCall { api.joinSession(sessionId) }.data
        val token = joined.authToken ?: return JoinResult.WaitingForHost(joined.sessionId)
        return JoinResult.Joined(joined.sessionId, token)
    }

    suspend fun leave(sessionId: String) {
        apiCall { api.leaveSession(sessionId) }
    }

    suspend fun end(sessionId: String) {
        apiCall { api.endSession(sessionId) }
    }

    /** The newest chat messages, oldest first. */
    suspend fun messages(meetingId: String): List<ChatMessage> =
        apiCall { api.listMeetingMessages(meetingId, limit = 100) }.data.messages.map(::message).reversed()

    suspend fun send(meetingId: String, content: String): ChatMessage =
        message(apiCall { api.sendMeetingMessage(SendMessageInput(meetingId = meetingId, content = content.trim())) }.data)

    /** Guests waiting to be let into the session. */
    suspend fun waiting(sessionId: String): List<WaitingGuest> =
        apiCall { api.listWaitlist(sessionId = sessionId, status = "pending", limit = 50) }.data.map {
            WaitingGuest(it.id, it.name, it.email)
        }

    suspend fun admit(entryId: String) {
        apiCall { api.admitWaitlistEntry(entryId) }
    }

    suspend fun deny(entryId: String) {
        apiCall { api.denyWaitlistEntry(entryId) }
    }

    suspend fun people(search: String?, cursor: String?): ContactPage {
        val page = apiCall {
            api.listPeople(search = search?.trim()?.takeIf { it.isNotEmpty() }, cursor = cursor, limit = MeetLogic.PAGE_SIZE)
        }
        val found = page.data.map(::contact)
        found.forEach { contacts[it.id] = it }
        return ContactPage(found, page.pagination.hasMore, page.pagination.cursor)
    }

    private fun meeting(m: ApiMeeting): Meeting = Meeting(
        id = m.id,
        title = m.title,
        description = m.description?.takeIf { it.isNotBlank() },
        organizerId = m.organizerId,
        organizerName = m.organizer?.name?.takeIf { it.isNotBlank() },
        organizerAvatar = m.organizer?.avatar,
        attendees = m.attendees.orEmpty().map(::attendee),
        audioOnly = m.meetingType == "audio",
        status = MeetingStatus.of(m.status),
        waitingRoom = m.waitingRoom == true,
        joinCode = m.joinCode?.takeIf { it.isNotBlank() },
        activeSessionId = m.activeSessionId,
        start = WeldDate.parse(m.scheduledStart),
        end = WeldDate.parse(m.scheduledEnd),
        createdAt = WeldDate.parse(m.createdAt),
        lastSession = m.lastSession?.let { s ->
            LastSession(
                status = s.status,
                startedAt = WeldDate.parse(s.startedAt),
                durationSeconds = s.duration,
                participantCount = s.participants.orEmpty().map { it.userId }.distinct().size,
            )
        },
    )

    private fun attendee(a: ApiAttendee): Attendee = Attendee(
        userId = a.userId,
        name = a.name?.takeIf { it.isNotBlank() },
        email = a.email?.takeIf { it.isNotBlank() },
        avatar = a.avatar,
        isOrganizer = a.role == "organizer",
    )

    private fun message(m: ApiMessage): ChatMessage =
        ChatMessage(m.id, m.authorId, m.authorName, m.authorAvatar, m.content, WeldDate.parse(m.createdAt))

    private fun contact(p: ApiPerson): Contact {
        val parts = listOfNotNull(p.firstName, p.lastName).joinToString(" ").trim()
        val name = listOf(p.fullName, p.displayName, parts, p.email).firstOrNull { !it.isNullOrBlank() }.orEmpty()
        return Contact(
            id = p.id,
            name = name,
            email = p.email?.takeIf { it.isNotBlank() },
            phone = (p.mobilePhone ?: p.directPhone)?.takeIf { it.isNotBlank() },
            jobTitle = p.title?.takeIf { it.isNotBlank() },
            avatar = p.avatarUrl,
        )
    }
}
