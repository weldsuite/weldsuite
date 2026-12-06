import { boundPortal as t } from '@weldsuite/i18n/locales/en/bound-portal'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ConfirmView } from '@/components/confirm-view'
import { PreferencesForm } from '@/components/preferences-form'
import { UnsubscribeForm } from '@/components/unsubscribe-form'
import type { RecipientPage } from '@/lib/contract'
import type { ConfirmOutcome } from '@/lib/server-fns'

afterEach(cleanup)

const TOKEN = 'ws_abc.bsnd_1.AAAAAAAAAAAAAAAAAAAAAA'

function makePage(overrides: Partial<RecipientPage> = {}): RecipientPage {
  return {
    workspace: { name: 'Acme', color: '#123456' },
    email: 'j***@example.com',
    topic: { id: 't1', name: 'News' },
    topics: [
      { id: 't1', name: 'News', description: 'Monthly news', subscribed: true },
      { id: 't2', name: 'Offers', subscribed: false },
    ],
    ...overrides,
  }
}

describe('UnsubscribeForm', () => {
  it('offers the topic and everything, as submit buttons of one plain form', () => {
    const { container } = render(<UnsubscribeForm t={t} token={TOKEN} page={makePage()} done={null} />)
    const form = container.querySelector('form')
    expect(form?.getAttribute('method')).toBe('post')
    expect(form?.getAttribute('action')).toBe(`/unsubscribe/${TOKEN}`)
    const topic = screen.getByRole('button', { name: 'Unsubscribe from News' })
    const all = screen.getByRole('button', { name: t.unsubscribe.allButton })
    expect([topic.getAttribute('name'), topic.getAttribute('value')]).toEqual(['scope', 'topic'])
    expect([all.getAttribute('name'), all.getAttribute('value')]).toEqual(['scope', 'all'])
    expect(screen.getByRole('group', { name: t.unsubscribe.reasonLegend })).toBeTruthy()
    expect(screen.getAllByRole('radio')).toHaveLength(4)
    expect(screen.getByLabelText(t.unsubscribe.detailsLabel).getAttribute('name')).toBe('details')
  })

  it('offers only everything without a topic', () => {
    render(<UnsubscribeForm t={t} token={TOKEN} page={makePage({ topic: null })} done={null} />)
    expect(screen.getAllByRole('button')).toHaveLength(1)
  })

  it('posts once, and says it is working', () => {
    const { container } = render(<UnsubscribeForm t={t} token={TOKEN} page={makePage()} done={null} />)
    const form = container.querySelector('form') as HTMLFormElement
    const first = fireEvent.submit(form)
    const second = fireEvent.submit(form)
    expect(first).toBe(true)
    expect(second).toBe(false)
    expect(screen.getByRole('status').textContent).toBe(t.unsubscribe.working)
    expect(screen.getByRole('button', { name: t.unsubscribe.allButton }).getAttribute('aria-disabled')).toBe('true')
  })

  it('shows the result with focus on it, and the way to the preferences', () => {
    render(<UnsubscribeForm t={t} token={TOKEN} page={makePage()} done="all" />)
    const heading = screen.getByRole('heading', { name: t.unsubscribe.doneAllTitle })
    expect(document.activeElement).toBe(heading)
    expect(screen.getByRole('link', { name: t.unsubscribe.preferencesLink }).getAttribute('href')).toBe(`/preferences/${TOKEN}`)
  })

  it('announces an error', () => {
    render(<UnsubscribeForm t={t} token={TOKEN} page={makePage()} done={null} error="rate_limited" />)
    expect(screen.getByRole('alert').textContent).toBe(t.rateLimited)
  })
})

