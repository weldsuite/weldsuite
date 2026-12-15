// WeldCalendar: the month view (weldcalendar/index.md) and an open event
// (weldcalendar/create-events.md). The fixtures come from the support video
// (`../videos/weldcalendar-create-events.mjs`); `extend` fills the month and
// gives the opened event its location, description and guests.
import eventsVideo from '../videos/weldcalendar-create-events.mjs'
import { moduleShot } from './shot.mjs'

/** Answers `handlers` first and hands every other call on to `base` (a video's `mockRoutes`). */
const extend = (base, handlers) => async (page, env) => {
  await base(page, env)
  const platformOrigin = new URL(env.platformBase).origin
  await page.route(
    (url) => url.pathname.startsWith('/api/') && url.origin !== platformOrigin,
    async (route) => {
      const request = route.request()
      const url = new URL(request.url())
      const signature = `${request.method()} ${url.pathname}`
      const match = handlers.find(([m]) => (typeof m === 'string' ? m === signature : m.test(signature)))
      if (!match) return route.fallback()
      const body = await match[1]({ url })
      await route.fulfill({
        status: 200,
        headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
    },
  )
}

const MINE = 'cal_alex'
const TEAM = 'cal_team'

/** The Monday the month grid starts on, so the events fill whichever month is shown. */
function gridStart() {
  const d = new Date()
  d.setDate(1)
  d.setHours(0, 0, 0, 0)
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7))
  return d
}

function at(day, time) {
  const [h, m] = time.split(':').map(Number)
  const d = gridStart()
  d.setDate(d.getDate() + day)
  d.setHours(h, m, 0, 0)
  return d.toISOString()
}

function event(id, calendarId, title, day, start, end, extra = {}) {
  return {
    id: `evt_${id}`,
    calendarId,
    type: 'meeting',
    title,
    startTime: at(day, start),
    endTime: at(day, end),
    allDay: false,
    status: 'confirmed',
    priority: 'normal',
    organizerId: 'user_alex',
    createdAt: '2026-01-15T12:00:00.000Z',
    updatedAt: '2026-01-15T12:00:00.000Z',
    ...extra,
  }
}

const OPENED = 'Client call: Northfield'

const standups = [0, 7, 14, 21, 28].map((day) => event(`standup_${day}`, TEAM, 'Team standup', day, '09:30', '10:00'))

const events = [
  ...standups,
  event('design', MINE, 'Design review', 1, '14:00', '15:00'),
  event('northfield', MINE, OPENED, 2, '11:00', '12:00', {
    type: 'call',
    priority: 'high',
    location: 'Meeting room 2, Keizersgracht 120',
    description: 'Go through the signed proposal and agree on the kickoff date.',
    attendees: [
      { email: 'priya.shah@northfield.example', name: 'Priya Shah', status: 'accepted' },
      { email: 'daniel@acme.example', name: 'Daniel Okafor', status: 'accepted' },
      { email: 'jamie.rivera@example.com', name: 'Jamie Rivera', status: 'tentative' },
    ],
  }),
  event('budget', MINE, 'Budget check-in', 3, '15:30', '16:00'),
  event('lunch_mia', MINE, 'Lunch with Mia', 3, '12:30', '13:30'),
  event('lunch', TEAM, 'Team lunch', 4, '12:00', '13:00'),
  event('sprint', MINE, 'Sprint planning', 8, '13:00', '14:30'),
  event('supplier', MINE, 'Supplier call', 9, '10:00', '10:30', { type: 'call' }),
  event('website', TEAM, 'Website sync', 9, '14:00', '14:30'),
  event('demo', MINE, 'Demo prep', 10, '15:00', '16:00'),
  event('quarterly', TEAM, 'Quarterly review', 11, '10:00', '12:00'),
  event('interview', MINE, 'Interview: designer', 15, '14:00', '15:00'),
  event('priya', MINE, '1:1 with Priya', 16, '11:00', '11:30'),
  event('invoices', MINE, 'Invoice run', 16, '15:00', '16:00'),
  event('workshop', MINE, 'Product workshop', 17, '14:00', '16:00'),
  event('drinks', TEAM, 'Friday drinks', 18, '17:00', '18:30'),
  event('roadmap', TEAM, 'Roadmap review', 22, '13:00', '14:00'),
  event('vendor', MINE, 'Vendor call', 23, '10:30', '11:00', { type: 'call' }),
  event('training', TEAM, 'Support training', 24, '09:00', '12:00'),
  event('dentist', MINE, 'Dentist', 25, '08:30', '09:15', { type: 'appointment' }),
  event('retro', TEAM, 'Sprint retro', 29, '15:00', '16:00'),
]

const fuller = extend(eventsVideo.mockRoutes, [['GET /api/calendar-events/range', () => ({ data: events })]])

export default [
  moduleShot('weldcalendar-month.png', '/weldcalendar', 'text=Design review', {
    selector: '[data-video-frame]',
    mockRoutes: fuller,
  }),
  moduleShot('weldcalendar-event.png', '/weldcalendar', `text=${OPENED}`, {
    selector: '[data-video-frame]',
    mockRoutes: fuller,
    steps: async (page) => {
      await page.getByText(OPENED).first().click()
      await page.getByText('Meeting room 2').first().waitFor({ state: 'visible' })
      await page.mouse.move(160, 800)
    },
  }),
]
