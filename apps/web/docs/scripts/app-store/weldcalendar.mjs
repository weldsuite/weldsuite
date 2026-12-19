// WeldCalendar's App Store images: Sanne's week at Velvoort (dealer visits,
// a roadshow stop, test rides, the Cargo C3 prototype), the month with a
// dealer visit open, the "Book a test ride" booking page's hours, and a new
// meeting being planned. Data from `./company.mjs`.
import { ME, TEAM, customer, member } from './company.mjs'
import { appShot, daysAgo, list, velvoort } from './shot.mjs'

const MINE = 'cal_sanne'
const TEAM_CAL = 'cal_velvoort'
const ROADSHOW = 'cal_roadshow'
const TESTRIDES = 'cal_testrides'
const JORIS = 'cal_joris'

const calendars = [
  { id: MINE, name: ME.name, color: '#3b82f6', ownerId: ME.id, isDefault: true, isActive: true, isOwn: true, permission: 'manage' },
  { id: TEAM_CAL, name: 'Velvoort team', color: '#10b981', ownerId: ME.id, isDefault: false, isActive: true, isOwn: true, permission: 'manage' },
  { id: ROADSHOW, name: 'Spring dealer roadshow', color: '#f59e0b', ownerId: ME.id, isDefault: false, isActive: true, isOwn: true, permission: 'manage' },
  { id: TESTRIDES, name: 'Test rides', color: '#8b5cf6', ownerId: ME.id, isDefault: false, isActive: true, isOwn: true, permission: 'manage' },
  { id: JORIS, name: member('usr_joris').name, color: '#ec4899', ownerId: 'usr_joris', isDefault: true, isActive: true, isOwn: false, permission: 'view' },
].map((c) => ({ ...c, createdAt: daysAgo(400), updatedAt: daysAgo(20) }))

/** Monday of this week, so the week view is full whatever day the images are taken. */
function weekStart() {
  const d = new Date()
  d.setHours(0, 0, 0, 0)
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7))
  return d
}

function at(day, time) {
  const [h, m] = time.split(':').map(Number)
  const d = weekStart()
  d.setDate(d.getDate() + day)
  d.setHours(h, m, 0, 0)
  return d.toISOString()
}

const guest = (m) => ({ email: m.email, name: m.name, status: 'accepted' })
const teammate = (id, status = 'accepted') => ({ ...guest(member(id)), status })
const contactOf = (id, status = 'accepted') => {
  const c = customer(id).contact
  return { email: c.email, name: `${c.first} ${c.last}`, status }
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
    organizerId: ME.id,
    createdAt: daysAgo(30),
    updatedAt: daysAgo(2),
    ...extra,
  }
}

function allDay(id, calendarId, title, day, extra = {}) {
  return event(id, calendarId, title, day, '00:00', '23:59', { allDay: true, type: 'event', ...extra })
}

const OPENED = 'Amstel visit'

/**
 * The weeks around this one, for the month view. They repeat a few patterns,
 * so the month is full whichever week of it the images are taken in.
 * `[day of the week, calendar, title, start, end, extra]`; no start = all day.
 */
const OTHER_WEEKS = [
  [
    [0, MINE, 'Q1 targets', '14:00', '15:00'],
    [1, JORIS, 'Alpenrad', '11:00', '11:30', { type: 'call' }],
    [2, MINE, 'Ride app', '13:00', '14:30'],
    [3, TEAM_CAL, 'Shop live', '16:00', '16:30'],
    [4, TEAM_CAL, 'Dinner', '18:00', '21:00', { location: 'Café Ledig Erf, Utrecht' }],
  ],
  [
    [0, ROADSHOW, 'Tour start', '13:00', '14:00'],
    [1, MINE, 'Bloom', '10:00', '11:00', { type: 'call' }],
    [2, MINE, 'Frame test', '14:00', '16:00', { location: 'Workshop, Kanaalweg 48' }],
    [3, ROADSHOW, 'Pedal Point', '13:00', '15:00', { location: 'Pedal Point, Antwerp' }],
    [4, MINE, 'Q4 review', '14:00', '15:30'],
    [5, TESTRIDES, 'Test rides', '10:00', '13:00', { location: 'Kanaalweg 48, Utrecht' }],
  ],
  [
    [0, TEAM_CAL, 'Stocktake', '13:00', '17:00', { location: 'Warehouse, Nieuwegein' }],
    [1, JORIS, 'Turia call', '10:00', '10:45', { type: 'call' }],
    [2, TEAM_CAL, 'Team day', '12:00', '16:00'],
    [4, ROADSHOW, 'Dealer day'],
    [5, TESTRIDES, 'Test rides', '10:00', '13:00', { location: 'Kanaalweg 48, Utrecht' }],
  ],
  [
    [0, MINE, 'Price list', '10:00', '11:00'],
    [2, TEAM_CAL, 'Offsite'],
    [3, MINE, 'Board call', '15:00', '16:00', { type: 'call' }],
    [4, TEAM_CAL, 'Drinks', '16:30', '18:00', { location: 'Canteen' }],
  ],
]

