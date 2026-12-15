// @vitest-environment jsdom
import { createMemoryHistory, RouterProvider } from '@tanstack/react-router'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

import { themeScript } from '@/lib/theme'
import { getRouter } from '@/router'

// What jsdom lacks and the layout uses.
beforeAll(() => {
  let dark = false
  const listeners = new Set<() => void>()
  vi.stubGlobal('matchMedia', (query: string) => ({
    media: query,
    get matches() {
      return dark
    },
    addEventListener: (_: string, listener: () => void) => listeners.add(listener),
    removeEventListener: (_: string, listener: () => void) => listeners.delete(listener),
  }))
  Object.assign(globalThis, {
    setSystemDark(value: boolean) {
      dark = value
      for (const listener of listeners) listener()
    },
  })
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  )
  window.scrollTo = () => undefined
  // jsdom lays nothing out: the search button opens its dialog only when it has a size.
  Element.prototype.getBoundingClientRect = () =>
    ({ x: 0, y: 0, top: 0, left: 0, right: 100, bottom: 20, width: 100, height: 20, toJSON: () => ({}) }) as DOMRect
  Element.prototype.scrollIntoView = () => undefined
})

afterEach(() => {
  cleanup()
  window.localStorage.clear()
  document.documentElement.className = ''
})

/** The app at `path`, as the browser runs it (the real routes and pages). */
async function renderApp(path: string) {
  const router = getRouter()
  router.update({ ...router.options, history: createMemoryHistory({ initialEntries: [path] }) })
  // The root route's shell is the whole document (<html>); in a test it
  // renders inside a <div>, which React reports. That is the test, not the app.
  const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined)
  render(<RouterProvider router={router} />)
  await act(() => router.load())
  errors.mockRestore()
  return router
}

describe('a guide', () => {
  it('renders its title, content, table of contents and navigation', async () => {
    await renderApp('/weldhost/manage-dns-records')
    const article = await screen.findByRole('article')
    expect(within(article).getByRole('heading', { level: 1 }).textContent).toBe('Add DNS records')
    // The section in the header, and the page marked in the side navigation.
    expect(article.querySelector('header p')?.textContent).toBe('WeldHost')
    const current = screen
      .getAllByRole('link', { name: 'Add DNS records' })
      .find((link) => link.className.includes('font-semibold'))
    expect(current).toBeTruthy()
    // On this page: every entry links to a heading of the page.
    const toc = screen.getByRole('navigation', { name: 'On this page' })
    const entries = within(toc).getAllByRole('link')
    expect(entries.length).toBeGreaterThan(0)
    for (const entry of entries) {
      const id = entry.getAttribute('href')?.slice(1) ?? ''
      expect(document.getElementById(id), id).not.toBeNull()
    }
    // Previous and next follow the navigation.
    const linkAfter = (label: string) =>
      within(screen.getByText(label).parentElement as HTMLElement).getByRole('link').getAttribute('href')
    expect(linkAfter('Previous')).toBe('/weldhost/connect-external-domain')
    expect(linkAfter('Next')).toBe('/weldhost/register-domain')
  })

  it('opens a screenshot larger and zooms it', async () => {
    await renderApp('/weldhost')
    const figure = await screen.findByRole('button', { name: /View larger/ })
    fireEvent.click(figure)
    const dialog = await screen.findByRole('dialog')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Zoom in' }))
    expect(within(dialog).getByText('125%')).toBeTruthy()
    fireEvent.keyDown(window, { key: '+' })
    expect(within(dialog).getByText('150%')).toBeTruthy()
    fireEvent.keyDown(window, { key: '-' })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Zoom out' }))
    expect(within(dialog).getByText('100%')).toBeTruthy()
    fireEvent.keyDown(window, { key: '0' })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Reset zoom' }))
    fireEvent.click(within(dialog).getAllByRole('button', { name: 'Close' })[0]!)
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('moves to another guide in the app', async () => {
    const router = await renderApp('/weldhost')
    fireEvent.click(screen.getAllByRole('link', { name: 'Register a domain' })[0]!)
    await waitFor(() => expect(router.state.location.pathname).toBe('/weldhost/register-domain'))
    // Each guide mounts a layout of its own: look the article up again.
    await waitFor(
      () =>
        expect(within(screen.getByRole('article')).getByRole('heading', { level: 1 }).textContent).toBe(
          'Register a domain',
        ),
      { timeout: 5000 },
    )
  })

  it('shows the hero and quick links at home', async () => {
    await renderApp('/')
    expect(await screen.findByText('How can we help?')).toBeTruthy()
    expect(screen.getAllByRole('link', { name: /Open WeldSuite/ })[0]?.getAttribute('href')).toBe(
      'https://app.weldsuite.eu',
    )
  })

  it('shows code with its highlighting, and warnings', async () => {
    await renderApp('/weldpanel/get-started')
    const code = await screen.findAllByText((_, element) => element?.tagName === 'PRE')
    expect(code[0]?.textContent).toContain('https://app.weldsuite.eu/s.js')
    cleanup()
    await renderApp('/weldbooks/us')
    const article = await screen.findByRole('article')
    expect(article.querySelector('.bg-amber-50')).not.toBeNull()
  })

  it('says a guide does not exist', async () => {
    await renderApp('/no-such-guide')
    expect(await screen.findByText('Page not found')).toBeTruthy()
  })
})

describe('search', () => {
  it('finds a guide and goes to the heading', async () => {
    const router = await renderApp('/')
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true })
    const input = await screen.findByPlaceholderText('Find something...')
    fireEvent.change(input, { target: { value: 'mx record' } })
    const option = await screen.findAllByRole('option', undefined, { timeout: 5000 })
    expect(option.length).toBeGreaterThan(0)
    fireEvent.keyDown(input, { key: 'Enter' })
    await waitFor(() => expect(router.state.location.pathname).not.toBe('/'), { timeout: 5000 })
    expect(router.state.location.hash).not.toBe('')
  })

  it('says when nothing matches, and closes on Escape', async () => {
    await renderApp('/')
    fireEvent.click(screen.getByRole('button', { name: /Search docs/ }))
    const input = await screen.findByPlaceholderText('Find something...')
    fireEvent.change(input, { target: { value: 'qqqqzzzz' } })
    expect(await screen.findByText(/No results for/)).toBeTruthy()
    fireEvent.change(input, { target: { value: '' } })
    fireEvent.keyDown(input, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByPlaceholderText('Find something...')).toBeNull())
  })
})

