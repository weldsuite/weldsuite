// @vitest-environment jsdom
import { createMemoryHistory, RouterProvider } from '@tanstack/react-router'
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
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
      return query.includes('prefers-color-scheme: dark') ? dark : false
    },
    addEventListener: (_: string, listener: () => void) =>
      listeners.add(listener),
    removeEventListener: (_: string, listener: () => void) =>
      listeners.delete(listener),
    addListener: (listener: () => void) => listeners.add(listener),
    removeListener: (listener: () => void) => listeners.delete(listener),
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
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
      takeRecords() {
        return []
      }
    },
  )
  window.scrollTo = () => undefined
  // jsdom lays nothing out: the search buttons open their dialogs from the
  // keyboard only when they have a size.
  Element.prototype.getBoundingClientRect = () =>
    ({
      x: 0,
      y: 0,
      top: 0,
      left: 0,
      right: 100,
      bottom: 20,
      width: 100,
      height: 20,
      toJSON: () => ({}),
    }) as DOMRect
  Element.prototype.scrollIntoView = () => undefined
})

afterEach(() => {
  cleanup()
  window.localStorage.clear()
  document.documentElement.className = ''
})

const setSystemDark = (dark: boolean) =>
  (
    globalThis as unknown as { setSystemDark: (dark: boolean) => void }
  ).setSystemDark(dark)

/** The app at `path`, as the browser runs it (the real routes and pages). */
async function renderApp(path: string) {
  const router = getRouter()
  router.update({
    ...router.options,
    history: createMemoryHistory({ initialEntries: [path] }),
  })
  // The root route's shell is the whole document (<html>); in a test it
  // renders inside a <div>, which React reports. That is the test, not the app.
  const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined)
  render(<RouterProvider router={router} />)
  await act(() => router.load())
  errors.mockRestore()
  return router
}

const heading = async () =>
  within(await screen.findByRole('article')).getByRole('heading', { level: 1 })
    .textContent

describe('a page', () => {
  it('renders its content, and its sections in the navigation with their methods', async () => {
    const router = await renderApp('/people')
    expect(await heading()).toBe('People')
    expect(router.state.matches.at(-1)?.loaderData).toMatchObject({
      title: 'People',
      description: expect.stringContaining('people endpoints'),
    })
    const current = screen
      .getAllByRole('link', { name: 'People' })
      .find((link) => link.getAttribute('aria-current'))
    expect(current?.getAttribute('aria-current')).toBe('page')
    const sections = screen
      .getAllByRole('link')
      .filter((link) => link.getAttribute('href')?.startsWith('/people#'))
    expect(sections.length).toBeGreaterThan(3)
    expect(sections.some((link) => link.textContent?.includes('POST'))).toBe(
      true,
    )
    // Each section links to a heading of the page.
    for (const link of sections) {
      const id = link.getAttribute('href')?.split('#')[1] ?? ''
      expect(document.getElementById(id), id).not.toBeNull()
    }
  })

  it('shows the introduction at home', async () => {
    await renderApp('/')
    expect(await heading()).toBe('WeldSuite API Documentation')
  })

  it('moves to another page in the app', async () => {
    const router = await renderApp('/people')
    await screen.findByRole('article')
    fireEvent.click(screen.getAllByRole('link', { name: 'Companies' })[0]!)
    await waitFor(() =>
      expect(router.state.location.pathname).toBe('/companies'),
    )
    await waitFor(
      () =>
        expect(
          within(screen.getByRole('article')).getByRole('heading', { level: 1 })
            .textContent,
        ).toBe('Companies'),
      {
        timeout: 5000,
      },
    )
  })

  it('says a page does not exist', async () => {
    await renderApp('/no-such-page')
    expect(await screen.findByText('Page not found')).toBeTruthy()
  })
})

