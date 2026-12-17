import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EndScreen, UnavailableScreen } from '@/components/end-screens'
import { HomeForm } from '@/components/home-form'
import { MessageScreen } from '@/components/message-screen'
import { usePortal } from '@/components/portal-context'
import { RouteError } from '@/components/route-error'
import { SelfPreview } from '@/components/self-preview'
import { WaitingRoomScreen, WaitingScreen } from '@/components/waiting-screens'
import { FakeMediaStream, asStream, fakeTrack } from './fakes'
import { renderInPortal, t } from './render'

const router = vi.hoisted(() => ({ navigate: vi.fn(), invalidate: vi.fn(async () => undefined) }))
vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  useNavigate: () => router.navigate,
  useRouter: () => ({ invalidate: router.invalidate }),
}))

beforeEach(() => {
  vi.clearAllMocks()
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

function devices() {
  return { stream: null, audioEnabled: true, videoEnabled: false, toggleAudio: vi.fn(), toggleVideo: vi.fn() }
}

describe('the portal context', () => {
  it('is required', () => {
    function Orphan() {
      usePortal()
      return null
    }
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    expect(() => render(<Orphan />)).toThrow('PortalProvider is missing')
  })
})

describe('UnavailableScreen', () => {
  it('says why the meeting cannot be joined', () => {
    renderInPortal(<UnavailableScreen reason="notFound" signInHref={null} onRetry={vi.fn()} />)
    expect(screen.getByRole('heading', { name: t.errors.notFoundTitle })).toBeTruthy()
    expect(screen.getByText(t.errors.notFound)).toBeTruthy()
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('offers a retry when the page could not load the meeting', () => {
    const onRetry = vi.fn()
    renderInPortal(<UnavailableScreen reason="error" signInHref={null} onRetry={onRetry} />)
    fireEvent.click(screen.getByRole('button', { name: t.errors.retry }))
    expect(onRetry).toHaveBeenCalledTimes(1)
  })

  it('offers members a way to sign in', () => {
    renderInPortal(<UnavailableScreen reason="workspaceOnly" signInHref="https://app.example.org/w/ws_1/weldmeet/join/abc" onRetry={vi.fn()} />)
    expect(screen.getByRole('heading', { name: t.errors.workspaceOnlyTitle })).toBeTruthy()
    expect(screen.getByRole('link', { name: t.landing.signIn }).getAttribute('href')).toBe('https://app.example.org/w/ws_1/weldmeet/join/abc')
  })

  it('has a line for a cancelled and a completed meeting', () => {
    renderInPortal(<UnavailableScreen reason="cancelled" signInHref={null} onRetry={vi.fn()} />)
    expect(screen.getByRole('heading', { name: t.errors.cancelledTitle })).toBeTruthy()
    cleanup()
    renderInPortal(<UnavailableScreen reason="completed" signInHref={null} onRetry={vi.fn()} />)
    expect(screen.getByRole('heading', { name: t.errors.completedTitle })).toBeTruthy()
  })
})

describe('EndScreen', () => {
  it('lets a guest who left rejoin', () => {
    const onRejoin = vi.fn()
    renderInPortal(<EndScreen reason="left" onRejoin={onRejoin} />)
    expect(screen.getByRole('heading', { name: t.ended.leftTitle })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: t.ended.rejoin }))
    expect(onRejoin).toHaveBeenCalledTimes(1)
  })

  it('says the host removed the guest, with no way back', () => {
    renderInPortal(<EndScreen reason="removed" onRejoin={null} />)
    expect(screen.getByRole('heading', { name: t.ended.removedTitle })).toBeTruthy()
    expect(screen.getByText(t.ended.removed)).toBeTruthy()
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('has a line for every other end', () => {
    for (const [reason, title] of [
      ['hostEnded', t.ended.hostEndedTitle],
      ['rejected', t.ended.rejectedTitle],
      ['lost', t.ended.lostTitle],
    ] as const) {
      renderInPortal(<EndScreen reason={reason} onRejoin={null} />)
      expect(screen.getByRole('heading', { name: title })).toBeTruthy()
      cleanup()
    }
  })
})

describe('the waiting screens', () => {
  it('waits for the meeting to start, with a way out', () => {
    const onLeave = vi.fn()
    const state = devices()
    renderInPortal(<WaitingScreen reason="not_started" name="Ada Lovelace" colorSeed="guest:ada@example.com" devices={state} onLeave={onLeave} />)
    expect(screen.getByRole('heading', { name: t.waiting.notStartedTitle })).toBeTruthy()
    expect(screen.getByText(t.waiting.notStarted)).toBeTruthy()
    expect(screen.getByText(t.landing.cameraOff)).toBeTruthy()
    expect(screen.getByText('AL')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: t.room.preview.turnOffMicrophone }))
    expect(state.toggleAudio).toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: t.waiting.leave }))
    expect(onLeave).toHaveBeenCalled()
  })

  it('waits for the host', () => {
    renderInPortal(<WaitingScreen reason="host_must_join_first" name="Ada" colorSeed="x" devices={devices()} onLeave={vi.fn()} />)
    expect(screen.getByRole('heading', { name: t.waiting.hostTitle })).toBeTruthy()
    expect(screen.getByText(t.waiting.host)).toBeTruthy()
  })

  it('waits in the waiting room until someone lets the guest in', () => {
    renderInPortal(<WaitingRoomScreen name="Ada" colorSeed="x" devices={devices()} onLeave={vi.fn()} />)
    expect(screen.getByRole('heading', { name: t.waitingRoom.title })).toBeTruthy()
    expect(screen.getByText(t.waitingRoom.description)).toBeTruthy()
  })
})

