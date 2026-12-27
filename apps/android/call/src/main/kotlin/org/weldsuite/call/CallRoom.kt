package org.weldsuite.call

import android.content.Context
import io.livekit.android.AudioOptions
import io.livekit.android.LiveKit
import io.livekit.android.LiveKitOverrides
import io.livekit.android.RoomOptions
import io.livekit.android.events.DisconnectReason
import io.livekit.android.events.RoomEvent
import io.livekit.android.renderer.TextureViewRenderer
import io.livekit.android.room.Room
import io.livekit.android.room.participant.Participant
import io.livekit.android.room.track.CameraPosition
import io.livekit.android.room.track.LocalVideoTrack
import io.livekit.android.room.track.Track
import io.livekit.android.room.track.VideoTrack
import kotlinx.coroutines.flow.Flow

/** Someone in the room, as the call screens draw them. */
data class CallParticipant(
    /** Stable while they stay in the room (LiveKit's participant sid). */
    val key: String,
    /** Who they are to the server: the WeldSuite user id (`custom_participant_id`). */
    val identity: String?,
    val name: String?,
    val isLocal: Boolean,
    val speaking: Boolean,
    val micOn: Boolean,
    /** Their camera, when it's on. */
    val camera: VideoTrack?,
    /** The screen they share, when they do. */
    val screen: VideoTrack?,
)

/** What a call does after its connection is gone: LiveKit restores a short drop itself, and gives up after about a minute. */
object CallRecovery {
    /**
     * The waits before each attempt to get back in: at once, then backing off
     * to every 15 seconds, for about five minutes. A phone call can take the
     * mobile network away for as long as it lasts.
     */
    val REJOIN_DELAYS_MS = listOf(0L, 1_000L, 2_000L, 4_000L, 8_000L) + List(20) { 15_000L }

    /**
     * Whether a room left for [reason] was only lost (no network, the phone
     * asleep), so the call goes on and can be joined again. Not when this
     * phone left, someone removed it, or the room was closed.
     */
    fun isLost(reason: DisconnectReason): Boolean = when (reason) {
        DisconnectReason.CLIENT_INITIATED,
        DisconnectReason.DUPLICATE_IDENTITY,
        DisconnectReason.PARTICIPANT_REMOVED,
        DisconnectReason.ROOM_DELETED,
        DisconnectReason.ROOM_CLOSED,
        -> false
        else -> true
    }

    /**
     * Whether the server's refusal to join again ([status]) is final: the call
     * ended or this person may not come back. No answer, a server error and
     * a rate limit pass.
     */
    fun isFinal(status: Int?): Boolean = status != null && status in 400..499 && status != 408 && status != 429
}

/**
 * One LiveKit room: joined with the server's token, the phone's microphone
 * and camera published into it, and what the others send. The call's audio
 * goes through [audio]. Every call runs on the caller's main scope; [release]
 * leaves the room for good.
 */
class CallRoom(context: Context, val audio: CallAudio) {
    val room: Room = LiveKit.create(
        context.applicationContext,
        RoomOptions(adaptiveStream = true, dynacast = true),
        LiveKitOverrides(audioOptions = AudioOptions(audioHandler = audio)),
    )

    /** What happens in the room: people joining and leaving, tracks, reconnects, the end. */
    val events: Flow<RoomEvent> get() = room.events.events

    suspend fun connect(url: String, token: String) {
        room.connect(url, token)
    }

    /** Out of the room: left, removed, or the connection is gone for good. */
    val isDisconnected: Boolean get() = room.state == Room.State.DISCONNECTED

    /** Someone else is in the room. */
    val hasOthers: Boolean get() = room.remoteParticipants.isNotEmpty()

    val micEnabled: Boolean get() = isPublished(Track.Source.MICROPHONE)

    val cameraEnabled: Boolean get() = isPublished(Track.Source.CAMERA)

    /**
     * Whether this phone sends [source] now, from the publication itself.
     * LiveKit's own `isMicrophoneEnabled` and `isCameraEnabled` follow a moment
     * later: read right after turning one on they still say off.
     */
    private fun isPublished(source: Track.Source): Boolean =
        room.localParticipant.getTrackPublication(source)?.muted == false

    /** Turn the microphone on or off; whether it is on afterwards. */
    suspend fun setMicrophone(enabled: Boolean): Boolean {
        room.localParticipant.setMicrophoneEnabled(enabled)
        return micEnabled
    }

    /** Turn the camera on or off; whether it is on afterwards. */
    suspend fun setCamera(enabled: Boolean): Boolean {
        room.localParticipant.setCameraEnabled(enabled)
        return cameraEnabled
    }

    /** Switch the camera to the front ([front]) or the back one; false when it didn't. */
    fun switchCamera(front: Boolean): Boolean {
        val track = localCamera() as? LocalVideoTrack ?: return false
        return runCatching { track.switchCamera(null, if (front) CameraPosition.FRONT else CameraPosition.BACK) }.isSuccess
    }

    /** The phone's own camera, while it's on. */
    fun localCamera(): VideoTrack? = room.localParticipant.getTrackPublication(Track.Source.CAMERA)?.track as? VideoTrack

    /** The other people's video, cameras and screens, that isn't muted. */
    fun remoteVideoTracks(): List<VideoTrack> = room.remoteParticipants.values.flatMap { participant ->
        participant.videoTrackPublications.mapNotNull { (publication, track) ->
            (track as? VideoTrack)?.takeIf { !publication.muted }
        }
    }

    /** Everyone in the room: this phone first, then the others in the order they joined. */
    fun participants(): List<CallParticipant> {
        val others = room.remoteParticipants.values.sortedBy { it.joinedAt ?: Long.MAX_VALUE }
        return listOf(describe(room.localParticipant, isLocal = true)) + others.map { describe(it, isLocal = false) }
    }

    /** Who is speaking now, loudest first ([CallParticipant.key]s). */
    fun activeSpeakers(): List<String> = room.activeSpeakers.map { it.sid.value }

    /** Make [view] able to draw this room's video. */
    fun initRenderer(view: TextureViewRenderer) {
        room.initVideoRenderer(view)
    }

    /** Leave the room and free it. */
    fun release() {
        runCatching {
            room.disconnect()
            room.release()
        }
    }

    private fun describe(participant: Participant, isLocal: Boolean) = CallParticipant(
        key = participant.sid.value,
        identity = participant.identity?.value,
        name = participant.name?.takeIf { it.isNotBlank() },
        isLocal = isLocal,
        speaking = participant.isSpeaking,
        micOn = participant.isMicrophoneEnabled,
        camera = participant.video(Track.Source.CAMERA),
        screen = participant.video(Track.Source.SCREEN_SHARE),
    )

    private fun Participant.video(source: Track.Source): VideoTrack? {
        val publication = getTrackPublication(source) ?: return null
        if (publication.muted) return null
        return publication.track as? VideoTrack
    }
}
