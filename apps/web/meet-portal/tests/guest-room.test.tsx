import { act, cleanup, fireEvent, screen } from '@testing-library/react'
import type { MeetingRoomViewProps } from '@weldsuite/weldmeet-ui'
import type { ComponentProps } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { GuestChat } from '@/components/guest-chat'
import { GuestRoom } from '@/components/guest-room'
import type { Session } from '@/lib/join-state'
import { asClient, fakeClient, fakePeer, type FakeClient } from './fakes'
import { guest, joined } from './fixtures'
import { renderInPortal, t } from './render'

// The room's view is @weldsuite/weldmeet-ui's, tested there: here it hands its props to the test.
const view = vi.hoisted(() => ({
  room: null as MeetingRoomViewProps | null,
  chat: null as ComponentProps<typeof GuestChat> | null,
}))
vi.mock('@weldsuite/weldmeet-ui', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@weldsuite/weldmeet-ui')>()),
  MeetingRoomView: (props: MeetingRoomViewProps) => {
    view.room = props
    const slot = { isOpen: true, onClose: () => undefined, onOpen: () => undefined, notificationHost: null, skipTransition: false }
    return (
      <div>
        <h1>{props.meetingTitle}</h1>
        {props.chatPanelSlot?.(slot)}
        {props.peoplePanelSlot}
      </div>
    )
  },
  PeopleEntityListPanel: () => <p>people</p>,
  MeetingToaster: () => null,
}))
vi.mock('@/components/guest-chat', () => ({
  GuestChat: (props: ComponentProps<typeof GuestChat>) => {
    view.chat = props
    return <p>chat</p>
  },
}))

const session: Session = { ...joined, guest }

let client: FakeClient

beforeEach(() => {
  client = fakeClient()
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  view.room = null
  view.chat = null
})

function renderRoom(props: Partial<ComponentProps<typeof GuestRoom>> = {}) {
  const handlers = { toggleMute: vi.fn(), toggleVideo: vi.fn(), onLeave: vi.fn() }
  const result = renderInPortal(
    <GuestRoom
      client={asClient(client)}
      session={session}
      colorSeed={session.guestUserId}
      isMuted={false}
      isVideoOff={false}
      micBlocked={false}
      cameraBlocked={false}
      reconnecting={false}
      {...handlers}
      {...props}
    />,
  )
  return { ...handlers, ...result }
}

function room(): MeetingRoomViewProps {
  if (!view.room) throw new Error('the room was not rendered')
  return view.room
}

function peerIds(): string[] {
  return room().participants.map((p) => p.id)
}

