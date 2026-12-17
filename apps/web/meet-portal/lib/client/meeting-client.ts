/**
 * The video client of a joined guest: RealtimeKit's, or the LiveKit adapter
 * of @weldsuite/weldmeet-ui when the join answer names LiveKit (it answers to
 * the same client surface). Each is loaded only when a guest joins, so the
 * landing page carries neither.
 */
import type RealtimeKitClient from '@cloudflare/realtimekit'
import { videoJoinTarget } from '@weldsuite/weldmeet-ui/providers/video-provider'
import type { JoinedSession } from '@/lib/contract'

export type MeetingClient = RealtimeKitClient

/** How long a deliberate leave waits for the video client before telling the backend anyway. */
const LEAVE_TIMEOUT_MS = 2_000

/** A client for the join answer, not connected yet: call `join()`. */
export async function createMeetingClient(
  session: Pick<JoinedSession, 'authToken' | 'videoProvider' | 'videoUrl'>,
  media: { audio: boolean; video: boolean; noiseSuppression: boolean },
): Promise<MeetingClient> {
  const target = videoJoinTarget(session.videoProvider, session.videoUrl)
  if (target.provider === 'livekit') {
    const { initLiveKitMeeting } = await import('@weldsuite/weldmeet-ui/providers/livekit')
    return initLiveKitMeeting<MeetingClient>({
      url: target.url,
      token: session.authToken,
      defaults: { audio: media.audio, video: media.video },
      noiseSuppression: media.noiseSuppression,
    })
  }
  const { default: RealtimeKit } = await import('@cloudflare/realtimekit')
  return RealtimeKit.init({
    authToken: session.authToken,
    defaults: {
      audio: media.audio,
      video: media.video,
      mediaConfiguration: { audio: { noiseSupression: media.noiseSuppression } },
    },
  })
}

/** The room's own state after `join()`: an event may have fired before the page listened. */
export function roomStateOf(client: MeetingClient): string | undefined {
  return (client.self as unknown as { roomState?: string }).roomState
}

/**
 * Stops the guest's camera, microphone and screen share. RealtimeKit's
 * `leave()` does not reliably stop them, which would leave the browser's
 * camera light on. Each getter may throw while its media is off.
 */
export function stopLocalMedia(client: MeetingClient | null): void {
  if (!client) return
  const self = client.self as unknown as {
    videoTrack?: MediaStreamTrack
    audioTrack?: MediaStreamTrack
    rawVideoTrack?: MediaStreamTrack
    rawAudioTrack?: MediaStreamTrack
    screenShareTracks?: { video?: MediaStreamTrack; audio?: MediaStreamTrack }
  }
  const stop = (read: () => MediaStreamTrack | undefined) => {
    try {
      read()?.stop()
    } catch {
      // Not there, or already stopped.
    }
  }
  stop(() => self.videoTrack)
  stop(() => self.audioTrack)
  stop(() => self.rawVideoTrack)
  stop(() => self.rawAudioTrack)
  stop(() => self.screenShareTracks?.video)
  stop(() => self.screenShareTracks?.audio)
}

/** Leaves the room, waiting at most two seconds: a dead connection must not hold the guest up. */
export async function leaveRoom(client: MeetingClient): Promise<void> {
  stopLocalMedia(client)
  await Promise.race([
    Promise.resolve()
      .then(() => client.leave())
      .catch(() => undefined),
    new Promise((resolve) => setTimeout(resolve, LEAVE_TIMEOUT_MS)),
  ])
}
