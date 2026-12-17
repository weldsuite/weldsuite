import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import type { ComponentProps } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { GuestRoom } from '@/components/guest-room'
import { MeetingPage } from '@/components/meeting-page'
import { getMeeting, joinMeeting, leaveMeeting, type ApiResult } from '@/lib/client/api'
import { createMeetingClient, leaveRoom, roomStateOf, stopLocalMedia, type MeetingClient } from '@/lib/client/meeting-client'
import type { JoinResult, MeetingInfo } from '@/lib/contract'
import { GUEST_IDENTITY_KEY } from '@/lib/guest-identity'
import { FakeMediaStream, asClient, fakeClient, type FakeClient } from './fakes'
import { guest, info, joined } from './fixtures'
import { renderInPortal, t } from './render'

vi.mock('@/lib/client/api')
vi.mock('@/lib/client/meeting-client')

// The room itself is tested in guest-room.test.tsx: here it shows what the page hands it.
vi.mock('@/components/guest-room', () => ({
  GuestRoom: (props: ComponentProps<typeof GuestRoom>) => (
    <section>
      <h1>In the meeting</h1>
      <p>{props.isMuted ? 'muted' : 'unmuted'}</p>
      <p>{props.isVideoOff ? 'camera off' : 'camera on'}</p>
      {props.reconnecting ? <p>reconnecting</p> : null}
      <button type="button" onClick={props.toggleMute}>
        mute
      </button>
      <button type="button" onClick={props.toggleVideo}>
        video
      </button>
      <button type="button" onClick={props.onLeave}>
        leave
      </button>
    </section>
  ),
}))

let client: FakeClient

function found(data: MeetingInfo = info): ApiResult<MeetingInfo> {
  return { ok: true, data }
}

function answer(result: JoinResult): ApiResult<JoinResult> {
  return { ok: true, data: result }
}

beforeEach(() => {
  client = fakeClient()
  vi.stubGlobal('MediaStream', FakeMediaStream)
  vi.mocked(getMeeting).mockResolvedValue(found())
  vi.mocked(joinMeeting).mockResolvedValue(answer(joined))
  vi.mocked(leaveMeeting).mockResolvedValue(undefined)
  vi.mocked(createMeetingClient).mockImplementation(async () => asClient(client))
  vi.mocked(roomStateOf).mockImplementation((c: MeetingClient) => (c as unknown as FakeClient).self.roomState)
  vi.mocked(leaveRoom).mockResolvedValue(undefined)
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
  localStorage.clear()
})

function renderPage() {
  return renderInPortal(<MeetingPage workspaceId="ws_1" joinCode="abc-defg-hij" />)
}

async function submitJoin() {
  await screen.findByRole('heading', { name: 'Quarterly review' })
  fireEvent.change(screen.getByLabelText(t.landing.nameLabel), { target: { value: guest.name } })
  fireEvent.change(screen.getByLabelText(t.landing.emailLabel), { target: { value: guest.email } })
  fireEvent.click(screen.getByRole('button', { name: t.landing.join }))
}

async function enterMeeting() {
  renderPage()
  await submitJoin()
  await screen.findByRole('heading', { name: 'In the meeting' })
}

describe('opening a meeting', () => {
  it('shows the landing page of the meeting the link names', async () => {
    renderPage()
    expect(screen.getByText(t.loading)).toBeTruthy()
    expect(await screen.findByRole('heading', { name: 'Quarterly review' })).toBeTruthy()
    expect(getMeeting).toHaveBeenCalledWith('ws_1', 'abc-defg-hij')
    expect(document.title).toBe('Quarterly review · Join meeting')
  })

  it('names an untitled meeting in the tab', async () => {
    vi.mocked(getMeeting).mockResolvedValue(found({ ...info, title: '' }))
    renderPage()
    await screen.findByRole('heading', { name: t.landing.defaultTitle })
    expect(document.title).toBe(`${t.landing.defaultTitle} · Join meeting`)
  })

  it('says when there is no such meeting', async () => {
    vi.mocked(getMeeting).mockResolvedValue({ ok: false, status: 404, code: 'NOT_FOUND' })
    renderPage()
    expect(await screen.findByRole('heading', { name: t.errors.notFoundTitle })).toBeTruthy()
    expect(document.title).toBe(t.meta.title)
  })

  it('offers workspace members a sign-in to a members-only meeting', async () => {
    vi.mocked(getMeeting).mockResolvedValue({ ok: false, status: 403, code: 'WORKSPACE_ONLY' })
    renderPage()
    const signIn = await screen.findByRole('link', { name: t.landing.signIn })
    expect(signIn.getAttribute('href')).toBe('https://app.example.org/w/ws_1/weldmeet/join/abc-defg-hij')
  })

  it('asks for the meeting again after it could not be loaded, and opens it', async () => {
    vi.mocked(getMeeting).mockResolvedValueOnce({ ok: false, status: 0, code: 'NETWORK' })
    renderPage()
    expect(await screen.findByRole('heading', { name: t.errors.title })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: t.errors.retry }))
    expect(screen.getByText(t.loading)).toBeTruthy()
    expect(await screen.findByRole('heading', { name: 'Quarterly review' })).toBeTruthy()
    expect(getMeeting).toHaveBeenCalledTimes(2)
  })
})

