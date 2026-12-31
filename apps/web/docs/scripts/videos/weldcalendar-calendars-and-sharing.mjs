/**
 * Support video: "How to share a calendar" (WeldCalendar).
 * Embedded in src/content/weldcalendar/calendars-and-sharing.md.
 */
import { mockApi } from '../mock-api.mjs'
import { list } from '../screenshots/shot.mjs'

const NEW_CALENDAR = 'Photo shoots'
const TEAMMATE = { userId: 'user_priya', name: 'Priya Shah', email: 'priya@example.com' }

const calendar = (id, name, color, isDefault = false) => ({
  id, name, color, ownerId: 'user_alex', isDefault, isActive: true, isOwn: true, permission: 'manage',
})

const seedCalendars = () => [
  calendar('cal_alex', 'Alex Morgan', '#3b82f6', true),
  calendar('cal_team', 'Team calendar', '#10b981'),
]

const members = [
  { userId: 'user_alex', name: 'Alex Morgan', email: 'alex@example.com' },
  TEAMMATE,
  { userId: 'user_daniel', name: 'Daniel Okafor', email: 'daniel@example.com' },
  { userId: 'user_mia', name: 'Mia Chen', email: 'mia@example.com' },
  { userId: 'user_tom', name: 'Tom Jansen', email: 'tom@example.com' },
].map((m) => ({ id: m.userId.replace('user', 'mem'), role: 'member', status: 'ACTIVE', picture: null, ...m }))

/**
 * `day` days after the Monday the month grid starts on, at "HH:MM", so the
 * month looks filled whatever day the video is recorded on.
 */
function at(day, time) {
  const [h, m] = time.split(':').map(Number)
  const d = new Date()
  d.setDate(1)
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7) + day)
  d.setHours(h, m, 0, 0)
  return d.toISOString()
}

const events = [
  ...[0, 7, 14, 21, 28].map((day) => ['cal_team', 'Team standup', day, '09:30', '10:00']),
  ['cal_alex', 'Design review', 1, '14:00', '15:00'],
  ['cal_alex', 'Client call: Northfield', 2, '11:00', '12:00'],
  ['cal_team', 'Team lunch', 4, '12:00', '13:00'],
  ['cal_alex', 'Sprint planning', 8, '13:00', '14:30'],
  ['cal_alex', 'Demo prep', 10, '15:00', '16:00'],
  ['cal_team', 'Quarterly review', 11, '10:00', '12:00'],
  ['cal_alex', '1:1 with Priya', 16, '11:00', '11:30'],
  ['cal_alex', 'Product workshop', 17, '14:00', '16:00'],
  ['cal_alex', 'Vendor call', 23, '10:30', '11:00'],
  ['cal_team', 'Budget meeting', 25, '13:00', '14:00'],
].map(([calendarId, title, day, start, end], n) => ({
  id: `evt_${n}`,
  calendarId,
  type: 'meeting',
  title,
  startTime: at(day, start),
  endTime: at(day, end),
  allDay: false,
  status: 'confirmed',
  priority: 'normal',
  createdAt: '2026-01-15T12:00:00.000Z',
  updatedAt: '2026-01-15T12:00:00.000Z',
}))

function mockRoutes(page, env) {
  const calendars = seedCalendars()
  const shares = []

  return mockApi(page, new URL(env.platformBase).origin, [
    ['GET /api/calendars', () => ({ data: calendars })],
    [
      'POST /api/calendars',
      ({ json }) => {
        calendars.push(calendar('cal_new', json.name, json.color))
        return { data: { id: 'cal_new' } }
      },
    ],
    [/^GET \/api\/calendars\/[^/]+\/shares$/, () => ({ data: shares })],
    [
      'POST /api/calendars/cal_new/share',
      ({ json }) => {
        shares.push({ id: 'csh_1', calendarId: 'cal_new', createdAt: new Date().toISOString(), ...json })
        return { data: { id: 'csh_1' } }
      },
    ],
    [
      'GET /api/team-members',
      ({ url }) => {
        const search = (url.searchParams.get('search') ?? '').toLowerCase()
        return list(members.filter((m) => `${m.name} ${m.email}`.toLowerCase().includes(search)))
      },
    ],
    ['GET /api/booking-pages', () => list([])],
    ['GET /api/calendar-events/range', () => ({ data: events })],
    ['GET /api/calendar-events/upcoming', () => ({ data: [] })],
    ['GET /api/integrations/connections', () => list([])],
  ])
}

async function run(d, page) {
  await d.caption('Point at **My Calendars** and click the **+**')
  await d.click(page.getByRole('button', { name: 'Add My Calendars' }))

  const create = page.getByRole('dialog', { name: 'Create Calendar' })
  await d.caption('Enter a **Name** and pick a **Color**')
  await d.type(create.getByLabel('Name'), NEW_CALENDAR)
  await d.click(create.getByRole('button', { name: 'Violet' }))

  await d.caption('Click **Create**')
  await d.click(create.getByRole('button', { name: 'Create', exact: true }))
  await create.waitFor({ state: 'hidden' })

  await d.caption('To share it, open the menu next to the calendar')
  await d.moveTo(page.getByText(NEW_CALENDAR, { exact: true }).first())
  await d.click(page.getByRole('button', { name: `Options for ${NEW_CALENDAR}` }))

  await d.caption('Click **Share Calendar**')
  await d.click(page.getByRole('menuitem', { name: 'Share Calendar' }))

  const share = page.getByRole('dialog', { name: 'Share Calendar' })
  await d.caption('Choose what your teammate can do')
  await d.click(share.getByRole('combobox', { name: 'Permission' }))
  await d.click(page.getByRole('option', { name: 'Can edit' }))

  await d.caption('Type a name and click the teammate')
  await d.type(share.getByPlaceholder('Search members by name or email'), 'Pri')
  await d.click(share.getByRole('option', { name: TEAMMATE.name }))

  await d.caption(`${TEAMMATE.name.split(' ')[0]} can now see and edit this calendar`)
  await d.moveTo(share.getByRole('listitem').filter({ hasText: TEAMMATE.name }))
}

export default {
  name: 'weldcalendar-calendars-and-sharing',
  app: 'weldcalendar',
  url: (env) => `${env.platformBase}/preview/weldcalendar`,
  readySelector: 'text=Team standup',
  intro: { title: 'How to share a calendar', subtitle: 'Create a calendar and share it with a teammate' },
  outro: { title: "That's it", subtitle: 'More guides at help.weldsuite.eu' },
  mockRoutes,
  run,
}