describe('the guest room', () => {
  it('shows the meeting to a guest who is not the organizer', () => {
    const { toggleMute, onLeave } = renderRoom({ isMuted: true, micBlocked: true })
    expect(screen.getByRole('heading', { name: 'Quarterly review' })).toBeTruthy()
    expect(room()).toMatchObject({ meetingId: 'mtg_1', isOrganizer: false, isMuted: true, micBlocked: true, showHostControlsButton: false })
    expect(room().hostControls).toMatchObject({ allowScreenShare: false })
    room().toggleMute()
    room().onLeave()
    expect([toggleMute.mock.calls.length, onLeave.mock.calls.length]).toEqual([1, 1])
    expect(screen.getByText('people')).toBeTruthy()
  })

  it('calls an untitled meeting by its default name', () => {
    renderRoom({ session: { ...session, meetingTitle: '' } })
    expect(screen.getByRole('heading', { name: t.landing.defaultTitle })).toBeTruthy()
  })

  it('keeps the people in step with the room', () => {
    const ada = fakePeer('peer-ada', 'Ada')
    client.participants.joined.peers.push(ada)
    renderRoom()
    expect(peerIds()).toEqual(['peer-self', 'peer-ada'])
    const bo = fakePeer('peer-bo', 'Bo')
    client.participants.joined.peers.push(bo)
    act(() => client.participants.joined.emit('participantJoined'))
    expect(peerIds()).toEqual(['peer-self', 'peer-ada', 'peer-bo'])
    expect(bo.listenerCount('screenShareUpdate')).toBe(1)
    client.participants.joined.peers.splice(0, 1)
    act(() => client.participants.joined.emit('participantLeft'))
    expect(peerIds()).toEqual(['peer-self', 'peer-bo'])
    expect(bo.listenerCount('screenShareUpdate')).toBe(1)
    // Ada left: the room no longer listens to her.
    expect(ada.listenerCount('screenShareUpdate')).toBe(0)
    act(() => bo.emit('screenShareUpdate'))
    act(() => client.self.emit('audioUpdate'))
    expect(peerIds()).toEqual(['peer-self', 'peer-bo'])
  })

  it('hands the chat the session and the people to mention, not the guest', () => {
    client.participants.joined.peers.push(fakePeer('peer-ada', 'Ada'))
    renderRoom()
    expect(view.chat).toMatchObject({ meetingId: 'mtg_1', guestToken: 'guest-token', guestUserId: 'guest:guest@example.com', guestName: 'Guest', isOpen: true })
    expect(view.chat!.participants).toEqual([{ id: 'peer-ada', name: 'Ada', avatar: null }])
  })

  it("shows the others' raised hands, and raises the guest's own", async () => {
    renderRoom()
    act(() => client.participants.emit('broadcastedMessage', { type: 'call:hand-raised', payload: { peerId: 'peer-ada' } }))
    expect([...room().handRaisedParticipants!]).toEqual(['peer-ada'])
    // Our own broadcast echoed back, and a frame without a peer, change nothing.
    act(() => client.participants.emit('broadcastedMessage', { type: 'call:hand-raised', payload: { peerId: 'peer-self' } }))
    act(() => client.participants.emit('broadcastedMessage', { type: 'call:hand-lowered', payload: {} }))
    expect([...room().handRaisedParticipants!]).toEqual(['peer-ada'])
    await act(async () => room().toggleHandRaise())
    expect(room().handRaised).toBe(true)
    expect([...room().handRaisedParticipants!].sort()).toEqual(['peer-ada', 'peer-self'])
    expect(client.participants.broadcastMessage).toHaveBeenLastCalledWith('call:hand-raised', { peerId: 'peer-self' })
    // A broadcast that fails still lowers the hand here.
    client.participants.broadcastMessage.mockRejectedValueOnce(new Error('offline'))
    await act(async () => room().toggleHandRaise())
    expect(room().handRaised).toBe(false)
    expect(client.participants.broadcastMessage).toHaveBeenLastCalledWith('call:hand-lowered', { peerId: 'peer-self' })
    act(() => client.participants.emit('broadcastedMessage', { type: 'call:hand-lowered', payload: { peerId: 'peer-ada' } }))
    expect(room().handRaisedParticipants!.size).toBe(0)
  })

  it('raises no hand before the guest has an id in the room', () => {
    client.self.id = ''
    renderRoom()
    act(() => room().toggleHandRaise())
    expect(room().handRaised).toBe(false)
    expect(client.participants.broadcastMessage).not.toHaveBeenCalled()
  })

  it("follows the host's switches as they change", () => {
    renderRoom()
    act(() => client.participants.emit('broadcastedMessage', { type: 'call:host-controls-updated', payload: { controlsJson: JSON.stringify({ allowScreenShare: true }) } }))
    expect(room().hostControls).toMatchObject({ allowScreenShare: true })
    act(() => client.participants.emit('broadcastedMessage', { type: 'call:host-controls-updated', payload: { controlsJson: 'not json' } }))
    act(() => client.participants.emit('broadcastedMessage', { type: 'call:something-else' }))
    expect(room().hostControls).toMatchObject({ allowScreenShare: true })
  })

  it('shares the screen until the guest or the browser stops it', async () => {
    renderRoom()
    await act(async () => room().startScreenShare())
    expect(room().isScreenSharing).toBe(true)
    act(() => client.self.emit('screenShareUpdate', { screenShareEnabled: false }))
    expect(room().isScreenSharing).toBe(false)
    client.self.enableScreenShare.mockRejectedValueOnce(new Error('cancelled'))
    await act(async () => room().startScreenShare())
    expect(room().isScreenSharing).toBe(false)
    act(() => client.self.emit('screenShareUpdate', { screenShareEnabled: true }))
    await act(async () => room().stopScreenShare())
    expect(room().isScreenSharing).toBe(false)
    // A share the client already ended stops here all the same.
    act(() => client.self.emit('screenShareUpdate', { screenShareEnabled: true }))
    client.self.disableScreenShare.mockRejectedValueOnce(new Error('already stopped'))
    await act(async () => room().stopScreenShare())
    expect(room().isScreenSharing).toBe(false)
    expect(client.self.disableScreenShare).toHaveBeenCalledTimes(2)
  })

  it('shows the captions, one line per speaker as it grows, the last five', () => {
    renderRoom()
    const say = (frame: Record<string, unknown>) => act(() => client.ai.emit('transcript', frame))
    say({ id: 'c1', peerId: 'peer-ada', name: 'Ada', transcript: 'Hel', isPartialTranscript: true })
    say({ peerId: 'peer-ada', name: 'Ada', transcript: 'Hello all', isPartialTranscript: false })
    expect(room().captions).toEqual([expect.objectContaining({ id: 'c1', speakerName: 'Ada', text: 'Hello all', isPartial: false })])
    say({ peerId: 'peer-ada', transcript: '' })
    say({ transcript: 'nobody' })
    for (const n of [1, 2, 3, 4, 5]) say({ peerId: `peer-${n}`, transcript: `line ${n}`, isPartialTranscript: false })
    expect(room().captions!.map((c) => c.text)).toEqual(['line 1', 'line 2', 'line 3', 'line 4', 'line 5'])
    expect(room().captions![0]).toMatchObject({ speakerName: '', isPartial: false })
  })

  it('tells the guest the meeting is recorded, until they dismiss it, and again on a new recording', () => {
    client.recording.recordingState = 'RECORDING'
    renderRoom()
    expect(room()).toMatchObject({ isRecording: true, recordingState: 'RECORDING', showControlBarRecording: false })
    expect(screen.getByRole('status').textContent).toContain(t.room.recording.inProgress)
    fireEvent.click(screen.getByRole('button', { name: t.ui.dismiss }))
    expect(screen.queryByText(t.room.recording.inProgress)).toBeNull()
    act(() => client.recording.emit('recordingUpdate', 'PAUSED'))
    expect(screen.queryByText(t.room.recording.inProgress)).toBeNull()
    act(() => client.recording.emit('recordingUpdate', 'IDLE'))
    expect(room().isRecording).toBe(false)
    act(() => client.recording.emit('recordingUpdate', 'RECORDING'))
    expect(screen.getByText(t.room.recording.inProgress)).toBeTruthy()
  })

  it('works with a client that has no recorder', () => {
    const bare = { ...client, recording: undefined, ai: undefined } as unknown as FakeClient
    client = bare
    renderRoom()
    expect(room().isRecording).toBe(false)
  })

  it('says it is reconnecting', () => {
    renderRoom({ reconnecting: true })
    expect(screen.getByText(t.reconnecting)).toBeTruthy()
  })

  it('counts the time in the meeting', () => {
    vi.useFakeTimers()
    renderRoom()
    act(() => vi.advanceTimersByTime(3_000))
    expect(room().duration).toBe(3)
  })

  it('goes fullscreen and follows the browser out of it', () => {
    const requestFullscreen = vi.fn(async () => undefined)
    const exitFullscreen = vi.fn(async () => undefined)
    let element: Element | null = null
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, get: () => element })
    Object.defineProperty(document, 'exitFullscreen', { configurable: true, value: exitFullscreen })
    Object.defineProperty(document.documentElement, 'requestFullscreen', { configurable: true, value: requestFullscreen })
    try {
      renderRoom()
      act(() => room().onToggleFullscreen!())
      expect(requestFullscreen).toHaveBeenCalled()
      element = document.documentElement
      act(() => {
        document.dispatchEvent(new Event('fullscreenchange'))
      })
      expect(room().isFullscreen).toBe(true)
      act(() => room().onToggleFullscreen!())
      expect(exitFullscreen).toHaveBeenCalled()
      element = null
      act(() => {
        document.dispatchEvent(new Event('fullscreenchange'))
      })
      expect(room().isFullscreen).toBe(false)
    } finally {
      Reflect.deleteProperty(document, 'fullscreenElement')
      Reflect.deleteProperty(document, 'exitFullscreen')
      Reflect.deleteProperty(document.documentElement, 'requestFullscreen')
    }
  })

  it('switches the layout', () => {
    renderRoom()
    act(() => room().setViewMode('speaker'))
    expect(room().viewMode).toBe('speaker')
  })

  it('stops listening to the client when it goes', () => {
    renderRoom()
    cleanup()
    for (const emitter of [client.self, client.participants, client.participants.joined, client.ai]) {
      expect(['audioUpdate', 'broadcastedMessage', 'participantJoined', 'transcript', 'screenShareUpdate'].map((e) => emitter.listenerCount(e))).toEqual([
        0, 0, 0, 0, 0,
      ])
    }
  })
})
