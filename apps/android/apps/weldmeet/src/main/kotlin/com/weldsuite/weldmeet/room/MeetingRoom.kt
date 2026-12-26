package com.weldsuite.weldmeet.room

import android.Manifest
import android.app.Application
import android.content.pm.PackageManager
import android.os.SystemClock
import androidx.core.content.ContextCompat
import com.weldsuite.weldmeet.ChatMessage
import com.weldsuite.weldmeet.InstantMeeting
import com.weldsuite.weldmeet.JoinResult
import com.weldsuite.weldmeet.MeetLogic
import com.weldsuite.weldmeet.MeetRepository
import com.weldsuite.weldmeet.Meeting
import com.weldsuite.weldmeet.WaitingGuest
import io.livekit.android.events.RoomEvent
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import org.weldsuite.call.AudioRoute
import org.weldsuite.call.CallAudio
import org.weldsuite.call.CallParticipant
import org.weldsuite.call.CallRecovery
import org.weldsuite.call.CallRoom
import org.weldsuite.call.LiveKitServer
import org.weldsuite.core.AppEnvironment
import org.weldsuite.core.api.ApiException

enum class RoomPhase { IDLE, JOINING, WAITING_FOR_HOST, IN_ROOM, ENDED, FAILED }

enum class RoomProblem { UNJOINABLE, LOCKED, FAILED }

/** What the room screen shows. */
data class RoomState(
    val phase: RoomPhase = RoomPhase.IDLE,
    val meetingId: String? = null,
    val sessionId: String? = null,
    val title: String = "",
    val joinCode: String? = null,
    val isHost: Boolean = false,
    val audioOnly: Boolean = false,
    val waitingRoom: Boolean = false,
    val problem: RoomProblem? = null,
    val reconnecting: Boolean = false,
    val micOn: Boolean = true,
    val cameraOn: Boolean = false,
    val frontCamera: Boolean = true,
    val micDenied: Boolean = false,
    val cameraDenied: Boolean = false,
    val participants: List<CallParticipant> = emptyList(),
    val recentSpeakers: List<String> = emptyList(),
    /** `SystemClock.elapsedRealtime()` when the room was joined. */
    val joinedAt: Long? = null,
    val messages: List<ChatMessage> = emptyList(),
    val unread: Int = 0,
    val waiting: List<WaitingGuest> = emptyList(),
) {
    val inMeeting: Boolean get() = phase == RoomPhase.JOINING || phase == RoomPhase.WAITING_FOR_HOST || phase == RoomPhase.IN_ROOM

    /** Whoever shares their screen (the first, when more do). */
    val sharer: CallParticipant? get() = participants.firstOrNull { it.screen != null }
}

/**
 * The meeting the person is in (ADR MEET-007): joining its session over
 * `/api/meeting-sessions`, the LiveKit room (WeldCall's [CallRoom]), the
 * meeting chat and, for the host, the waiting room. One per app, so a
 * meeting keeps going while the person moves through the app or leaves it
 * (in [MeetingService]).
 */