describe('joining', () => {
  it('takes the guest into the room with the preview choices, and remembers them', async () => {
    await enterMeeting()
    expect(joinMeeting).toHaveBeenCalledWith('ws_1', 'abc-defg-hij', guest)
    expect(createMeetingClient).toHaveBeenCalledWith(
      expect.objectContaining({ authToken: 'room-token', guest }),
      { audio: true, video: true, noiseSuppression: true },
    )
    expect(JSON.parse(localStorage.getItem(GUEST_IDENTITY_KEY) ?? 'null')).toEqual(guest)
    expect(screen.getByText('unmuted')).toBeTruthy()
  })

  it('turns noise suppression off when the host did', async () => {
    vi.mocked(joinMeeting).mockResolvedValue(answer({ ...joined, hostControls: { noiseCancellation: false } }))
    await enterMeeting()
    expect(createMeetingClient).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ noiseSuppression: false }))
  })

  it('shows why a join was refused, with the form still there', async () => {
    vi.mocked(joinMeeting).mockResolvedValue({ ok: false, status: 403, code: 'INVITE_ONLY' })
    renderPage()
    await submitJoin()
    expect(await screen.findByText(t.errors.inviteOnly)).toBeTruthy()
    expect(screen.getByRole('button', { name: t.landing.join })).toBeTruthy()
  })

  it('says the guest was removed, and does not remember them', async () => {
    vi.mocked(joinMeeting).mockResolvedValue(answer({ status: 'removed' }))
    renderPage()
    await submitJoin()
    expect(await screen.findByRole('heading', { name: t.ended.removedTitle })).toBeTruthy()
    expect(localStorage.getItem(GUEST_IDENTITY_KEY)).toBeNull()
  })

  it('goes back to the form when the video client cannot start', async () => {
    vi.mocked(createMeetingClient).mockRejectedValue(new Error('no media'))
    renderPage()
    await submitJoin()
    expect(await screen.findByText(t.errors.media)).toBeTruthy()
  })

  it('goes back to the form when the video client cannot join', async () => {
    client.join.mockRejectedValue(new Error('no connection'))
    renderPage()
    await submitJoin()
    expect(await screen.findByText(t.errors.media)).toBeTruthy()
    expect(stopLocalMedia).toHaveBeenCalledWith(client)
  })

  it('follows a room event that came during the join', async () => {
    client.join.mockImplementation(async () => {
      client.self.emit('roomLeft', { state: 'rejected' })
      throw new Error('rejected')
    })
    renderPage()
    await submitJoin()
    expect(await screen.findByRole('heading', { name: t.ended.rejectedTitle })).toBeTruthy()
  })
})

describe('waiting for the meeting to start', () => {
  it('asks again every five seconds until it may join, through a hiccup', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    vi.mocked(joinMeeting)
      .mockResolvedValueOnce(answer({ status: 'waiting', reason: 'host_must_join_first' }))
      .mockResolvedValueOnce({ ok: false, status: 0, code: 'NETWORK' })
      .mockResolvedValueOnce(answer(joined))
    renderPage()
    await submitJoin()
    expect(await screen.findByRole('heading', { name: t.waiting.hostTitle })).toBeTruthy()
    await act(async () => vi.advanceTimersByTimeAsync(5_000))
    expect(joinMeeting).toHaveBeenCalledTimes(2)
    expect(screen.getByRole('heading', { name: t.waiting.hostTitle })).toBeTruthy()
    await act(async () => vi.advanceTimersByTimeAsync(5_000))
    expect(await screen.findByRole('heading', { name: 'In the meeting' })).toBeTruthy()
  })

  it('goes back to the form when the guest stops waiting', async () => {
    vi.mocked(joinMeeting).mockResolvedValue(answer({ status: 'waiting', reason: 'not_started' }))
    renderPage()
    await submitJoin()
    fireEvent.click(await screen.findByRole('button', { name: t.waiting.leave }))
    expect(await screen.findByRole('button', { name: t.landing.join })).toBeTruthy()
  })

  it('says the meeting ended when it ends while the guest waits', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    vi.mocked(joinMeeting).mockResolvedValueOnce(answer({ status: 'waiting', reason: 'not_started' })).mockResolvedValueOnce(answer({ status: 'ended' }))
    renderPage()
    await submitJoin()
    await screen.findByRole('heading', { name: t.waiting.notStartedTitle })
    await act(async () => vi.advanceTimersByTimeAsync(5_000))
    expect(await screen.findByRole('heading', { name: t.ended.hostEndedTitle })).toBeTruthy()
    expect(screen.queryByRole('button', { name: t.ended.rejoin })).toBeNull()
  })
})

