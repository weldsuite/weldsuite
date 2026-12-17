import {
  MeetingRoomView,
  MeetingToaster,
  PeopleEntityListPanel,
  type MeetingPeer,
  type MeetingRoomViewProps,
  type RecordingState,
  type ViewMode,
} from '@weldsuite/weldmeet-ui'
import { X } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { GuestChat } from '@/components/guest-chat'
import { usePortal } from '@/components/portal-context'
import type { MeetingClient } from '@/lib/client/meeting-client'
import type { HostControlSwitches } from '@/lib/contract'
import { broadcastSwitches, roomHostControls } from '@/lib/host-controls'
import type { Session } from '@/lib/join-state'

type Caption = NonNullable<MeetingRoomViewProps['captions']>[number]
type ChatSlot = NonNullable<MeetingRoomViewProps['chatPanelSlot']>

/** A transcript frame of RealtimeKit's AI channel, which its published types leave out. */
interface Transcript {
  id?: string
  peerId?: string
  name?: string
  transcript?: string
  isPartialTranscript?: boolean
}
type ClientWithAi = MeetingClient & {
  ai?: {
    on?: (event: 'transcript', handler: (t: Transcript) => void) => void
    off?: (event: 'transcript', handler: (t: Transcript) => void) => void
  }
}

/** The recorder's state, for everyone: a guest always sees that the meeting is recorded. `notice` counts the starts. */
function useRecording(client: MeetingClient) {
  const [state, setState] = useState<RecordingState>('IDLE')
  const [notice, setNotice] = useState(0)
  useEffect(() => {
    const recording = client.recording
    if (!recording) return
    let current: RecordingState = 'IDLE'
    const apply = (next: RecordingState) => {
      const was = current === 'RECORDING' || current === 'PAUSED'
      current = next
      setState(next)
      if (next === 'RECORDING' && !was) setNotice((n) => n + 1)
    }
    apply((recording.recordingState as RecordingState | undefined) ?? 'IDLE')
    recording.on?.('recordingUpdate', apply)
    return () => {
      recording.off?.('recordingUpdate', apply)
    }
  }, [client])
  return { state, isRecording: state === 'RECORDING' || state === 'PAUSED', notice }
}

/** The people in the room and their live captions, kept in step with the client's events. */
function useRoomPeople(client: MeetingClient, onSwitches: (switches: HostControlSwitches) => void) {
  const [participants, setParticipants] = useState<MeetingPeer[]>([])
  const [raised, setRaised] = useState<Set<string>>(() => new Set())
  const [captions, setCaptions] = useState<Caption[]>([])

  useEffect(() => {
    const c = client as ClientWithAi
    const joined = c.participants.joined
    const refresh = () => setParticipants([c.self, ...joined.toArray()] as MeetingPeer[])
    // The peers listened to, so a peer who has left is let go of too.
    let watched: ReturnType<typeof joined.toArray> = []
    const watchScreens = (on: boolean) => {
      for (const peer of watched) peer.off?.('screenShareUpdate', refresh)
      watched = on ? joined.toArray() : []
      for (const peer of watched) peer.on?.('screenShareUpdate', refresh)
    }
    const membership = () => {
      watchScreens(false)
      refresh()
      watchScreens(true)
    }
    const onTranscript = (t: Transcript) => {
      if (!t.transcript || !t.peerId) return
      const at = Date.now()
      setCaptions((previous) => {
        const last = previous.at(-1)
        if (last && last.peerId === t.peerId && last.isPartial) {
          return [...previous.slice(0, -1), { ...last, text: t.transcript ?? '', isPartial: t.isPartialTranscript !== false, at }]
        }
        const next = [
          ...previous,
          { id: t.id ?? `caption-${at}`, peerId: t.peerId ?? '', speakerName: t.name ?? '', text: t.transcript ?? '', isPartial: t.isPartialTranscript !== false, at },
        ]
        return next.slice(-5)
      })
    }
    const onBroadcast = (message: { type: string; payload?: Record<string, unknown> }) => {
      if (message.type === 'call:hand-raised' || message.type === 'call:hand-lowered') {
        const peerId = message.payload?.peerId
        // The client echoes our own broadcast: toggleHandRaise already counted it.
        if (typeof peerId !== 'string' || !peerId || peerId === c.self.id) return
        setRaised((previous) => {
          const next = new Set(previous)
          if (message.type === 'call:hand-raised') next.add(peerId)
          else next.delete(peerId)
          return next
        })
        return
      }
      if (message.type === 'call:host-controls-updated') {
        const switches = broadcastSwitches(message.payload)
        if (switches) onSwitches(switches)
      }
    }

    refresh()
    watchScreens(true)
    c.self.on('audioUpdate', refresh)
    c.self.on('videoUpdate', refresh)
    c.self.on('screenShareUpdate', refresh)
    joined.on('participantJoined', membership)
    joined.on('participantLeft', membership)
    // The host muting someone flips a remote's mic: the tiles follow.
    joined.on('audioUpdate', refresh)
    joined.on('videoUpdate', refresh)
    c.participants.on('broadcastedMessage', onBroadcast)
    c.ai?.on?.('transcript', onTranscript)
    return () => {
      watchScreens(false)
      c.self.off('audioUpdate', refresh)
      c.self.off('videoUpdate', refresh)
      c.self.off('screenShareUpdate', refresh)
      joined.off('participantJoined', membership)
      joined.off('participantLeft', membership)
      joined.off('audioUpdate', refresh)
      joined.off('videoUpdate', refresh)
      c.participants.off('broadcastedMessage', onBroadcast)
      c.ai?.off?.('transcript', onTranscript)
    }
  }, [client, onSwitches])

  return { participants, raised, setRaised, captions }
}