describe('the theme', () => {
  it('follows a choice, keeps it, and clears it for the system', async () => {
    await renderApp('/weldhost')
    fireEvent.click(await screen.findByRole('button', { name: /Theme/ }))
    fireEvent.click(await screen.findByRole('option', { name: /Dark/ }))
    await waitFor(() => expect(document.documentElement.classList.contains('dark')).toBe(true))
    expect(window.localStorage.getItem('theme')).toBe('dark')

    fireEvent.click(screen.getByRole('button', { name: /Theme/ }))
    fireEvent.click(await screen.findByRole('option', { name: /System/ }))
    await waitFor(() => expect(window.localStorage.getItem('theme')).toBeNull())
    expect(document.documentElement.classList.contains('dark')).toBe(false)

    // Following the system: its change changes the page.
    act(() => (globalThis as unknown as { setSystemDark: (dark: boolean) => void }).setSystemDark(true))
    expect(document.documentElement.classList.contains('dark')).toBe(true)
    act(() => (globalThis as unknown as { setSystemDark: (dark: boolean) => void }).setSystemDark(false))

    // A choice made in another tab.
    act(() => {
      window.dispatchEvent(new StorageEvent('storage', { key: 'theme', newValue: 'dark' }))
    })
    expect(document.documentElement.classList.contains('dark')).toBe(true)
  })

  it('is set before the first paint from the stored choice', () => {
    window.localStorage.setItem('theme', 'dark')
    new Function(themeScript)()
    expect(document.documentElement.classList.contains('dark')).toBe(true)
    expect(document.documentElement.style.colorScheme).toBe('dark')
  })
})

describe('the phone layout', () => {
  it('opens the navigation and closes it on a link', async () => {
    const router = await renderApp('/weldhost')
    fireEvent.click(screen.getByRole('button', { name: 'Open navigation' }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.click(within(dialog).getByRole('link', { name: 'Companies and people' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/weldcrm/manage-contacts'))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })
})