describe('the waiting room', () => {
  beforeEach(() => {
    client.join.mockImplementation(async () => {
      client.self.emit('waitlisted')
      client.self.roomState = 'waitlisted'
    })
  })

  it("shows the guest's own camera until someone lets them in", async () => {
    renderPage()
    await submitJoin()
    expect(await screen.findByRole('heading', { name: t.waitingRoom.title })).toBeTruthy()
    const video = screen.getByLabelText(t.landing.previewLabel) as HTMLVideoElement & { srcObject: FakeMediaStream }
    expect(video.srcObject.getVideoTracks()).toEqual([client.self.videoTrack])
    fireEvent.click(screen.getByRole('button', { name: t.room.preview.turnOffMicrophone }))
    await waitFor(() => expect(client.self.disableAudio).toHaveBeenCalled())
    fireEvent.click(screen.getByRole('button', { name: t.room.preview.turnOffCamera }))
    await waitFor(() => expect(client.self.disableVideo).toHaveBeenCalled())
    act(() => client.self.emit('videoUpdate'))
    expect(await screen.findByText(t.landing.cameraOff)).toBeTruthy()
    act(() => client.self.emit('roomJoined'))
    expect(await screen.findByRole('heading', { name: 'In the meeting' })).toBeTruthy()
  })

  it('lets the guest leave the waiting room', async () => {
    renderPage()
    await submitJoin()
    fireEvent.click(await screen.findByRole('button', { name: t.waiting.leave }))
    expect(await screen.findByRole('heading', { name: t.ended.leftTitle })).toBeTruthy()
    expect(leaveRoom).toHaveBeenCalledWith(client)
    expect(leaveMeeting).toHaveBeenCalledWith('guest-token')
  })
})