/** Follows the browser's own fullscreen state, so leaving it with Escape flips the menu back. */
function useFullscreen() {
  const [isFullscreen, setIsFullscreen] = useState(false)
  useEffect(() => {
    const onChange = () => setIsFullscreen(document.fullscreenElement !== null)
    document.addEventListener('fullscreenchange', onChange)
    onChange()
    return () => document.removeEventListener('fullscreenchange', onChange)
  }, [])
  const toggle = useCallback(() => {
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined)
    else void document.documentElement.requestFullscreen().catch(() => undefined)
  }, [])
  return { isFullscreen, toggle }
}

interface GuestRoomProps {
  client: MeetingClient
  session: Session
  colorSeed: string
  isMuted: boolean
  isVideoOff: boolean
  micBlocked: boolean
  cameraBlocked: boolean
  toggleMute: () => void
  toggleVideo: () => void
  reconnecting: boolean
  onLeave: () => void
}

/**
 * The meeting for a guest: the shared MeetingRoomView, as a participant who
 * is not the organizer (no host controls, no recording controls), with the
 * people panel and the meeting chat on the guest routes.
 */
export function GuestRoom({ client, session, colorSeed, isMuted, isVideoOff, micBlocked, cameraBlocked, toggleMute, toggleVideo, reconnecting, onLeave }: Readonly<GuestRoomProps>) {
  const { t } = usePortal()
  const [switches, setSwitches] = useState<HostControlSwitches>(session.hostControls)
  const mergeSwitches = useCallback((next: HostControlSwitches) => setSwitches((previous) => ({ ...previous, ...next })), [])
  const { participants, raised, setRaised, captions } = useRoomPeople(client, mergeSwitches)
  const recording = useRecording(client)
  const [dismissedNotice, setDismissedNotice] = useState(0)
  const [handRaised, setHandRaised] = useState(false)
  const [isScreenSharing, setIsScreenSharing] = useState(false)
  const [viewMode, setViewMode] = useState<ViewMode>('grid')
  const [duration, setDuration] = useState(0)
  const fullscreen = useFullscreen()
  const hostControls = useMemo(() => roomHostControls(switches), [switches])

  useEffect(() => {
    const timer = setInterval(() => setDuration((d) => d + 1), 1000)
    return () => clearInterval(timer)
  }, [])

  // The browser's own "Stop sharing" ends the share too.
  useEffect(() => {
    const onShare = (update: { screenShareEnabled?: boolean }) => setIsScreenSharing(update.screenShareEnabled === true)
    client.self.on('screenShareUpdate', onShare)
    return () => {
      client.self.off('screenShareUpdate', onShare)
    }
  }, [client])

  const startScreenShare = useCallback(async () => {
    try {
      await client.self.enableScreenShare()
      setIsScreenSharing(true)
    } catch {
      // The guest cancelled the picker, or the browser refused.
    }
  }, [client])

  const stopScreenShare = useCallback(() => {
    void Promise.resolve()
      .then(() => client.self.disableScreenShare())
      .catch(() => undefined)
    setIsScreenSharing(false)
  }, [client])

  const toggleHandRaise = useCallback(() => {
    const selfId = client.self.id
    if (!selfId) return
    const next = !handRaised
    setHandRaised(next)
    setRaised((previous) => {
      const set = new Set(previous)
      if (next) set.add(selfId)
      else set.delete(selfId)
      return set
    })
    void Promise.resolve()
      .then(() => client.participants.broadcastMessage(next ? 'call:hand-raised' : 'call:hand-lowered', { peerId: selfId }))
      .catch(() => undefined)
  }, [client, handRaised, setRaised])

  const mentionable = useMemo(
    () =>
      participants
        .filter((p) => p.id && p.id !== client.self.id)
        .map((p) => ({ id: p.id, name: p.name ?? '', avatar: (p as { picture?: string | null }).picture ?? null })),
    [participants, client],
  )

  const chatSlot = useCallback<ChatSlot>(
    ({ isOpen, onClose, onOpen, notificationHost }) => (
      <GuestChat
        meetingId={session.meetingId}
        guestToken={session.guestToken}
        guestUserId={session.guestUserId}
        guestName={session.guest.name}
        isOpen={isOpen}
        onClose={onClose}
        onOpen={onOpen}
        notificationHost={notificationHost}
        participants={mentionable}
      />
    ),
    [session, mentionable],
  )

  return (
    <div className="fixed inset-0 flex flex-col bg-background">
      <MeetingRoomView
        meetingId={session.meetingId}
        meetingTitle={session.meetingTitle || t.landing.defaultTitle}
        meeting={client}
        participants={participants}
        isMuted={isMuted}
        isVideoOff={isVideoOff}
        micBlocked={micBlocked}
        cameraBlocked={cameraBlocked}
        isScreenSharing={isScreenSharing}
        handRaised={handRaised}
        handRaisedParticipants={raised}
        duration={duration}
        isOrganizer={false}
        viewMode={viewMode}
        isFullscreen={fullscreen.isFullscreen}
        hostControls={hostControls}
        isRecording={recording.isRecording}
        recordingState={recording.state}
        // A guest sees that the meeting is recorded; they do not control it.
        showControlBarRecording={false}
        captions={captions}
        toggleMute={toggleMute}
        toggleVideo={toggleVideo}
        startScreenShare={startScreenShare}
        stopScreenShare={stopScreenShare}
        toggleHandRaise={toggleHandRaise}
        setViewMode={setViewMode}
        onLeave={onLeave}
        onToggleFullscreen={fullscreen.toggle}
        showHostControlsButton={false}
        selfColorSeed={colorSeed}
        peoplePanelSlot={<PeopleEntityListPanel meeting={client} participants={participants} selfIsHost={false} />}
        chatPanelSlot={chatSlot}
      />
      {recording.isRecording && recording.notice > dismissedNotice ? (
        <div className="pointer-events-none absolute inset-x-0 top-16 z-20 flex justify-center px-4">
          <div role="status" className="pointer-events-auto flex items-center gap-2 rounded-lg border bg-popover px-3 py-2 text-sm text-popover-foreground shadow-lg">
            <span className="size-2 shrink-0 rounded-full bg-red-500" aria-hidden="true" />
            <span>{t.room.recording.inProgress}</span>
            <button
              type="button"
              onClick={() => setDismissedNotice(recording.notice)}
              aria-label={t.ui.dismiss}
              className="ml-1 rounded p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground"
            >
              <X className="size-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>
      ) : null}
      {reconnecting ? (
        <div className="pointer-events-none fixed inset-x-0 top-4 z-50 flex justify-center px-4">
          <p role="status" className="rounded-lg border bg-popover px-3 py-2 text-sm text-popover-foreground shadow-lg">
            {t.reconnecting}
          </p>
        </div>
      ) : null}
      {/* The meeting tools (polls, Q&A, timer) notify with toasts. */}
      <MeetingToaster position="top-center" theme="system" />
    </div>
  )
}
