import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { signPortal as en } from '@weldsuite/i18n/locales/en/sign-portal'
import { signPortal as nl } from '@weldsuite/i18n/locales/nl/sign-portal'
import { fill } from '@/lib/i18n'
import { LevelNotice, ReturnedNotice } from './eidas-notices'

afterEach(cleanup)

const dictionaries = { en, nl }

describe.each(['en', 'nl'] as const)('eIDAS notices (%s)', (locale) => {
  const t = dictionaries[locale]
  const withProvider = (template: string) => fill(template, { provider: 'Test QTSP' })

  it('says which level is asked and where the signer confirms who they are', () => {
    render(<LevelNotice level="qes" provider="Test QTSP" t={t} />)
    expect(screen.getByText(`${t.eidas.levelTitle.qes}.`, { exact: false })).toBeTruthy()
    expect(screen.getByText(withProvider(t.eidas.confirmWith), { exact: false })).toBeTruthy()
  })

  it('has a wording without a provider name', () => {
    render(<LevelNotice level="aes" provider={null} t={t} />)
    expect(screen.getByText(t.eidas.confirmWithoutProvider, { exact: false })).toBeTruthy()
  })

  it('tells a signer back from the provider what happened', () => {
    const { unmount } = render(<ReturnedNotice returned="failed" provider="Test QTSP" t={t} />)
    expect(screen.getByRole('alert').textContent).toBe(withProvider(t.eidas.returnedFailed))
    unmount()
    render(<ReturnedNotice returned="failed" provider={null} t={t} />)
    expect(screen.getByRole('alert').textContent).toBe(t.eidas.returnedFailedNoProvider)
    cleanup()
    render(<ReturnedNotice returned="cancelled" provider={null} t={t} />)
    expect(screen.getByRole('alert').textContent).toBe(t.eidas.returnedCancelled)
  })

  it('words the Finish button for a provider and without one', () => {
    expect(withProvider(t.eidas.finish)).toContain('Test QTSP')
    expect(t.eidas.finishNoProvider).not.toMatch(/[{}]/)
    expect(withProvider(t.eidas.returnedFailed)).toContain('Test QTSP')
    expect(t.eidas.returnedFailedNoProvider).not.toMatch(/[{}]/)
  })
})