describe('in the meeting', () => {
  it('mutes, unmutes and turns the camera off and on', async () => {
    await enterMeeting()
    fireEvent.click(screen.getByRole('button', { name: 'mute' }))
    expect(await screen.findByText('muted')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'mute' }))
    expect(await screen.findByText('unmuted')).toBeTruthy()
    expect(client.self.enableAudio).toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'video' }))
    expect(await screen.findByText('camera off')).toBeTruthy()
    client.self.enableVideo.mockRejectedValueOnce(new Error('blocked'))
    fireEvent.click(screen.getByRole('button', { name: 'video' }))
    await waitFor(() => expect(client.self.enableVideo).toHaveBeenCalled())
    expect(screen.getByText('camera off')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'video' }))
    expect(await screen.findByText('camera on')).toBeTruthy()
  })

  it("shows the client's own mic and camera changes", async () => {
    await enterMeeting()
    client.self.audioEnabled = false
    client.self.videoEnabled = false
    act(() => client.self.emit('audioUpdate'))
    act(() => client.self.emit('videoUpdate'))
    expect(await screen.findByText('muted')).toBeTruthy()
    expect(screen.getByText('camera off')).toBeTruthy()
    client.self.audioEnabled = true
    act(() => client.self.emit('audioUpdate'))
    expect(await screen.findByText('unmuted')).toBeTruthy()
  })

  it('brings the mic back when the browser allows it again', async () => {
    const status = Object.assign(new EventTarget(), { state: 'granted' as PermissionState })
    Object.defineProperty(navigator, 'permissions', { configurable: true, value: { query: vi.fn(async () => status) } })
    try {
      await enterMeeting()
      await waitFor(() => expect(navigator.permissions.query).toHaveBeenCalled())
      status.state = 'denied'
      client.self.audioEnabled = false
      act(() => {
        status.dispatchEvent(new Event('change'))
      })
      expect(await screen.findByText('muted')).toBeTruthy()
      status.state = 'granted'
      act(() => {
        status.dispatchEvent(new Event('change'))
      })
      expect(await screen.findByText('unmuted')).toBeTruthy()
      expect(client.self.enableAudio).toHaveBeenCalled()
    } finally {
      Reflect.deleteProperty(navigator, 'permissions')
    }
  })

  it('says it is reconnecting while the connection is back', async () => {
    await enterMeeting()
    act(() => client.self.emit('roomLeft', { state: 'disconnected' }))
    expect(await screen.findByText('reconnecting')).toBeTruthy()
    act(() => client.self.emit('roomJoined'))
    await waitFor(() => expect(screen.queryByText('reconnecting')).toBeNull())
  })

  it('tells the backend when the tab closes', async () => {
    await enterMeeting()
    act(() => {
      window.dispatchEvent(new Event('pagehide'))
    })
    expect(leaveMeeting).toHaveBeenCalledWith('guest-token', { keepalive: true })
  })

  it('leaves, and lets the guest rejoin', async () => {
    await enterMeeting()
    fireEvent.click(screen.getByRole('button', { name: 'leave' }))
    expect(await screen.findByRole('heading', { name: t.ended.leftTitle })).toBeTruthy()
    expect(leaveRoom).toHaveBeenCalledWith(client)
    expect(leaveMeeting).toHaveBeenCalledWith('guest-token')
    // Whatever the old client says now changes nothing.
    act(() => client.self.emit('roomJoined'))
    fireEvent.click(screen.getByRole('button', { name: t.ended.rejoin }))
    expect(await screen.findByRole('button', { name: t.landing.join })).toBeTruthy()
  })

  it('leaves the room when the page goes', async () => {
    // A client that fails to leave holds nothing up.
    client.leave.mockRejectedValue(new Error('already gone'))
    const { unmount } = renderPage()
    await submitJoin()
    await screen.findByRole('heading', { name: 'In the meeting' })
    unmount()
    await waitFor(() => expect(client.leave).toHaveBeenCalled())
    expect(stopLocalMedia).toHaveBeenCalledWith(client)
  })
})

describe('the end of the meeting', () => {
  it('tells a removed guest they were removed', async () => {
    vi.mocked(getMeeting).mockResolvedValueOnce(found()).mockResolvedValueOnce(found({ ...info, hasActiveSession: true }))
    await enterMeeting()
    act(() => client.self.emit('roomLeft', { state: 'kicked' }))
    expect(await screen.findByRole('heading', { name: t.ended.removedTitle })).toBeTruthy()
    expect(stopLocalMedia).toHaveBeenCalledWith(client)
  })

  it('tells the guest the host ended the meeting for everyone', async () => {
    vi.mocked(getMeeting).mockResolvedValueOnce(found()).mockResolvedValueOnce(found({ ...info, hasActiveSession: false }))
    await enterMeeting()
    act(() => client.self.emit('roomLeft', { state: 'kicked' }))
    expect(await screen.findByRole('heading', { name: t.ended.hostEndedTitle })).toBeTruthy()
  })

  it('calls the connection lost when the meeting does not answer in time', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    vi.mocked(getMeeting).mockResolvedValueOnce(found()).mockReturnValueOnce(new Promise(() => undefined))
    await enterMeeting()
    act(() => client.self.emit('roomLeft', { state: 'kicked' }))
    expect(screen.getByText(t.loading)).toBeTruthy()
    await act(async () => vi.advanceTimersByTimeAsync(8_000))
    expect(await screen.findByRole('heading', { name: t.ended.lostTitle })).toBeTruthy()
  })

  it('shows a leave the video client reports', async () => {
    await enterMeeting()
    act(() => client.self.emit('roomLeft', { state: 'left' }))
    expect(await screen.findByRole('heading', { name: t.ended.leftTitle })).toBeTruthy()
    expect(stopLocalMedia).toHaveBeenCalledWith(client)
  })

  it('lets a guest whose connection failed rejoin, if the meeting is still there', async () => {
    vi.mocked(getMeeting).mockResolvedValueOnce(found()).mockResolvedValueOnce({ ok: false, status: 0, code: 'NETWORK' })
    await enterMeeting()
    act(() => client.self.emit('roomLeft', {}))
    fireEvent.click(await screen.findByRole('button', { name: t.ended.rejoin }))
    expect(await screen.findByRole('heading', { name: 'Quarterly review' })).toBeTruthy()
  })
})