class MeetingRoom(
    private val context: Application,
    private val env: AppEnvironment,
    private val repository: MeetRepository,
) {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private val stateFlow = MutableStateFlow(RoomState())
    val state: StateFlow<RoomState> = stateFlow.asStateFlow()

    val audio = CallAudio(context)
    private val liveKit = LiveKitServer(env)
    private var room: CallRoom? = null

    /** The LiveKit room while in a meeting, for drawing its video. */
    val callRoom: CallRoom? get() = room
    private var jobs = mutableListOf<Job>()
    private var chatOpen = false

    /** Getting back into a room whose connection was lost ([rejoin]). */
    private var rejoining = false

    /** Join [meetingId] as [userId], unless already in it. */
    fun enter(meetingId: String, userId: String) {
        if (stateFlow.value.meetingId == meetingId && stateFlow.value.inMeeting) return
        // One meeting at a time: out of the other first.
        if (stateFlow.value.inMeeting) leave() else reset()
        stateFlow.value = RoomState(phase = RoomPhase.JOINING, meetingId = meetingId)
        launch {
            val meeting = repository.meeting(meetingId)
            describe(meeting, userId)
            val url = liveKit.url() ?: return@launch fail(RoomProblem.UNJOINABLE)
            when (val joined = repository.join(meetingId)) {
                is JoinResult.Joined -> connect(url, joined.sessionId, joined.token)
                is JoinResult.WaitingForHost -> waitForHost(url, meetingId, joined.sessionId)
            }
        }
    }

    /** Into the room of a meeting just started with "Start a meeting now". */
    fun enterInstant(started: InstantMeeting, title: String, userId: String) {
        if (stateFlow.value.inMeeting) leave() else reset()
        stateFlow.value = RoomState(
            phase = RoomPhase.JOINING,
            meetingId = started.meetingId,
            sessionId = started.sessionId,
            title = title,
            joinCode = started.joinCode,
            isHost = true,
        )
        launch {
            val url = liveKit.url() ?: return@launch fail(RoomProblem.UNJOINABLE)
            connect(url, started.sessionId, started.token)
            // The rest of what the room shows (the waiting room setting).
            runCatching { repository.meeting(started.meetingId) }.getOrNull()?.let { describe(it, userId) }
        }
    }

    private fun describe(meeting: Meeting, userId: String) {
        stateFlow.update {
            it.copy(
                title = meeting.title,
                joinCode = meeting.joinCode,
                isHost = meeting.isOrganizer(userId),
                audioOnly = meeting.audioOnly,
                waitingRoom = meeting.waitingRoom,
            )
        }
    }

    /**
     * Asks again every few seconds until the host is in. When the session
     * waited on is gone (400 "Session has ended", 404), it joins the
     * meeting's current session instead; a refusal (403 locked) ends the
     * wait through [launch]. A network failure or a server error (5xx) only
     * skips a round.
     */
    private suspend fun waitForHost(url: String, meetingId: String, sessionId: String) {
        var waitingOn = sessionId
        stateFlow.update { it.copy(phase = RoomPhase.WAITING_FOR_HOST, sessionId = waitingOn) }
        while (scope.isActive && stateFlow.value.phase == RoomPhase.WAITING_FOR_HOST) {
            delay(MeetLogic.WAITING_POLL_MILLIS)
            val joined = try {
                repository.joinSession(waitingOn)
            } catch (error: ApiException) {
                when {
                    MeetLogic.isPassing(error.status) -> null
                    error.status == 400 || error.status == 404 -> try {
                        repository.join(meetingId)
                    } catch (again: ApiException) {
                        if (MeetLogic.isPassing(again.status)) null else throw again
                    }
                    else -> throw error
                }
            }
            if (stateFlow.value.phase != RoomPhase.WAITING_FOR_HOST) return
            when (joined) {
                is JoinResult.Joined -> {
                    connect(url, joined.sessionId, joined.token)
                    return
                }
                is JoinResult.WaitingForHost -> if (joined.sessionId != waitingOn) {
                    waitingOn = joined.sessionId
                    stateFlow.update { it.copy(sessionId = waitingOn) }
                }
                null -> Unit
            }
        }
    }

    private suspend fun connect(url: String, sessionId: String, token: String) {
        val current = CallRoom(context, audio)
        room = current
        // A meeting plays on the speaker until a headset (or the earpiece) is chosen.
        audio.speakerOn = true
        stateFlow.update { it.copy(sessionId = sessionId) }
        jobs += scope.launch { current.events.collect { if (room === current) onEvent(it) } }
        current.connect(url, token)
        val mic = granted(Manifest.permission.RECORD_AUDIO)
        val camera = !stateFlow.value.audioOnly && granted(Manifest.permission.CAMERA)
        // A track that won't start (the camera taken by another app, no
        // usable camera) stays off; the person stays in the room.
        val micOn = mic && quietly { current.setMicrophone(true) }
        val cameraOn = camera && quietly { current.setCamera(true) }
        stateFlow.update {
            it.copy(
                phase = RoomPhase.IN_ROOM,
                joinedAt = SystemClock.elapsedRealtime(),
                micOn = micOn,
                cameraOn = cameraOn,
                micDenied = !mic,
                cameraDenied = !it.audioOnly && !granted(Manifest.permission.CAMERA),
            )
        }
        MeetingService.start(context, stateFlow.value.meetingId.orEmpty(), stateFlow.value.title, video = cameraOn)
        refresh()
        jobs += scope.launch { followRoom() }
        jobs += scope.launch { poll() }
    }

    private fun onEvent(event: RoomEvent) {
        when (event) {
            is RoomEvent.Reconnecting -> stateFlow.update { it.copy(reconnecting = true) }
            is RoomEvent.Reconnected -> stateFlow.update { it.copy(reconnecting = false) }
            is RoomEvent.Disconnected -> when {
                stateFlow.value.phase != RoomPhase.IN_ROOM || rejoining -> Unit
                CallRecovery.isLost(event.reason) -> jobs += scope.launch { rejoin() }
                // The host ended the meeting, or the server removed this person.
                else -> finish(RoomPhase.ENDED)
            }
            else -> refresh()
        }
    }

    /**
     * LiveKit gave up on the connection (a long phone call, no network, the
     * phone asleep) while the meeting goes on: back into the same session
     * with a fresh token, the microphone and camera as they were.
     */
    private suspend fun rejoin() {
        val sessionId = stateFlow.value.sessionId ?: return finish(RoomPhase.ENDED)
        rejoining = true
        stateFlow.update { it.copy(reconnecting = true) }
        for (wait in CallRecovery.REJOIN_DELAYS_MS) {
            delay(wait)
            try {
                val url = liveKit.url() ?: continue
                val joined = repository.joinSession(sessionId) as? JoinResult.Joined ?: continue
                room?.release()
                val current = CallRoom(context, audio)
                room = current
                jobs += scope.launch { current.events.collect { if (room === current) onEvent(it) } }
                current.connect(url, joined.token)
                val wanted = stateFlow.value
                val micOn = wanted.micOn && granted(Manifest.permission.RECORD_AUDIO) && quietly { current.setMicrophone(true) }
                val cameraOn = wanted.cameraOn && granted(Manifest.permission.CAMERA) && quietly { current.setCamera(true) }
                if (!wanted.frontCamera) current.switchCamera(front = false)
                if (current.isDisconnected) continue
                rejoining = false
                stateFlow.update { it.copy(reconnecting = false, micOn = micOn, cameraOn = cameraOn) }
                refresh()
                return
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (error: Exception) {
                // The meeting ended meanwhile, or this person may not come back.
                if (error is ApiException && CallRecovery.isFinal(error.status)) break
            }
        }
        finish(RoomPhase.ENDED)
    }

    /** Who's in the room and who's speaking, four times a second. */
    private suspend fun followRoom() {
        while (scope.isActive && stateFlow.value.phase == RoomPhase.IN_ROOM) {
            refresh()
            delay(250)
        }
    }

    private fun refresh() {
        val current = room ?: return
        val people = current.participants()
        stateFlow.update {
            it.copy(
                participants = people,
                recentSpeakers = MeetLogic.rememberSpeakers(it.recentSpeakers, people.filter { p -> p.speaking }.map { p -> p.key }),
            )
        }
    }

    /** The chat and, for the host of a meeting with a waiting room, who's waiting. */
    private suspend fun poll() {
        while (scope.isActive && stateFlow.value.phase == RoomPhase.IN_ROOM) {
            val snapshot = stateFlow.value
            val meetingId = snapshot.meetingId
            if (meetingId != null) {
                runCatching { repository.messages(meetingId) }.getOrNull()?.let(::takeMessages)
            }
            val sessionId = snapshot.sessionId
            if (snapshot.isHost && snapshot.waitingRoom && sessionId != null) {
                runCatching { repository.waiting(sessionId) }.getOrNull()?.let { guests ->
                    stateFlow.update { it.copy(waiting = guests) }
                }
            }
            delay(MeetLogic.ROOM_POLL_MILLIS)
        }
    }

    private fun takeMessages(incoming: List<ChatMessage>) {
        stateFlow.update {
            val merged = MeetLogic.mergeMessages(it.messages, incoming)
            val added = merged.count { message -> it.messages.none { old -> old.id == message.id } }
            // The first load is history, not news.
            val news = if (it.messages.isEmpty() || chatOpen) 0 else added
            it.copy(messages = merged, unread = it.unread + news)
        }
    }

    fun toggleMic() {
        val current = room ?: return
        if (!granted(Manifest.permission.RECORD_AUDIO)) {
            stateFlow.update { it.copy(micDenied = true) }
            return
        }
        val next = !stateFlow.value.micOn
        stateFlow.update { it.copy(micOn = next, micDenied = false) }
        // The rejoin turns it on or off.
        if (rejoining) return
        changeTrack(current, { current.setMicrophone(next) }) { on ->
            stateFlow.update { it.copy(micOn = on && next) }
        }
    }

    fun toggleCamera() {
        val current = room ?: return
        if (!granted(Manifest.permission.CAMERA)) {
            stateFlow.update { it.copy(cameraDenied = true) }
            return
        }
        val next = !stateFlow.value.cameraOn
        stateFlow.update { it.copy(cameraOn = next, cameraDenied = false) }
        if (rejoining) {
            // The rejoin sends the camera. The service gets its type here, while the app
            // is on screen: Android refuses it from the background, which stops the service.
            MeetingService.start(context, stateFlow.value.meetingId.orEmpty(), stateFlow.value.title, video = next)
            return
        }
        changeTrack(current, { current.setCamera(next) }) { on ->
            stateFlow.update { it.copy(cameraOn = on && next) }
            MeetingService.start(context, stateFlow.value.meetingId.orEmpty(), stateFlow.value.title, video = on && next)
            refresh()
        }
    }

    fun flipCamera() {
        val current = room ?: return
        val front = !stateFlow.value.frontCamera
        if (current.switchCamera(front)) stateFlow.update { it.copy(frontCamera = front) }
    }

    fun chooseRoute(route: AudioRoute) {
        audio.choose(route)
    }

    /** The person answered the permission prompt: what they granted while already in the room comes on. */
    fun permissionsChanged() {
        val before = stateFlow.value
        val mic = granted(Manifest.permission.RECORD_AUDIO)
        stateFlow.update {
            it.copy(micDenied = !mic, cameraDenied = !it.audioOnly && !granted(Manifest.permission.CAMERA))
        }
        val current = room ?: return
        if (before.phase != RoomPhase.IN_ROOM || !mic || !before.micDenied || before.micOn) return
        stateFlow.update { it.copy(micOn = true) }
        changeTrack(current, { current.setMicrophone(true) }) { on ->
            stateFlow.update { it.copy(micOn = on) }
            MeetingService.start(context, stateFlow.value.meetingId.orEmpty(), stateFlow.value.title, video = stateFlow.value.cameraOn)
        }
    }

    fun chatVisible(visible: Boolean) {
        chatOpen = visible
        if (visible) stateFlow.update { it.copy(unread = 0) }
    }

    /** Sends to the meeting chat; false when it didn't go. */
    suspend fun send(text: String): Boolean {
        val meetingId = stateFlow.value.meetingId ?: return false
        if (text.isBlank()) return false
        return try {
            val sent = repository.send(meetingId, text)
            stateFlow.update { it.copy(messages = MeetLogic.mergeMessages(it.messages, listOf(sent))) }
            true
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            false
        }
    }

    /** Admit or deny a guest; false when it didn't work (someone else decided first). */
    suspend fun decide(guest: WaitingGuest, admit: Boolean): Boolean {
        val ok = runCatching { if (admit) repository.admit(guest.id) else repository.deny(guest.id) }.isSuccess
        stateFlow.update { state -> state.copy(waiting = state.waiting.filter { it.id != guest.id }) }
        return ok
    }

    /** Out of the meeting; it goes on for the others. */
    fun leave() {
        val sessionId = stateFlow.value.sessionId
        val wasIn = stateFlow.value.inMeeting
        reset()
        if (wasIn && sessionId != null) env.scope.launch { runCatching { repository.leave(sessionId) } }
    }

    /** The host ends the meeting for everyone. */
    suspend fun endForAll(): Boolean {
        val sessionId = stateFlow.value.sessionId ?: return false
        val ended = runCatching { repository.end(sessionId) }.isSuccess
        if (ended) reset()
        return ended
    }

    /** The ended or failed screen was seen. */
    fun dismiss() {
        if (!stateFlow.value.inMeeting) reset()
    }

    private fun fail(problem: RoomProblem) {
        finish(RoomPhase.FAILED)
        stateFlow.update { it.copy(problem = problem) }
    }

    private fun finish(phase: RoomPhase) {
        tearDown()
        stateFlow.update { it.copy(phase = phase, participants = emptyList(), reconnecting = false) }
    }

    private fun reset() {
        tearDown()
        stateFlow.value = RoomState()
    }

    private fun tearDown() {
        jobs.forEach { it.cancel() }
        jobs = mutableListOf()
        room?.release()
        room = null
        audio.choose(null)
        chatOpen = false
        rejoining = false
        MeetingService.stop(context)
    }

    /**
     * Turns a track of [current] on or off, then hands [done] whether it is
     * on. The job is one of [jobs], so leaving cancels it, and [done] is
     * skipped when the room changed meanwhile: a late answer can't bring
     * back the call notification of a meeting already left.
     */
    private fun changeTrack(current: CallRoom, change: suspend () -> Boolean, done: (Boolean) -> Unit) {
        jobs.removeAll { it.isCompleted }
        jobs += scope.launch {
            val on = quietly(change)
            if (room === current) done(on)
        }
    }

    /** A LiveKit track change; false when it threw (camera busy, room released). */
    private suspend fun quietly(change: suspend () -> Boolean): Boolean =
        try {
            change()
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            false
        }

    /** Runs a step of joining; a failure ends it with the reason. */
    private fun launch(block: suspend () -> Unit) {
        jobs += scope.launch {
            try {
                block()
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (error: Exception) {
                // The join route's 403 for a meeting locked after it started.
                val api = error as? ApiException
                val locked = api?.status == 403 && api.message?.contains("locked", ignoreCase = true) == true
                fail(if (locked) RoomProblem.LOCKED else RoomProblem.FAILED)
            }
        }
    }

    private fun granted(permission: String): Boolean =
        ContextCompat.checkSelfPermission(context, permission) == PackageManager.PERMISSION_GRANTED
}