const otherWeeks = [-5, -4, -3, -2, -1, 1, 2, 3, 4, 5].flatMap((week) => {
  const pattern = OTHER_WEEKS[week < 0 ? (week + 6) % 4 : (week + 1) % 4]
  const rows = pattern.map(([day, calendarId, title, start, end, extra], i) => {
    const id = `w${week + 5}_${i}`
    return start ? event(id, calendarId, title, week * 7 + day, start, end, extra) : allDay(id, calendarId, title, week * 7 + day, extra)
  })
  const offDays = pattern.filter(([, calendarId, , start]) => !start && calendarId === TEAM_CAL).map(([day]) => day)
  const standups = [0, 1, 2, 3, 4]
    .filter((day) => !offDays.includes(day))
    .map((day) => event(`standup_w${week + 5}_${day}`, TEAM_CAL, 'Stand-up', week * 7 + day, '09:00', '09:30'))
  return [...standups, ...rows]
})

const events = [
  ...[0, 1, 2, 3, 4].map((day) => event(`standup_${day}`, TEAM_CAL, 'Stand-up', day, '09:00', '09:30')),
  // This week, the one the week view shows. Short titles: a week column is narrow.
  event('c3_review', MINE, 'C3 prototype', 0, '10:00', '11:30', {
    description: 'Frame and box prototypes for the Cargo C3, and the 750 Wh battery placement.',
    location: 'Workshop, Kanaalweg 48',
    attendees: [teammate('usr_chloe'), teammate('usr_lukas'), teammate('usr_pieter')],
  }),
  event('amstel', MINE, OPENED, 0, '13:30', '15:30', {
    type: 'appointment',
    priority: 'high',
    location: 'Ceintuurbaan 212, Amsterdam',
    description: 'Go through the spring stock order with Bram and pick a Saturday for their test-ride day.',
    attendees: [contactOf('cus_amstel'), teammate('usr_joris'), teammate('usr_ines', 'tentative')],
  }),
  event('one_joris', MINE, '1:1 Joris', 0, '16:00', '16:30', { attendees: [teammate('usr_joris')] }),
  event('webshop', MINE, 'Webshop sync', 1, '11:00', '12:00', { attendees: [teammate('usr_ravi'), teammate('usr_tomasz')] }),
  event('radtour_call', MINE, 'Rad & Tour call', 1, '13:30', '14:30', { type: 'call', attendees: [contactOf('cus_radtour')] }),
  event('interview', MINE, 'Interview', 1, '15:30', '16:30', { location: 'Meeting room Spaak', attendees: [teammate('usr_noor')] }),
  allDay('koln', ROADSHOW, 'Roadshow: Köln', 2, { location: 'Rad & Tour GmbH, Köln' }),
  event('koln_rides', ROADSHOW, 'Test rides', 2, '10:00', '13:00', { location: 'Rad & Tour GmbH, Köln' }),
  event('greenline', MINE, 'Fleet demo', 2, '14:00', '15:00', { type: 'call', attendees: [contactOf('cus_greenline')] }),
  event('board', MINE, 'Board prep', 2, '16:00', '17:00'),
  event('ciclo', MINE, 'Ciclofficina', 3, '10:30', '11:30', { type: 'call', attendees: [contactOf('cus_ciclo')] }),
  event('lunch', TEAM_CAL, 'Team lunch', 3, '12:00', '13:00', { location: 'Canteen' }),
  event('portal', MINE, 'Portal demo', 3, '14:00', '15:30', {
    location: 'Meeting room Spaak',
    attendees: [teammate('usr_tomasz'), teammate('usr_joris')],
  }),
  event('ride_lotte', TESTRIDES, 'Test ride', 3, '16:00', '17:00', {
    type: 'appointment',
    location: 'Kanaalweg 48, Utrecht',
    attendees: [{ email: 'lotte.vos@ziggo.example', name: 'Lotte Vos', status: 'accepted' }],
  }),
  event('numbers', MINE, 'Month end', 4, '10:00', '11:00', { location: 'Meeting room Spaak', attendees: [teammate('usr_femke')] }),
  event('press', MINE, 'Press: C3', 4, '11:30', '12:30', { type: 'call' }),
  event('nordics', MINE, 'Nordics call', 4, '13:30', '14:30', { type: 'call', attendees: [teammate('usr_erik'), contactOf('cus_nordicride')] }),
  event('drinks', TEAM_CAL, 'Friday drinks', 4, '16:30', '18:00', { location: 'Canteen' }),
  event('showroom', TESTRIDES, 'Test rides', 5, '10:00', '13:00', { location: 'Kanaalweg 48, Utrecht' }),
  ...otherWeeks,
]

