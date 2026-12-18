// WeldMeet's App Store images: Velvoort's meetings, the weekly dealer call
// live, design reviews and dealer calls coming up, and the meetings that ran.
// Data from `./company.mjs`. weldsuite.eu keeps no meeting recordings or
// transcripts, so no meeting here has one.
import { customer, member } from './company.mjs'
import { appShot, daysAgo, list, velvoort } from './shot.mjs'

/** Days nobody holds a meeting: weekends, and Christmas to New Year's Day. */
const isDayOff = (date) => {
  const day = date.getDay()
  const md = `${date.getMonth() + 1}-${date.getDate()}`
  return day === 0 || day === 6 || ['12-24', '12-25', '12-26', '12-31', '1-1'].includes(md)
}

/** A local time `d` working days ahead (negative: back), so meetings fall in office hours. */
const at = (d, h, m) => {
  const date = new Date()
  const step = d < 0 ? -1 : 1
  for (let left = Math.abs(d); left > 0; ) {
    date.setDate(date.getDate() + step)
    if (!isDayOff(date)) left--
  }
  date.setHours(h, m, 0, 0)
  return date.toISOString()
}
const plusMinutes = (iso, m) => new Date(new Date(iso).getTime() + m * 60_000).toISOString()

/** A workspace member as a meeting person. */
const mate = (id) => {
  const m = member(id)
  return { userId: m.id, name: m.name, email: m.email }
}
/** A dealer's contact, invited from outside the workspace. */
const dealer = (id) => {
  const { first, last, email } = customer(id).contact
  return { userId: '', name: `${first} ${last}`, email }
}

const p = {
  sanne: mate('usr_sanne'),
  joris: mate('usr_joris'),
  amira: mate('usr_amira'),
  lukas: mate('usr_lukas'),
  ines: mate('usr_ines'),
  pieter: mate('usr_pieter'),
  femke: mate('usr_femke'),
  tomasz: mate('usr_tomasz'),
  chloe: mate('usr_chloe'),
  ravi: mate('usr_ravi'),
  noor: mate('usr_noor'),
  erik: mate('usr_erik'),
  giulia: mate('usr_giulia'),
  mehmet: mate('usr_mehmet'),
  bram: dealer('cus_amstel'),
  katrin: dealer('cus_radtour'),
  wout: dealer('cus_pedalpoint'),
  anna: dealer('cus_nordicride'),
  yara: dealer('cus_stadsbezorging'),
  /** Velvoort's battery cell supplier. */
  hanna: { userId: '', name: 'Hanna Vogel', email: 'h.vogel@cellwerk-energy.de' },
}

const attendee = (person, role = 'attendee', status = 'accepted') => ({ ...person, avatar: undefined, role, status })

const CODES = ['qkv', 'rtm', 'bnw', 'xpl', 'dhc', 'ysg', 'fwa', 'mzu', 'jte', 'cro']

const meeting = (n, title, organizer, guests, start, minutes, extra = {}) => ({
  id: `mtg_${n}`,
  title,
  organizerId: organizer.userId,
  organizer: { userId: organizer.userId, name: organizer.name, avatar: null },
  attendees: [
    attendee(organizer, 'organizer'),
    ...guests.map((g, i) => attendee(g, 'attendee', i % 5 === 4 ? 'tentative' : 'accepted')),
  ],
  meetingType: 'video',
  status: 'scheduled',
  accessType: guests.some((g) => !g.userId) ? 'anyone_with_link' : 'workspace',
  waitingRoom: true,
  allowRecording: false,
  joinCode: `vvc-${String(n).padStart(3, '0')}-${CODES[n % CODES.length]}`,
  scheduledStart: start,
  scheduledEnd: start ? plusMinutes(start, minutes) : undefined,
  isRecurring: false,
  lastSession: null,
  createdAt: daysAgo(12 + n),
  updatedAt: daysAgo(2),
  ...extra,
})

/** The quarter hour the live meeting started in. */
const liveStart = new Date(Math.floor(Date.now() / (15 * 60_000)) * 15 * 60_000).toISOString()

