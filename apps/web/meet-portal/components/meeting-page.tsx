import { PageLoader } from '@weldsuite/ui/components/page-loader'
import { enableMicrophone, isMicrophonePermissionDenied, useLeaveCallGuard, useMicrophoneRecovery, useScreenWakeLock } from '@weldsuite/weldmeet-ui'
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react'
import { EndScreen, UnavailableScreen } from '@/components/end-screens'
import { GuestRoom } from '@/components/guest-room'
import { Landing } from '@/components/landing'
import { usePortal } from '@/components/portal-context'
import { usePreviewMedia, type PreviewMedia } from '@/components/use-preview-media'
import { WaitingRoomScreen, WaitingScreen } from '@/components/waiting-screens'
import { getMeeting, joinMeeting, leaveMeeting } from '@/lib/client/api'
import { createMeetingClient, leaveRoom, roomStateOf, stopLocalMedia, type MeetingClient } from '@/lib/client/meeting-client'
import { guestUserIdFor, writeGuestIdentity } from '@/lib/guest-identity'
import { WAIT_RETRY_MS, canRejoin, holdsRoom, initialJoinState, joinReducer, type Guest, type JoinEvent, type Session } from '@/lib/join-state'

/** How long the page waits to learn whether a removed guest was removed or the meeting ended. */
const KICK_CHECK_MS = 8_000

/** The person colour's seed on the form, before the guest has an id in the meeting. */
function newColorSeed(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : 'guest'
}

function withTimeout<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
  return Promise.race([promise, new Promise<T>((resolve) => setTimeout(() => resolve(fallback), ms))])
}

/**
 * The video client of a joined guest, from the join answer to leaving: made
 * when a session starts, its room events turned into the page's, its camera
 * and microphone released when the guest is out. `client` is set once the
 * client has joined (the waiting room included).
 */
/** The client's own camera as a stream. `_version` counts its video changes, so each change makes a new one. */
function cameraStream(client: MeetingClient | null, _version: number): MediaStream | null {
  const track = client?.self.videoEnabled ? client.self.videoTrack : null
  return track ? new MediaStream([track]) : null
}

