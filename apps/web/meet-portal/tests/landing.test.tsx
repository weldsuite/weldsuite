import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Landing, landingErrorText } from '@/components/landing'
import type { PreviewMedia } from '@/components/use-preview-media'
import type { MeetingInfo } from '@/lib/contract'
import { GUEST_IDENTITY_KEY } from '@/lib/guest-identity'
import type { JoinError } from '@/lib/join-state'
import { info } from './fixtures'
import { renderInPortal, t } from './render'

afterEach(() => {
  cleanup()
  localStorage.clear()
})

function media(overrides: Partial<PreviewMedia> = {}): PreviewMedia {
  return {
    stream: null,
    audioEnabled: true,
    videoEnabled: true,
    audioPermission: 'granted',
    videoPermission: 'granted',
    audioInputs: [],
    videoInputs: [],
    selectedAudioInputId: '',
    selectedVideoInputId: '',
    toggleAudio: vi.fn(),
    toggleVideo: vi.fn(),
    changeAudioInput: vi.fn(),
    changeVideoInput: vi.fn(),
    release: vi.fn(),
    ...overrides,
  }
}

function renderLanding(
  props: { info?: MeetingInfo; submitting?: boolean; error?: JoinError | null; media?: PreviewMedia; onJoin?: () => void } = {},
  appOrigin: string | null = 'https://app.example.org',
) {
  const onJoin = props.onJoin ?? vi.fn()
  renderInPortal(
    <Landing
      info={props.info ?? info}
      workspaceId="ws_1"
      joinCode="abc-defg-hij"
      media={props.media ?? media()}
      colorSeed="seed"
      submitting={props.submitting ?? false}
      error={props.error ?? null}
      onJoin={onJoin}
    />,
    { appOrigin },
  )
  return onJoin
}

function fillIn(name: string, email: string) {
  fireEvent.change(screen.getByLabelText(t.landing.nameLabel), { target: { value: name } })
  fireEvent.change(screen.getByLabelText(t.landing.emailLabel), { target: { value: email } })
}

