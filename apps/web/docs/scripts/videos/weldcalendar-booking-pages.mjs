/**
 * Support video: "How to create a booking page" (WeldCalendar).
 * Embedded in src/content/weldcalendar/booking-pages.md.
 */
import { mockApi } from '../mock-api.mjs'

const PAGE = {
  title: 'Intro call',
  slug: 'intro-call',
  duration: 30,
  fridayEnd: '13:00',
  bufferAfter: '10',
  description: 'A short call to get to know each other and see how we can help.',
}

const calendars = [
  { id: 'cal_alex', name: 'Alex Morgan', color: '#3b82f6', ownerId: 'user_alex', isDefault: true, isActive: true, isOwn: true, permission: 'manage' },
]

const page1 = (data) => ({ data, pagination: { totalCount: data.length, hasMore: false, cursor: null } })

/** Monday of the week containing the 1st (the month grid's first cell) plus `dayOffset`, at "HH:MM". */
function dateAt(dayOffset, time) {
  const [h, m] = time.split(':').map(Number)
  const d = new Date()
  d.setDate(1)
  d.setHours(0, 0, 0, 0)
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7) + dayOffset)
  d.setHours(h, m, 0, 0)
  return d.toISOString()
}

function event(id, title, dayOffset, start, end) {
  return {
    id, calendarId: 'cal_alex', type: 'meeting', title, allDay: false, status: 'confirmed', priority: 'normal',
    startTime: dateAt(dayOffset, start), endTime: dateAt(dayOffset, end),
    createdAt: '2026-01-15T12:00:00.000Z', updatedAt: '2026-01-15T12:00:00.000Z',
  }
}

const calendarEvents = [
  event('evt_1', 'Team standup', 0, '09:30', '10:00'),
  event('evt_2', 'Design review', 1, '14:00', '15:00'),
  event('evt_3', 'Client call: Northfield', 2, '11:00', '12:00'),
  event('evt_4', 'Team standup', 7, '09:30', '10:00'),
  event('evt_5', 'Sprint planning', 8, '13:00', '14:30'),
  event('evt_6', 'Team standup', 14, '09:30', '10:00'),
  event('evt_7', '1:1 with Priya', 16, '11:00', '11:30'),
  event('evt_8', 'Team standup', 21, '09:30', '10:00'),
]

async function mockRoutes(page, env) {
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(env.platformBase).origin }).catch(() => {})

  // The booking link field shows "<portal origin>/<workspace slug>/". Without a
  // signed-in workspace that is the dev server origin, so show what a real
  // workspace sees instead.
  await page.addInitScript(() => {
    const relabel = () => {
      for (const el of document.querySelectorAll('span.select-none')) {
        if (/^[\w.:-]+\/\/$/.test(el.textContent ?? '')) el.textContent = 'book.example.com/acme/'
      }
      // Nor is there a signed-in user whose name and initials it can show.
      for (const el of document.querySelectorAll('p, span, div')) {
        if (el.childElementCount) continue
        if (el.textContent === 'User') el.textContent = 'Alex Morgan'
        if (el.textContent === 'U') el.textContent = 'AM'
      }
    }
    new MutationObserver(relabel).observe(document, { childList: true, subtree: true })
  })

  const bookingPages = []

  return mockApi(page, new URL(env.platformBase).origin, [
    ['GET /api/calendars', () => ({ data: calendars })],
    ['GET /api/booking-pages', () => page1(bookingPages)],
    [
      /^GET \/api\/booking-pages\/[^/]+$/,
      ({ url }) => {
        const id = url.pathname.split('/').pop()
        const found = bookingPages.find((p) => p.id === id)
        return found ? { data: found } : { status: 404, body: { error: { code: 'not_found', message: 'Not found' } } }
      },
    ],
    [
      'POST /api/booking-pages',
      ({ json }) => {
        const id = `bp_${bookingPages.length + 1}`
        bookingPages.push({
          isActive: true,
          ...json,
          id,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        })
        return { data: { id } }
      },
    ],
    ['GET /api/calendar-events/range', () => ({ data: calendarEvents })],
    ['GET /api/calendar-events/upcoming', () => ({ data: [] })],
    ['GET /api/integrations/connections', () => page1([])],
  ])
}

/** Scroll the week grid so the working day (8 AM) is at the top. */
async function showWorkingHours(page) {
  await page.evaluate(() => {
    const scrollers = [...document.querySelectorAll('div')].filter((el) => {
      const overflow = getComputedStyle(el).overflowY
      return (overflow === 'auto' || overflow === 'scroll') && el.scrollHeight > el.clientHeight + 200 && (el.textContent ?? '').includes('9 AM')
    })
    const grid = scrollers.at(-1)
    if (grid) grid.scrollTop = 8 * (grid.scrollHeight / 24)
  })
  await page.waitForTimeout(400)
}

async function run(d, page) {
  await d.caption('Click **Add booking page** in the sidebar')
  await d.click(page.getByRole('button', { name: 'Add booking page', exact: true }))
  const title = page.getByPlaceholder('Add title')
  await title.waitFor({ state: 'visible' })
  await showWorkingHours(page)

  await d.caption('Enter a title')
  await title.fill('')
  await d.type(title, PAGE.title)

  await d.caption('Choose how long each appointment lasts')
  await d.click(page.getByRole('combobox').filter({ hasText: '2 hours' }))
  await d.click(page.getByRole('option', { name: '30 minutes' }))

  await d.caption('Set the days and hours people can book')
  await d.moveTo(page.getByText('Fri', { exact: true }).last())
  await d.pause(900)

  await d.caption('Add a buffer between appointments')
  await d.click(page.getByText('Booked appointment settings'))
  const buffer = page.locator("xpath=//label[normalize-space()='Buffer after']/following::input[1]")
  await d.click(buffer)
  await page.keyboard.press('ControlOrMeta+a')
  await d.write(PAGE.bufferAfter)

  await d.caption('Click **Continue**')
  await d.click(page.getByRole('button', { name: 'Continue', exact: true }))
  const slug = page.getByPlaceholder('my-booking-page')
  await slug.waitFor({ state: 'visible' })

  await d.caption('Check the link people will use')
  await d.moveTo(slug)

  await d.caption('Add a description for your guests')
  await d.type(page.getByPlaceholder('Add description'), PAGE.description)

  await d.caption('Click **Create**')
  await d.click(page.getByRole('button', { name: 'Create', exact: true }))
  await page.getByText('Booking page saved').first().waitFor({ state: 'visible' })
  await showWorkingHours(page)

  await d.caption('Copy the link and send it to your guests')
  await d.moveTo(page.locator('[data-sidebar="menu-button"]', { hasText: PAGE.title }))
  await d.click(page.getByRole('button', { name: `Copy booking link for ${PAGE.title}` }))
  await page.getByText('Booking link copied').first().waitFor({ state: 'visible' })
  await d.pause(1200)
}

export default {
  name: 'weldcalendar-booking-pages',
  app: 'weldcalendar',
  url: (env) => `${env.platformBase}/preview/weldcalendar`,
  readySelector: 'text=Add booking page',
  intro: { title: 'How to create a booking page', subtitle: 'Let people book time with you from a public link' },
  outro: { title: "That's it", subtitle: 'More guides at help.weldsuite.eu' },
  mockRoutes,
  run,
}