const upcoming = [
  meeting(1, 'Weekly dealer call', p.joris, [p.erik, p.sanne, p.bram, p.katrin, p.wout], liveStart, 45, {
    status: 'in_progress',
    activeSessionId: 'msess_live',
    isRecurring: true,
  }),
  meeting(2, 'Cargo C3 design review', p.chloe, [p.lukas, p.sanne, p.pieter, p.ines], at(1, 10, 0), 60),
  meeting(3, 'Roadshow planning: Cologne and Antwerp', p.joris, [p.ines, p.pieter, p.erik], at(1, 14, 30), 45),
  meeting(4, 'Ride app 3.0 sprint planning', p.lukas, [p.tomasz, p.ravi, p.chloe], at(2, 9, 30), 60, { isRecurring: true }),
  meeting(5, '1:1 Sanne and Amira', p.sanne, [p.amira], at(2, 11, 0), 30, { accessType: 'invited_only' }),
  meeting(6, 'Dealer portal v2 demo for Pedal Point', p.tomasz, [p.joris, p.wout], at(3, 15, 0), 45),
  meeting(7, 'Checkout revamp: iDEAL and Bancontact', p.ravi, [p.femke, p.tomasz, p.ines], at(4, 13, 0), 60),
  meeting(8, 'Fleet renewal call with Stadsbezorging', p.joris, [p.yara, p.mehmet], at(5, 11, 0), 30),
  meeting(9, 'Year-end numbers review', p.femke, [p.sanne, p.pieter, p.joris], at(6, 10, 0), 60),
  meeting(10, 'Spring dealer days kickoff', p.ines, [p.joris, p.chloe, p.erik, p.sanne, p.pieter, p.amira], at(7, 15, 30), 90),
]

/** A meeting that ran: who joined and for how long, without a recording. */
const ran = (n, title, organizer, joined, start, minutes, extra = {}) => {
  const seconds = minutes * 60 + ((n * 23) % 60)
  const end = new Date(new Date(start).getTime() + seconds * 1000).toISOString()
  return meeting(n, title, organizer, joined, start, minutes, {
    status: 'completed',
    lastSession: {
      id: `msess_${n}`,
      status: 'ended',
      startedAt: start,
      endedAt: end,
      duration: seconds,
      recordingStatus: null,
      participants: [organizer, ...joined].map((person, i) => ({
        userId: person.userId || `guest_${n}_${i}`,
        userName: person.name,
        userAvatar: null,
        joinedAt: plusMinutes(start, i % 3),
        leftAt: end,
      })),
    },
    ...extra,
  })
}

const history = [
  ran(21, 'Display error E21 fix', p.amira, [p.lukas, p.mehmet, p.giulia], at(-1, 15, 0), 38),
  ran(22, 'Cargo C3 frame test results', p.lukas, [p.chloe, p.pieter], at(-1, 11, 30), 47),
  ran(23, 'Nordic Ride spring order', p.erik, [p.anna, p.joris], at(-1, 9, 30), 26),
  ran(25, 'Interview: service technician', p.noor, [p.mehmet], at(-2, 14, 0), 41),
  ran(26, 'Q1 marketing plan', p.ines, [p.sanne, p.joris, p.chloe], at(-3, 10, 0), 63),
  meeting(27, 'Photo shoot: Cargo C3', p.ines, [p.chloe, p.pieter], at(-4, 13, 0), 30, { status: 'cancelled' }),
  ran(24, 'Weekly dealer call', p.joris, [p.erik, p.sanne, p.bram, p.katrin, p.wout], at(-5, 10, 0), 44, { isRecurring: true }),
  ran(28, 'Battery cells for 2027', p.pieter, [p.hanna, p.lukas, p.femke], at(-6, 14, 0), 52),
  ran(29, 'Checkout: payment flow', p.ravi, [p.tomasz, p.femke], at(-7, 11, 0), 35),
  ran(30, 'Rad & Tour dealer terms', p.joris, [p.katrin, p.femke, p.sanne], at(-8, 15, 30), 58),
  ran(31, 'Ride app 3.0 sprint review', p.lukas, [p.tomasz, p.ravi, p.chloe, p.sanne], at(-9, 16, 0), 46),
].sort((a, b) => new Date(b.scheduledStart) - new Date(a.scheduledStart))

const handlers = [
  [/^GET \/api\/meetings\/upcoming$/, () => ({ data: upcoming.slice(0, 3) })],
  [/^GET \/api\/meetings\/recordings$/, () => ({ data: [] })],
  [/^GET \/api\/meetings$/, ({ url }) => list(url.searchParams.get('view') === 'history' ? history : upcoming)],
]

/** Parks the mouse on the empty part of the module sidebar, where it hovers nothing. */
const restMouse = async (page) => page.mouse.move(160, 760)

export default [
  appShot(
    'weldmeet',
    1,
    'Start or join a meeting, with the weekly dealer call live and the next meetings below',
    '/weldmeet',
    'text=Cargo C3 design review',
    { mockRoutes: velvoort(handlers), steps: restMouse },
  ),
  appShot(
    'weldmeet',
    2,
    'Upcoming meetings with dealers and the team, with organizer and participants',
    '/weldmeet/upcoming',
    'text=Spring dealer days kickoff',
    { mockRoutes: velvoort(handlers), steps: restMouse },
  ),
  appShot(
    'weldmeet',
    3,
    'Past meetings grouped by week, with who took part and how long each lasted',
    '/weldmeet/history',
    'text=Cargo C3 frame test results',
    { mockRoutes: velvoort(handlers), steps: restMouse },
  ),
]