describe('the landing page', () => {
  it('says what the meeting is, when and who hosts it', () => {
    renderLanding({ info: { ...info, attendees: [{ name: 'Bo Diddley', avatar: null }], attendeeCount: 4 } })
    expect(screen.getByRole('heading', { name: 'Quarterly review' })).toBeTruthy()
    expect(screen.getByText('Acme')).toBeTruthy()
    expect(screen.getByText('Hosted by Ada Host')).toBeTruthy()
    expect(screen.getByText(/2026/)).toBeTruthy()
    expect(screen.getByText('Bo Diddley')).toBeTruthy()
    expect(screen.getByText('+3')).toBeTruthy()
  })

  it('says a running meeting is in progress, and names an untitled one', () => {
    renderLanding({ info: { ...info, title: '', status: 'active', organizerName: '', workspaceName: null, attendees: [], attendeeCount: 0 } })
    expect(screen.getByRole('heading', { name: t.landing.defaultTitle })).toBeTruthy()
    expect(screen.getByText(t.landing.inProgress)).toBeTruthy()
    expect(screen.queryByText(/Hosted by/)).toBeNull()
    expect(screen.queryByText(t.landing.invited)).toBeNull()
  })

  it('shows only the start without an end, and nothing without a time', () => {
    renderLanding({ info: { ...info, scheduledEnd: 'not a date' } })
    expect(screen.getByText(/2026/)).toBeTruthy()
    cleanup()
    renderLanding({ info: { ...info, scheduledStart: 'not a date' } })
    expect(screen.queryByText(/2026/)).toBeNull()
    cleanup()
    renderLanding({ info: { ...info, scheduledStart: null } })
    expect(screen.queryByText(/2026/)).toBeNull()
  })

  it('joins with the name and email typed', async () => {
    const onJoin = renderLanding()
    fillIn('  Grace Hopper ', 'grace@example.com ')
    fireEvent.click(screen.getByRole('button', { name: t.landing.join }))
    await waitFor(() => expect(onJoin).toHaveBeenCalledWith({ name: 'Grace Hopper', email: 'grace@example.com' }))
  })

  it('points out a missing name and a wrong email', async () => {
    const onJoin = renderLanding()
    fillIn('', 'grace@example')
    fireEvent.click(screen.getByRole('button', { name: t.landing.join }))
    expect(await screen.findByText(t.landing.nameRequired)).toBeTruthy()
    expect(screen.getByText(t.landing.emailInvalid)).toBeTruthy()
    expect(onJoin).not.toHaveBeenCalled()
  })

  it('fills in the guest it remembers, and forgets them on "Not you?"', async () => {
    localStorage.setItem(GUEST_IDENTITY_KEY, JSON.stringify({ name: 'Ada', email: 'ada@example.com' }))
    renderLanding()
    expect(await screen.findByText(/Joining as Ada/)).toBeTruthy()
    expect((screen.getByLabelText(t.landing.nameLabel) as HTMLInputElement).value).toBe('Ada')
    fireEvent.click(screen.getByRole('button', { name: t.landing.notYou }))
    await waitFor(() => expect((screen.getByLabelText(t.landing.nameLabel) as HTMLInputElement).value).toBe(''))
    expect(localStorage.getItem(GUEST_IDENTITY_KEY)).toBeNull()
    expect(screen.queryByText(/Joining as/)).toBeNull()
  })

  it('shows a failed join and a join in progress', () => {
    renderLanding({ error: 'locked', submitting: true })
    expect(screen.getByText(t.errors.locked)).toBeTruthy()
    const button = screen.getByRole('button', { name: t.landing.joining }) as HTMLButtonElement
    expect(button.disabled).toBe(true)
  })

  it('says at the name field that the name is blocked, also for a remembered guest, and lets them try another', async () => {
    localStorage.setItem(GUEST_IDENTITY_KEY, JSON.stringify({ name: 'Admin', email: 'ada@example.com' }))
    const onJoin = renderLanding({ error: 'nameNotAllowed' })
    expect(await screen.findAllByText(t.errors.nameNotAllowed)).toHaveLength(1)
    const field = screen.getByLabelText(t.landing.nameLabel) as HTMLInputElement
    expect(field.getAttribute('aria-invalid')).toBe('true')
    expect(document.activeElement).toBe(field)
    fillIn('Ada', 'ada@example.com')
    fireEvent.click(screen.getByRole('button', { name: t.landing.join }))
    await waitFor(() => expect(onJoin).toHaveBeenCalledWith({ name: 'Ada', email: 'ada@example.com' }))
  })

  it('offers members a sign-in link, only when the install names the platform', () => {
    renderLanding()
    expect(screen.getByRole('link', { name: t.landing.signIn }).getAttribute('href')).toBe('https://app.example.org/w/ws_1/weldmeet/join/abc-defg-hij')
    cleanup()
    renderLanding({}, null)
    expect(screen.queryByRole('link', { name: t.landing.signIn })).toBeNull()
  })

  it('lets the guest check their microphone and camera', () => {
    const preview = media()
    renderLanding({ media: preview })
    fireEvent.click(screen.getByRole('button', { name: t.room.preview.turnOffMicrophone }))
    fireEvent.click(screen.getByRole('button', { name: t.room.preview.turnOffCamera }))
    expect(preview.toggleAudio).toHaveBeenCalled()
    expect(preview.toggleVideo).toHaveBeenCalled()
  })
})

describe('landingErrorText', () => {
  it('has a line for every failed join', () => {
    const lines = (['inviteOnly', 'locked', 'nameNotAllowed', 'invalid', 'rateLimited', 'unreachable', 'media', 'generic'] as const).map((error) =>
      landingErrorText(t, error),
    )
    expect(lines).toEqual([
      t.errors.inviteOnly,
      t.errors.locked,
      t.errors.nameNotAllowed,
      t.landing.emailInvalid,
      t.errors.rateLimited,
      t.errors.unreachable,
      t.errors.media,
      t.errors.generic,
    ])
  })
})