function useMeetingClient(session: Session | null, media: PreviewMedia, dispatch: (event: JoinEvent) => void) {
  const [client, setClient] = useState<MeetingClient | null>(null)
  const [isMuted, setIsMuted] = useState(false)
  const [isVideoOff, setIsVideoOff] = useState(false)
  const [selfVersion, setSelfVersion] = useState(0)
  const activeRef = useRef<MeetingClient | null>(null)
  const detachRef = useRef<(() => void) | null>(null)
  // Whether the guest wants their mic on: it survives a browser block, so the mic comes back by itself.
  const micWantedRef = useRef(true)
  const mediaRef = useRef(media)
  useEffect(() => {
    mediaRef.current = media
  })

  /** Stops listening to the active client and forgets it: whatever it says next changes nothing. */
  const detach = useCallback((): MeetingClient | null => {
    const current = activeRef.current
    detachRef.current?.()
    detachRef.current = null
    activeRef.current = null
    return current
  }, [])

  useEffect(() => {
    if (!session) return
    let started: MeetingClient | null = null
    void (async () => {
      const preview = mediaRef.current
      const audio = preview.audioEnabled
      const video = preview.videoEnabled
      // The client takes the camera and microphone over: the preview lets them go first.
      preview.release()
      let c: MeetingClient
      try {
        c = await createMeetingClient(session, { audio, video, noiseSuppression: session.hostControls.noiseCancellation !== false })
      } catch {
        dispatch({ type: 'mediaFailed' })
        return
      }
      started = c
      activeRef.current = c
      const isCurrent = () => activeRef.current === c
      const onJoined = () => {
        if (isCurrent()) dispatch({ type: 'roomJoined' })
      }
      const onWaitlisted = () => {
        if (isCurrent()) dispatch({ type: 'roomWaitlisted' })
      }
      const onLeft = ({ state }: { state?: string }) => {
        if (!isCurrent()) return
        if (state === 'disconnected') {
          dispatch({ type: 'roomReconnecting' })
          return
        }
        detach()
        stopLocalMedia(c)
        dispatch({ type: 'roomLeft', state: state ?? 'failed' })
      }
      c.self.on('roomJoined', onJoined)
      c.self.on('waitlisted', onWaitlisted)
      c.self.on('roomLeft', onLeft)
      detachRef.current = () => {
        c.self.off('roomJoined', onJoined)
        c.self.off('waitlisted', onWaitlisted)
        c.self.off('roomLeft', onLeft)
      }
      try {
        await c.join()
      } catch {
        if (!isCurrent()) return
        detach()
        stopLocalMedia(c)
        dispatch({ type: 'mediaFailed' })
        return
      }
      // A room event during join() may have moved the page on already.
      if (!isCurrent()) return
      micWantedRef.current = audio
      setIsMuted(!c.self.audioEnabled)
      setIsVideoOff(!c.self.videoEnabled)
      setClient(c)
      // An event may have fired inside join(), before anyone listened: the room's own state says where the guest is.
      const roomState = roomStateOf(c)
      if (roomState === 'joined') dispatch({ type: 'roomJoined' })
      else if (roomState === 'waitlisted') dispatch({ type: 'roomWaitlisted' })
    })()
    return () => {
      // The session is over for this page (left, removed, back to the form): the client goes with it.
      if (started && activeRef.current === started) {
        detach()
        stopLocalMedia(started)
        void Promise.resolve()
          .then(() => started?.leave())
          .catch(() => undefined)
      }
      setClient(null)
    }
  }, [session, dispatch, detach])

  // The mic and camera as the client reports them (a host mute, a track that ended).
  useEffect(() => {
    if (!client) return
    const self = client.self
    const onAudio = () => {
      setIsMuted(!self.audioEnabled)
      if (self.audioEnabled) {
        micWantedRef.current = true
        return
      }
      // Off while access is allowed is a real mute; off because the browser blocked it is not.
      void isMicrophonePermissionDenied().then((denied) => {
        if (!denied && !self.audioEnabled) micWantedRef.current = false
      })
    }
    const onVideo = () => {
      setIsVideoOff(!self.videoEnabled)
      setSelfVersion((v) => v + 1)
    }
    self.on('audioUpdate', onAudio)
    self.on('videoUpdate', onVideo)
    return () => {
      self.off('audioUpdate', onAudio)
      self.off('videoUpdate', onVideo)
    }
  }, [client])

  useMicrophoneRecovery(client?.self, {
    isMicWanted: () => micWantedRef.current,
    onLost: () => setIsMuted(true),
    onRestored: ({ enabled }) => setIsMuted(!enabled),
  })

  const toggleMute = useCallback(async () => {
    if (!client) return
    if (client.self.audioEnabled) {
      micWantedRef.current = false
      setIsMuted(true)
      await client.self.disableAudio().catch(() => undefined)
      return
    }
    micWantedRef.current = true
    // Gets a new track when the old one ended (access revoked, then allowed again); reports what really happened.
    const { enabled } = await enableMicrophone(client.self)
    setIsMuted(!enabled)
  }, [client])

  const toggleVideo = useCallback(async () => {
    if (!client) return
    try {
      if (client.self.videoEnabled) await client.self.disableVideo()
      else await client.self.enableVideo()
    } catch {
      // Blocked or no camera: the button shows what the client says.
    }
    setIsVideoOff(!client.self.videoEnabled)
  }, [client])

  /** The guest's own camera in the waiting room, from the client; a new one each time its video changes. */
  const selfStream = useMemo(() => cameraStream(client, selfVersion), [client, selfVersion])

  return { client, isMuted, isVideoOff, toggleMute, toggleVideo, selfStream, detach }
}

/**
 * A meeting's page for a guest: the meeting from its link, the landing page,
 * the waits, the room and the end, as `joinReducer` (lib/join-state.ts) moves
 * between them.
 */
