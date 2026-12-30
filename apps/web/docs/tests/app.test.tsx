// @vitest-environment jsdom
import { createMemoryHistory, RouterProvider } from '@tanstack/react-router'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

import { getRouter } from '@/router'

// What jsdom lacks and the layout uses.
beforeAll(() => {
  vi.stubGlobal('matchMedia', (query: string) => ({
    media: query,
    matches: false,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }))
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  )
  vi.stubGlobal(
    'PointerEvent',
    class extends MouseEvent {
      readonly pointerType: string
      constructor(type: string, init: PointerEventInit = {}) {
        super(type, init)
        this.pointerType = init.pointerType ?? ''
      }
    },
  )
  window.scrollTo = () => undefined
  Element.prototype.scrollIntoView = () => undefined
})

afterEach(() => {
  cleanup()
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
  it('renders its title, breadcrumb, table of contents and navigation', async () => {
    await renderApp('/weldhost/manage-dns-records')
    const article = await screen.findByRole('article')
    expect(within(article).getByRole('heading', { level: 1 }).textContent).toBe('Add DNS records')
    // The breadcrumb leads back to the section, and names the page.
    const breadcrumb = screen.getByRole('navigation', { name: 'Breadcrumb' })
    expect(within(breadcrumb).getByRole('link', { name: 'WeldHost' }).getAttribute('href')).toBe('/weldhost')
    expect(breadcrumb.querySelector('[aria-current="page"]')?.textContent).toBe('Add DNS records')
    // The side navigation marks the page, and only the page.
    const topics = screen.getByRole('navigation', { name: 'Help topics' })
    const current = [...topics.querySelectorAll('[aria-current="page"]')].map((link) => link.textContent)
    expect(current).toEqual(['Add DNS records'])
    // On this page: every entry links to a heading of the page.
    const toc = screen.getByRole('navigation', { name: 'On this page' })
    const entries = within(toc).getAllByRole('link')
    expect(entries.length).toBeGreaterThan(0)
    for (const entry of entries) {
      const id = entry.getAttribute('href')?.slice(1) ?? ''
      expect(document.getElementById(id), id).not.toBeNull()
    }
  })

  it('scrolls smoothly to a heading from the contents, marking it at once', async () => {
    const router = await renderApp('/weldhost/manage-dns-records')
    const toc = await screen.findByRole('navigation', { name: 'On this page' })
    const scrolls: Array<[string, unknown]> = []
    const scrollIntoView = vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(function (
      this: Element,
      options,
    ) {
      scrolls.push([this.id, options])
    })
    const entry = within(toc).getByRole('link', { name: 'Locked records' })
    fireEvent.click(entry)
    expect(entry.getAttribute('aria-current')).toBe('location')
    // One scroll, smooth: the router does not jump there as well.
    await waitFor(() => expect(router.state.location.hash).toBe('locked-records'))
    expect(scrolls).toEqual([['locked-records', { behavior: 'smooth', block: 'start' }]])
    // Keyboard focus follows once the scroll has ended.
    await waitFor(() => expect(document.activeElement?.id).toBe('locked-records'))
    scrollIntoView.mockRestore()
  })

  it('asks whether it helped', async () => {
    await renderApp('/weldhost/manage-dns-records')
    expect(await screen.findByText('Did this article answer your question?')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Yes' }))
    // First the answer's colour, then the thanks, announced.
    expect(screen.queryByText('Glad it helped!')).toBeNull()
    const title = await screen.findByText('Glad it helped!', undefined, { timeout: 2000 })
    expect(title.closest('output')?.textContent).toContain('Thanks for letting us know.')
    expect(screen.queryByRole('button', { name: 'No' })).toBeNull()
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

  it('opens and closes a section of the side navigation', async () => {
    await renderApp('/weldhost')
    const topics = screen.getByRole('navigation', { name: 'Help topics' })
    const caret = within(topics).getByRole('button', { name: 'WeldCRM pages' })
    expect(caret.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(caret)
    expect(caret.getAttribute('aria-expanded')).toBe('true')
    const pages = document.getElementById(caret.getAttribute('aria-controls') ?? '')
    expect(pages?.hasAttribute('inert')).toBe(false)
    expect(within(pages!).getByRole('link', { name: 'Companies and people' })).toBeTruthy()
    fireEvent.click(caret)
    expect(pages?.hasAttribute('inert')).toBe(true)
  })

  it('lists a section\'s guides as cards on its own page', async () => {
    await renderApp('/weldmail')
    expect(await screen.findByRole('heading', { level: 1, name: 'WeldMail' })).toBeTruthy()
    const card = screen
      .getAllByRole('link')
      .find((link) => link.querySelector('h3')?.textContent === 'Add an email address')
    expect(card?.getAttribute('href')).toBe('/weldmail/connect-account')
    expect(card?.querySelector('p')?.textContent).toMatch(/mailbox/i)
  })

  it('shows the hero, the cards and the first guides at home', async () => {
    await renderApp('/')
    expect(await screen.findByRole('heading', { level: 1, name: 'How can we help?' })).toBeTruthy()
    expect(screen.getByRole('heading', { level: 2, name: /Get started with/ })).toBeTruthy()
    expect(screen.getAllByRole('link', { name: /Open WeldSuite/ })[0]?.getAttribute('href')).toBe(
      'https://app.weldsuite.eu',
    )
    expect(screen.getAllByRole('link', { name: 'Sign in' })[0]?.getAttribute('href')).toBe(
      'https://app.weldsuite.eu/auth/login',
    )
  })

  it('shows code with its highlighting, and warnings', async () => {
    await renderApp('/weldpanel/get-started')
    const code = await screen.findAllByText((_, element) => element?.tagName === 'PRE')
    expect(code[0]?.textContent).toContain('https://app.weldsuite.eu/s.js')
    cleanup()
    await renderApp('/weldbooks/us')
    const article = await screen.findByRole('article')
    expect(article.querySelector('.callout-warning')).not.toBeNull()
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
    const input = await screen.findByPlaceholderText('Search help...')
    fireEvent.change(input, { target: { value: 'mx record' } })
    // The suggestions (the first is "Find your way around") give way to the results.
    await waitFor(
      () => {
        const options = screen.getAllByRole('option')
        expect(options[0]?.textContent).not.toContain('Find your way around')
      },
      { timeout: 4000 },
    )
    fireEvent.keyDown(input, { key: 'Enter' })
    await waitFor(() => expect(router.state.location.pathname).not.toBe('/'), { timeout: 5000 })
    expect(router.state.location.hash).not.toBe('')
  })

  it('lists popular guides before anything is typed', async () => {
    await renderApp('/weldhost')
    fireEvent.click(screen.getAllByRole('button', { name: 'Search docs' })[0]!)
    await screen.findByPlaceholderText('Search help...')
    const options = await screen.findAllByRole('option')
    expect(options[0]?.textContent).toContain('Find your way around')
  })

  it('runs a popular search from the home page', async () => {
    await renderApp('/')
    fireEvent.click(await screen.findByRole('button', { name: 'domains' }))
    const input = await screen.findByPlaceholderText('Search help...')
    expect((input as HTMLInputElement).value).toBe('domains')
    expect((await screen.findAllByRole('option', undefined, { timeout: 5000 })).length).toBeGreaterThan(0)
  })

  it('says when nothing matches, and closes on Escape', async () => {
    await renderApp('/')
    fireEvent.click(screen.getAllByRole('button', { name: 'Search docs' })[0]!)
    const input = await screen.findByPlaceholderText('Search help...')
    fireEvent.change(input, { target: { value: 'qqqqzzzz' } })
    expect(await screen.findByText(/No results for/)).toBeTruthy()
    fireEvent.change(input, { target: { value: '' } })
    fireEvent.keyDown(input, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByPlaceholderText('Search help...')).toBeNull())
  })
})

describe('the phone layout', () => {
  it('opens the contents and closes them on a link', async () => {
    const router = await renderApp('/weldhost')
    fireEvent.click(screen.getByRole('button', { name: 'Contents' }))
    const dialog = await screen.findByRole('dialog', { name: 'Contents' })
    fireEvent.click(within(dialog).getByRole('button', { name: 'WeldCRM pages' }))
    fireEvent.click(within(dialog).getByRole('link', { name: 'Companies and people' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/weldcrm/manage-contacts'))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('closes the contents on a link to the page that is already open', async () => {
    // The dialog compares the link with the browser's address, which the test's router does not set.
    window.history.replaceState(null, '', '/weldhost')
    const router = await renderApp('/weldhost')
    fireEvent.click(screen.getByRole('button', { name: 'Contents' }))
    const dialog = await screen.findByRole('dialog', { name: 'Contents' })
    fireEvent.click(within(dialog).getByRole('link', { name: 'WeldHost' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(router.state.location.pathname).toBe('/weldhost')
    window.history.replaceState(null, '', '/')
  })

  it('opens the menu with the website\'s links, and closes it on Escape', async () => {
    await renderApp('/weldhost')
    fireEvent.click(screen.getByRole('button', { name: 'Open menu' }))
    const menu = screen.getByRole('navigation', { name: 'Menu' })
    expect(within(menu).getByRole('link', { name: 'Start free trial' }).getAttribute('href')).toBe(
      'https://app.weldsuite.eu/auth/register',
    )
    expect(within(menu).queryByRole('link', { name: /WeldMail/ })).toBeNull()
    fireEvent.click(within(menu).getByRole('button', { name: 'Products' }))
    expect(within(menu).getByRole('link', { name: /WeldMail/ }).getAttribute('href')).toBe(
      'https://www.weldsuite.eu/products/mail',
    )
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('navigation', { name: 'Menu' })).toBeNull()
  })

  it('shows one section of the menu at a time, and folds it away again', async () => {
    await renderApp('/weldhost')
    fireEvent.click(screen.getByRole('button', { name: 'Open menu' }))
    const menu = screen.getByRole('navigation', { name: 'Menu' })
    const productsButton = within(menu).getByRole('button', { name: 'Products' })
    const resourcesButton = within(menu).getByRole('button', { name: 'Resources' })
    fireEvent.click(productsButton)
    fireEvent.click(resourcesButton)
    expect(productsButton.getAttribute('aria-expanded')).toBe('false')
    expect(within(menu).queryByRole('link', { name: /WeldMail/ })).toBeNull()
    expect(resourcesButton.getAttribute('aria-expanded')).toBe('true')
    fireEvent.click(resourcesButton)
    expect(resourcesButton.getAttribute('aria-expanded')).toBe('false')
  })

  it('closes the menu when the focus leaves it, not when it moves inside it', async () => {
    await renderApp('/weldhost')
    const button = screen.getByRole('button', { name: 'Open menu' })
    fireEvent.click(button)
    const menu = screen.getByRole('navigation', { name: 'Menu' })
    act(() => button.focus())
    act(() => within(menu).getByRole('button', { name: 'Products' }).focus())
    expect(screen.getByRole('navigation', { name: 'Menu' })).toBeTruthy()
    act(() => screen.getByRole('button', { name: 'Contents' }).focus())
    expect(screen.queryByRole('navigation', { name: 'Menu' })).toBeNull()
  })
})

describe('the header', () => {
  it('opens one of the website\'s menus at a time, and closes it on Escape', async () => {
    await renderApp('/weldhost')
    const main = screen.getByRole('navigation', { name: 'Main' })
    const productsButton = within(main).getByRole('button', { name: 'Products' })
    const resourcesButton = within(main).getByRole('button', { name: 'Resources' })
    expect(within(main).getByRole('link', { name: 'Pricing' }).getAttribute('href')).toBe(
      'https://www.weldsuite.eu/pricing',
    )
    fireEvent.click(productsButton)
    expect(productsButton.getAttribute('aria-expanded')).toBe('true')
    expect(within(main).getByRole('link', { name: /WeldCRM/ }).getAttribute('href')).toBe(
      'https://www.weldsuite.eu/products/crm',
    )
    fireEvent.click(resourcesButton)
    expect(productsButton.getAttribute('aria-expanded')).toBe('false')
    expect(resourcesButton.getAttribute('aria-expanded')).toBe('true')
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(resourcesButton.getAttribute('aria-expanded')).toBe('false')
  })

  /** The two menus' buttons, and whether each is open. */
  async function renderMenus() {
    await renderApp('/weldhost')
    const main = screen.getByRole('navigation', { name: 'Main' })
    const productsButton = within(main).getByRole('button', { name: 'Products' })
    const resourcesButton = within(main).getByRole('button', { name: 'Resources' })
    const isOpen = (button: HTMLElement) => button.getAttribute('aria-expanded') === 'true'
    return { main, productsButton, resourcesButton, isOpen }
  }

  it('opens a menu under the mouse, and closes it a moment after the mouse has left', async () => {
    const { productsButton, resourcesButton, isOpen } = await renderMenus()
    const mouse = { pointerType: 'mouse' }
    fireEvent.pointerEnter(productsButton.closest('li')!, mouse)
    expect(isOpen(productsButton)).toBe(true)
    // The click of the mouse that opened it leaves it open.
    fireEvent.click(productsButton, { detail: 1 })
    expect(isOpen(productsButton)).toBe(true)
    // On to the other menu before the first has closed: that one stays open.
    fireEvent.pointerLeave(productsButton.closest('li')!, mouse)
    expect(isOpen(productsButton)).toBe(true)
    fireEvent.pointerEnter(resourcesButton.closest('li')!, mouse)
    expect([isOpen(productsButton), isOpen(resourcesButton)]).toEqual([false, true])
    fireEvent.pointerLeave(resourcesButton.closest('li')!, mouse)
    await waitFor(() => expect(isOpen(resourcesButton)).toBe(false))
  })

  it('opens and closes a menu by tapping it, not by touching it', async () => {
    const { productsButton, isOpen } = await renderMenus()
    const touch = { pointerType: 'touch' }
    fireEvent.pointerEnter(productsButton.closest('li')!, touch)
    expect(isOpen(productsButton)).toBe(false)
    fireEvent.click(productsButton, { detail: 1 })
    fireEvent.pointerLeave(productsButton.closest('li')!, touch)
    expect(isOpen(productsButton)).toBe(true)
    fireEvent.click(productsButton, { detail: 1 })
    expect(isOpen(productsButton)).toBe(false)
  })

  it('closes a menu on a press outside it, not on one inside it', async () => {
    const { main, productsButton, isOpen } = await renderMenus()
    fireEvent.click(productsButton)
    fireEvent.pointerDown(within(main).getByRole('link', { name: /WeldCRM/ }))
    expect(isOpen(productsButton)).toBe(true)
    fireEvent.keyDown(document, { key: 'a' })
    expect(isOpen(productsButton)).toBe(true)
    fireEvent.pointerDown(screen.getByRole('article'))
    expect(isOpen(productsButton)).toBe(false)
  })

  it('gives the focus back to the button on Escape, and closes when the focus moves on', async () => {
    const { main, productsButton, isOpen } = await renderMenus()
    fireEvent.click(productsButton)
    act(() => within(main).getByRole('link', { name: /WeldCRM/ }).focus())
    expect(isOpen(productsButton)).toBe(true)
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(isOpen(productsButton)).toBe(false)
    expect(document.activeElement).toBe(productsButton)
    fireEvent.click(productsButton)
    act(() => within(main).getByRole('link', { name: 'Pricing' }).focus())
    expect(isOpen(productsButton)).toBe(false)
  })
})

describe('an app\'s logo', () => {
  it('stands beside the title of the app\'s first page, not of its guides', async () => {
    await renderApp('/weldhost')
    const title = await screen.findByRole('heading', { level: 1, name: 'WeldHost' })
    expect(title.parentElement?.querySelector('img')?.getAttribute('src')).toBe('/images/apps/weldhost.svg')
    cleanup()
    await renderApp('/weldhost/manage-dns-records')
    const guide = await screen.findByRole('heading', { level: 1, name: 'Add DNS records' })
    expect(guide.parentElement?.querySelector('img')).toBeNull()
  })
})