// The first search loads the index, which the plugin builds from every page.
describe('search', { timeout: 20_000 }, () => {
  it('opens with Ctrl+K', async () => {
    await renderApp('/')
    await screen.findByRole('article')
    expect(screen.queryAllByPlaceholderText('Find something...')).toHaveLength(
      0,
    )
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true })
    // The wide and the phone layout's dialogs both answer the shortcut.
    expect(
      (await screen.findAllByPlaceholderText('Find something...')).length,
    ).toBeGreaterThan(0)
  })

  it('finds a page and goes to it', async () => {
    const router = await renderApp('/')
    await screen.findByRole('article')
    fireEvent.click(
      screen.getAllByRole('button', { name: 'Find something...' })[0]!,
    )
    const input = await screen.findByPlaceholderText('Find something...')
    fireEvent.change(input, { target: { value: 'invoice' } })
    const options = await screen.findAllByRole('option', undefined, {
      timeout: 10_000,
    })
    expect(options.length).toBeGreaterThan(0)
    fireEvent.keyDown(input, { key: 'Enter' })
    await waitFor(() => expect(router.state.location.pathname).not.toBe('/'), {
      timeout: 5000,
    })
    await waitFor(() =>
      expect(screen.queryByPlaceholderText('Find something...')).toBeNull(),
    )
  })

  it('says when nothing matches, and closes on Escape', async () => {
    await renderApp('/')
    fireEvent.click(
      screen.getAllByRole('button', { name: 'Find something...' })[0]!,
    )
    const input = await screen.findByPlaceholderText('Find something...')
    fireEvent.change(input, { target: { value: 'qqqqzzzz' } })
    expect(
      await screen.findByText(/Nothing found for/, undefined, {
        timeout: 5000,
      }),
    ).toBeTruthy()
    // Escape clears a query first; on an empty one it closes the dialog.
    fireEvent.change(input, { target: { value: '' } })
    fireEvent.keyDown(input, { key: 'Escape' })
    await waitFor(() =>
      expect(screen.queryByPlaceholderText('Find something...')).toBeNull(),
    )
  })
})

describe('the theme', () => {
  it('switches to the opposite of what shows, and back to the system', async () => {
    await renderApp('/people')
    // The system is light: the toggle offers dark, and stores it.
    fireEvent.click(
      (
        await screen.findAllByRole('button', { name: 'Switch to dark theme' })
      )[0]!,
    )
    await waitFor(() =>
      expect(document.documentElement.classList.contains('dark')).toBe(true),
    )
    expect(window.localStorage.getItem('theme')).toBe('dark')

    // Back to light is what the system shows: nothing stored, the system rules.
    fireEvent.click(
      screen.getAllByRole('button', { name: 'Switch to light theme' })[0]!,
    )
    await waitFor(() => expect(window.localStorage.getItem('theme')).toBeNull())
    expect(document.documentElement.classList.contains('dark')).toBe(false)

    // Following the system: its change changes the page.
    act(() => setSystemDark(true))
    expect(document.documentElement.classList.contains('dark')).toBe(true)
    expect(
      screen.getAllByRole('button', { name: 'Switch to light theme' }).length,
    ).toBeGreaterThan(0)
    // With the system dark, light is the override that gets stored.
    fireEvent.click(
      screen.getAllByRole('button', { name: 'Switch to light theme' })[0]!,
    )
    await waitFor(() =>
      expect(window.localStorage.getItem('theme')).toBe('light'),
    )
    act(() => setSystemDark(false))

    // A choice made in another tab.
    act(() => {
      window.dispatchEvent(
        new StorageEvent('storage', { key: 'theme', newValue: 'dark' }),
      )
    })
    expect(document.documentElement.classList.contains('dark')).toBe(true)
    act(() => {
      window.dispatchEvent(
        new StorageEvent('storage', { key: 'theme', newValue: null }),
      )
      window.dispatchEvent(
        new StorageEvent('storage', { key: 'other', newValue: 'dark' }),
      )
    })
    expect(document.documentElement.classList.contains('dark')).toBe(false)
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
    const router = await renderApp('/people')
    await screen.findByRole('article')
    fireEvent.click(screen.getByRole('button', { name: 'Toggle navigation' }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.click(within(dialog).getByRole('link', { name: 'Sprints' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/sprints'))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull(), {
      timeout: 5000,
    })
  })
})