describe('PreferencesForm', () => {
  it('draws a labelled switch per topic, with every topic in the post', () => {
    const { container } = render(<PreferencesForm t={t} token={TOKEN} page={makePage()} />)
    const news = screen.getByRole('switch', { name: 'News' }) as HTMLInputElement
    const offers = screen.getByRole('switch', { name: 'Offers' }) as HTMLInputElement
    expect(news.checked).toBe(true)
    expect(offers.checked).toBe(false)
    expect(news.hasAttribute('switch')).toBe(true)
    expect(news.getAttribute('aria-describedby')).toBe('topic-0-description')
    expect([...container.querySelectorAll('input[type=hidden][name=topic]')].map((i) => (i as HTMLInputElement).value)).toEqual(['t1', 't2'])
    const all = screen.getByRole('button', { name: t.preferences.unsubscribeAll })
    expect([all.getAttribute('name'), all.getAttribute('value')]).toEqual(['intent', 'unsubscribe_all'])
  })

  it('never saves on a change', () => {
    const { container } = render(<PreferencesForm t={t} token={TOKEN} page={makePage()} />)
    const submit = vi.fn()
    container.querySelector('form')?.addEventListener('submit', submit)
    fireEvent.click(screen.getByRole('switch', { name: 'Offers' }))
    expect(submit).not.toHaveBeenCalled()
  })

  it('says it saved, and only claims "everything" when every topic is off', () => {
    render(<PreferencesForm t={t} token={TOKEN} page={makePage()} saved="topics" />)
    expect(screen.getByRole('status').textContent).toBe(t.preferences.saved)
    cleanup()
    render(<PreferencesForm t={t} token={TOKEN} page={makePage()} saved="all" />)
    expect(screen.getByRole('status').textContent).toBe('')
  })

  it('says so when there is nothing to choose', () => {
    render(<PreferencesForm t={t} token={TOKEN} page={makePage({ topics: [] })} />)
    expect(screen.getByText(t.preferences.empty)).toBeTruthy()
    expect(screen.queryByRole('button')).toBeNull()
  })
})

describe('ConfirmView', () => {
  const root = { locale: 'en' as const, strings: t }
  const outcome = (result: ConfirmOutcome['result']): ConfirmOutcome => ({ locale: 'en', strings: t, result })

  it('confirms once, from the browser, and shows the topics', async () => {
    const confirm = vi.fn(async () =>
      outcome({ ok: true, data: { status: 'confirmed', workspace: { name: 'Acme' }, topics: [{ id: 't1', name: 'News' }] } }),
    )
    render(<ConfirmView root={root} token="ws_abc.X" confirm={confirm} />)
    await waitFor(() => expect(screen.getByRole('heading', { name: t.confirm.confirmedTitle })).toBeTruthy())
    expect(confirm).toHaveBeenCalledTimes(1)
    expect(screen.getByText('News')).toBeTruthy()
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: t.confirm.confirmedTitle }))
  })

  it('shows an expired link', async () => {
    render(<ConfirmView root={root} token="ws_abc.X" confirm={async () => outcome({ ok: true, data: { status: 'expired', topics: [] } })} />)
    await waitFor(() => expect(screen.getByRole('heading', { name: t.confirm.expiredTitle })).toBeTruthy())
  })

  it('offers a retry after a failure', async () => {
    const confirm = vi
      .fn<(token: string) => Promise<ConfirmOutcome>>()
      .mockResolvedValueOnce(outcome({ ok: false, reason: 'network' }))
      .mockResolvedValueOnce(outcome({ ok: true, data: { status: 'confirmed', topics: [] } }))
    render(<ConfirmView root={root} token="ws_abc.X" confirm={confirm} />)
    fireEvent.click(await screen.findByRole('button', { name: t.error.retry }))
    await waitFor(() => expect(screen.getByText(t.confirm.confirmedGeneric)).toBeTruthy())
    expect(confirm).toHaveBeenCalledTimes(2)
  })

  it('does not confirm again when the no-script post already did', () => {
    const confirm = vi.fn()
    render(<ConfirmView root={root} token="ws_abc.X" status="invalid" confirm={confirm} />)
    expect(screen.getByRole('heading', { name: t.confirm.invalidTitle })).toBeTruthy()
    expect(confirm).not.toHaveBeenCalled()
  })
})