// ── Booking pages ───────────────────────────────────────────────────────────

const workday = [{ start: '09:00', end: '17:00' }]
const BOOKING = 'bp_testride'

const bookingPages = [
  {
    id: BOOKING,
    name: 'Book a test ride',
    slug: 'test-ride',
    description: 'Try any Velvoort e-bike at our Utrecht showroom. Bring ID; we have helmets in every size.',
    ownerId: ME.id,
    duration: 45,
    bufferBefore: 0,
    bufferAfter: 15,
    color: '#8b5cf6',
    isActive: true,
    locationType: 'in-person',
    locationValue: 'Velvoort showroom, Kanaalweg 48, Utrecht',
    availability: {
      monday: [],
      tuesday: [{ start: '10:00', end: '17:00' }],
      wednesday: [{ start: '10:00', end: '17:00' }],
      thursday: [{ start: '13:00', end: '18:00' }],
      friday: [{ start: '10:00', end: '17:00' }],
      saturday: [{ start: '10:00', end: '14:00' }],
      sunday: [],
    },
    questions: [
      { id: 'q_bike', label: 'Which bike would you like to try?', type: 'select', required: true, options: ['Stad S8', 'Trek T10', 'Cargo C2', 'Fold F1', 'Speed S45'] },
      { id: 'phone', label: 'Phone number', type: 'text', required: false },
      { id: 'q_height', label: 'Your height (for the frame size)', type: 'text', required: false },
    ],
    minNotice: 240,
    maxAdvance: 45,
    confirmationMessage: 'See you at the showroom! Park your own bike in the courtyard.',
    timezone: 'Europe/Amsterdam',
  },
  { id: 'bp_dealer', name: 'Dealer intro call', slug: 'dealer-intro', ownerId: ME.id, duration: 30, color: '#3b82f6', isActive: true, locationType: 'video', availability: { monday: workday, tuesday: workday, wednesday: workday, thursday: workday, friday: workday, saturday: [], sunday: [] } },
  { id: 'bp_fleet', name: 'Fleet demo for businesses', slug: 'fleet-demo', ownerId: ME.id, duration: 60, color: '#10b981', isActive: true, locationType: 'video', availability: { monday: workday, tuesday: workday, wednesday: workday, thursday: workday, friday: workday, saturday: [], sunday: [] } },
  { id: 'bp_service', name: 'Service check-in', slug: 'service', ownerId: ME.id, duration: 20, color: '#f59e0b', isActive: true, locationType: 'phone', availability: { monday: workday, tuesday: workday, wednesday: workday, thursday: workday, friday: workday, saturday: [], sunday: [] } },
  { id: 'bp_press', name: 'Press and media', slug: 'press', ownerId: ME.id, duration: 30, color: '#64748b', isActive: false, locationType: 'video', availability: { monday: workday, tuesday: workday, wednesday: workday, thursday: workday, friday: workday, saturday: [], sunday: [] } },
].map((p) => ({ createdAt: daysAgo(120), updatedAt: daysAgo(6), ...p }))

const openDay = { isOpen: true, openTime: '09:00', closeTime: '17:30' }