export function MeetingPage({ workspaceId, joinCode }: Readonly<{ workspaceId: string; joinCode: string }>) {
  const { t, fill, appOrigin } = usePortal()
  const [state, dispatch] = useReducer(joinReducer, initialJoinState)
  const [colorSeed] = useState(newColorSeed)
  const media = usePreviewMedia(state.phase === 'landing' || state.phase === 'waiting')
  const session = holdsRoom(state) ? state.session : null
  const room = useMeetingClient(session, media, dispatch)
  const info = 'info' in state ? state.info : null
  const waitingGuest = state.phase === 'waiting' ? state.guest : null
  const resolvingKick = state.phase === 'ended' && state.reason === 'resolving'

  const load = useCallback(() => {
    void getMeeting(workspaceId, joinCode).then((result) =>
      dispatch(result.ok ? { type: 'infoLoaded', info: result.data } : { type: 'infoFailed', code: result.code }),
    )
  }, [workspaceId, joinCode])

  useEffect(load, [load])

  const retry = useCallback(() => {
    dispatch({ type: 'reloading' })
    load()
  }, [load])

  useEffect(() => {
    document.title = info ? fill(t.meta.meetingTitle, { title: info.title || t.landing.defaultTitle }) : t.meta.title
  }, [info, fill, t])

  const join = useCallback(
    async (guest: Guest) => {
      dispatch({ type: 'joinSubmitted', guest })
      const result = await joinMeeting(workspaceId, joinCode, guest)
      if (!result.ok) {
        dispatch({ type: 'joinFailed', code: result.code })
        return
      }
      if (result.data.status !== 'removed' && result.data.status !== 'ended') writeGuestIdentity(guest)
      dispatch({ type: 'joinAnswered', guest, result: result.data })
    },
    [workspaceId, joinCode],
  )

  // No session yet: ask again every five seconds, one request at a time, until there is one.
  useEffect(() => {
    if (!waitingGuest) return
    let cancelled = false
    let timer: ReturnType<typeof setTimeout>
    const ask = async () => {
      const result = await joinMeeting(workspaceId, joinCode, waitingGuest)
      if (cancelled) return
      dispatch(result.ok ? { type: 'joinAnswered', guest: waitingGuest, result: result.data } : { type: 'joinFailed', code: result.code })
      timer = setTimeout(() => void ask(), WAIT_RETRY_MS)
    }
    timer = setTimeout(() => void ask(), WAIT_RETRY_MS)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [waitingGuest, workspaceId, joinCode])

  // Removed or ended for everyone: both arrive as "kicked". The meeting itself tells them apart.
  useEffect(() => {
    if (!resolvingKick) return
    let cancelled = false
    void withTimeout(getMeeting(workspaceId, joinCode), KICK_CHECK_MS, null).then((result) => {
      if (!cancelled) dispatch({ type: 'kickResolved', info: result?.ok ? result.data : null })
    })
    return () => {
      cancelled = true
    }
  }, [resolvingKick, workspaceId, joinCode])

  const leave = useCallback(async () => {
    const client = room.detach()
    const token = session?.guestToken
    if (client) await leaveRoom(client)
    if (token) await leaveMeeting(token)
    dispatch({ type: 'left' })
  }, [room, session])

  const rejoin = useCallback(async () => {
    const result = await getMeeting(workspaceId, joinCode)
    dispatch({ type: 'rejoin', info: result.ok ? result.data : null })
  }, [workspaceId, joinCode])

  const inMeeting = state.phase === 'inMeeting' || state.phase === 'waitingRoom'
  useScreenWakeLock(inMeeting)

  // Reloading or closing the tab in a meeting asks first; once the page goes, the backend hears the guest left.
  useLeaveCallGuard({
    warn: inMeeting,
    onLeave: () => {
      if (session) void leaveMeeting(session.guestToken, { keepalive: true })
    },
  })

  const signInHref = appOrigin ? `${appOrigin}/w/${encodeURIComponent(workspaceId)}/weldmeet/join/${encodeURIComponent(joinCode)}` : null

  switch (state.phase) {
    case 'loading':
      return <PageLoader label={t.loading} />
    case 'unavailable':
      return <UnavailableScreen reason={state.reason} signInHref={signInHref} onRetry={retry} />
    case 'landing':
      return (
        <Landing
          info={state.info}
          workspaceId={workspaceId}
          joinCode={joinCode}
          media={media}
          colorSeed={colorSeed}
          submitting={state.submitting}
          error={state.error}
          onJoin={(guest) => void join(guest)}
        />
      )
    case 'waiting':
      return (
        <WaitingScreen
          reason={state.reason}
          name={state.guest.name}
          colorSeed={guestUserIdFor(state.guest.email)}
          devices={{ stream: media.stream, audioEnabled: media.audioEnabled, videoEnabled: media.videoEnabled, toggleAudio: media.toggleAudio, toggleVideo: media.toggleVideo }}
          onLeave={() => dispatch({ type: 'waitCancelled' })}
        />
      )
    case 'connecting':
      return <PageLoader label={t.connecting} appearDelayMs={0} />
    case 'waitingRoom':
      return (
        <WaitingRoomScreen
          name={state.session.guest.name}
          colorSeed={state.session.guestUserId}
          devices={{
            stream: room.selfStream,
            audioEnabled: !room.isMuted,
            videoEnabled: !room.isVideoOff,
            toggleAudio: () => void room.toggleMute(),
            toggleVideo: () => void room.toggleVideo(),
          }}
          onLeave={() => void leave()}
        />
      )
    case 'inMeeting':
      return room.client ? (
        <GuestRoom
          client={room.client}
          session={state.session}
          colorSeed={state.session.guestUserId}
          isMuted={room.isMuted}
          isVideoOff={room.isVideoOff}
          micBlocked={media.audioPermission === 'denied'}
          cameraBlocked={media.videoPermission === 'denied'}
          toggleMute={() => void room.toggleMute()}
          toggleVideo={() => void room.toggleVideo()}
          reconnecting={state.reconnecting}
          onLeave={() => void leave()}
        />
      ) : (
        <PageLoader label={t.connecting} appearDelayMs={0} />
      )
    case 'ended':
      return state.reason === 'resolving' ? (
        <PageLoader label={t.loading} />
      ) : (
        <EndScreen reason={state.reason} onRejoin={canRejoin(state.reason) ? () => void rejoin() : null} />
      )
  }
}