describe('SelfPreview', () => {
  it('shows the camera while it is on', () => {
    const stream = new FakeMediaStream([fakeTrack('video')])
    renderInPortal(<SelfPreview stream={asStream(stream)} videoOn name="Ada" colorSeed="x" label="Your camera" offLabel="Camera off" />)
    const video = screen.getByLabelText('Your camera') as HTMLVideoElement & { srcObject: unknown }
    expect(video.tagName).toBe('VIDEO')
    expect(video.srcObject).toBe(stream)
    expect(screen.queryByText('Camera off')).toBeNull()
  })

  it('shows the initials while the camera is off or has no video', () => {
    const audioOnly = new FakeMediaStream([fakeTrack('audio')])
    renderInPortal(<SelfPreview stream={asStream(audioOnly)} videoOn name="Grace Hopper" colorSeed="x" label="Your camera" offLabel="Camera off" />)
    expect(screen.getByText('Camera off')).toBeTruthy()
    expect(screen.getByText('GH')).toBeTruthy()
    expect(screen.queryByLabelText('Your camera')).toBeNull()
  })
})

describe('MessageScreen', () => {
  it('shows a title alone', () => {
    render(<MessageScreen title="Nothing here" />)
    expect(screen.getByRole('heading', { name: 'Nothing here' })).toBeTruthy()
    expect(screen.queryByRole('paragraph')).toBeNull()
  })
})

describe('RouteError', () => {
  it('retries the page', () => {
    const reset = vi.fn()
    renderInPortal(<RouteError error={new Error('boom')} reset={reset} />)
    expect(screen.getByRole('heading', { name: t.errors.title })).toBeTruthy()
    expect(screen.getByText(t.errors.generic)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: t.errors.retry }))
    expect(reset).toHaveBeenCalled()
    expect(router.invalidate).toHaveBeenCalled()
  })
})

describe('HomeForm', () => {
  it('shows an example link on this portal', () => {
    renderInPortal(<HomeForm />)
    expect(screen.getByText(t.home.linkHint.replace('{example}', 'meet.example.org/…'))).toBeTruthy()
  })

  it('opens the meeting of a pasted link', async () => {
    renderInPortal(<HomeForm />)
    fireEvent.change(screen.getByLabelText(t.home.linkLabel), { target: { value: 'https://meet.example.org/ws_1/abc-defg-hij' } })
    fireEvent.click(screen.getByRole('button', { name: t.home.submit }))
    await waitFor(() => expect(router.navigate).toHaveBeenCalledWith({ href: '/ws_1/abc-defg-hij' }))
  })

  it('points out what is not a meeting link', async () => {
    renderInPortal(<HomeForm />)
    fireEvent.change(screen.getByLabelText(t.home.linkLabel), { target: { value: 'hello' } })
    fireEvent.click(screen.getByRole('button', { name: t.home.submit }))
    expect(await screen.findByText(t.home.invalid)).toBeTruthy()
    expect(router.navigate).not.toHaveBeenCalled()
  })
})