const handlers = [
  ['GET /api/calendars', () => ({ data: calendars })],
  ['GET /api/calendar-events/range', () => ({ data: events })],
  ['GET /api/calendar-events/upcoming', () => ({ data: [] })],
  ['GET /api/booking-pages', () => list(bookingPages)],
  [/^GET \/api\/booking-pages\/[^/]+$/, ({ url }) => ({ data: bookingPages.find((p) => p.id === url.pathname.split('/').pop()) ?? bookingPages[0] })],
  [
    'GET /api/working-hours',
    () => ({
      data: {
        workingHours: {
          monday: openDay, tuesday: openDay, wednesday: openDay, thursday: openDay, friday: openDay,
          saturday: { isOpen: false }, sunday: { isOpen: false },
        },
      },
    }),
  ],
  ['GET /api/integrations/connections', () => list([])],
  // Sanne reads times on a 24-hour clock, as most of Europe does.
  ['GET /api/user-preferences', () => ({ data: { timeFormat: '24h', timezone: 'Europe/Amsterdam' } })],
]

/** Fixtures, with the calendar opening on `view` the way it remembers the last one. */
const inView = (view) => async (page, env) => {
  // The page's clock stands at 13:20 today, so the red "now" line falls
  // between lunch and the afternoon's meetings instead of striking through
  // an event, whatever time this runs.
  const today = new Date()
  today.setHours(13, 20, 0, 0)
  await page.clock.setFixedTime(today)
  await page.addInitScript((v) => localStorage.setItem('weldcalendar:view', v), view)
  // Location autocomplete calls Mapbox; keep it offline.
  await page.route('https://api.mapbox.com/**', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ suggestions: [] }) }),
  )
  await velvoort(handlers)(page, env)
}

/** Scroll a time grid so the working day starts at the top. */
const scrollToMorning = (hour) => async (page) => {
  await page.evaluate((h) => {
    const grids = [...document.querySelectorAll('div')].filter((el) => {
      const overflow = getComputedStyle(el).overflowY
      return (overflow === 'auto' || overflow === 'scroll') && el.scrollHeight > el.clientHeight + 200 && /(9 AM|09:00)/.test(el.textContent ?? '')
    })
    for (const grid of grids) grid.scrollTop = h * (grid.scrollHeight / 24)
  }, hour)
  await page.waitForTimeout(400)
}

const restMouse = async (page) => page.mouse.move(1270, 790)

/** Fold the app's own sidebar away, for screens that need the width. */
const collapseSidebar = async (page) => {
  await page.locator('[data-sidebar="trigger"]').first().click()
  await page.waitForTimeout(500)
}

export default [
  appShot('weldcalendar', 1, 'A week of dealer visits, test rides, a roadshow stop and team meetings', '/weldcalendar', 'text=C3 prototype', {
    mockRoutes: inView('week'),
    steps: async (page) => {
      await scrollToMorning(7.5)(page)
      await restMouse(page)
    },
  }),
  appShot('weldcalendar', 2, "The month at a glance, with a dealer visit open showing its place, time and guests", '/weldcalendar', `text=${OPENED}`, {
    mockRoutes: inView('month'),
    steps: async (page) => {
      await collapseSidebar(page)
      await page.getByText(OPENED).first().click()
      await page.getByText('Ceintuurbaan 212').first().waitFor({ state: 'visible' })
      await restMouse(page)
    },
  }),
  appShot('weldcalendar', 3, 'The hours people can book a test ride, set per weekday next to the week they fill', `/weldcalendar/scheduling/${BOOKING}/edit`, 'text=Book a test ride', {
    mockRoutes: inView('week'),
    steps: async (page) => {
      await scrollToMorning(8.7)(page)
      await restMouse(page)
    },
  }),
  appShot('weldcalendar', 4, 'A new meeting being planned, with three colleagues invited and a video call added', '/weldcalendar', 'text=C3 prototype', {
    mockRoutes: inView('week'),
    steps: async (page) => {
      await scrollToMorning(7.5)(page)
      // Thursday, 17:00: the free hour after the test ride.
      const thursday = await page.getByText('Test ride', { exact: true }).first().boundingBox()
      await page.mouse.click(thursday.x + thursday.width / 2, thursday.y + 42)
      const title = page.getByPlaceholder('Add a title')
      await title.waitFor({ state: 'visible' })
      await title.fill('Cargo C3 launch plan')
      await page.getByText('Add participants').click()
      for (const [search, name] of [['Chlo', 'Chloé Dubois'], ['Inés', 'Inés Morales'], ['Pieter', 'Pieter Hoekstra']]) {
        await page.getByPlaceholder(/Search team members/i).fill(search)
        await page.getByText(name, { exact: true }).last().click()
        await page.waitForTimeout(250)
      }
      await page.getByText('Add WeldMeet video conferencing').click()
      await page.waitForTimeout(300)
      await restMouse(page)
    },
  }),
]

export { TEAM }
