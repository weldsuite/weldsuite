// WeldMeet: the New meeting home with the next meetings, and the Upcoming list
// (weldmeet/index.md). The meeting itself needs a live LiveKit room, so it is
// not captured; weldsuite.eu has no recordings or transcripts, so no meeting
// here has one.
import { daysAgo, fixtures, list, moduleShot } from './shot.mjs'

/** A local time `d` days ahead (negative: back), so meetings fall in office hours. */
const at = (d, h, m) => {
  const date = new Date()
  date.setDate(date.getDate() + d)
  date.setHours(h, m, 0, 0)
  return date.toISOString()
}
const plusMinutes = (iso, m) => new Date(new Date(iso).getTime() + m * 60_000).toISOString()

export const people = {
  alex: { userId: 'user_alex', name: 'Alex Morgan', email: 'alex@acme.example' },
  priya: { userId: 'user_priya', name: 'Priya Desai', email: 'priya@acme.example' },
  lucas: { userId: 'user_lucas', name: 'Lucas Bernard', email: 'lucas@acme.example' },
  sofia: { userId: 'user_sofia', name: 'Sofia Romano', email: 'sofia@acme.example' },
  jonas: { userId: 'user_jonas', name: 'Jonas Weber', email: 'jonas@acme.example' },
  emma: { userId: 'user_emma', name: 'Emma de Vries', email: 'emma@acme.example' },
  mateo: { userId: 'user_mateo', name: 'Mateo García', email: 'mateo@acme.example' },
  claire: { userId: '', name: 'Claire Dubois', email: 'claire.dubois@example.com' },
  noah: { userId: '', name: 'Noah Jansen', email: 'noah@example.org' },
}

const attendee = (p, role = 'attendee', status = 'accepted') => ({ ...p, avatar: undefined, role, status })

export const meeting = (n, title, organizer, guests, start, minutes, extra = {}) => ({
  id: `mtg_${n}`,
  title,
  organizerId: organizer.userId,
  organizer: { userId: organizer.userId, name: organizer.name, avatar: null },
  attendees: [attendee(organizer, 'organizer'), ...guests.map((g, i) => attendee(g, 'attendee', i % 4 === 3 ? 'tentative' : 'accepted'))],
  meetingType: 'video',
  status: 'scheduled',
  accessType: 'workspace',
  waitingRoom: true,
  allowRecording: false,
  joinCode: `acm-${String(n).padStart(3, '0')}-${['qrt', 'bvx', 'kpl', 'zdm', 'hwe', 'ynf', 'tgs', 'mcr', 'jdo', 'wlu'][n % 10]}`,
  scheduledStart: start,
  scheduledEnd: start ? plusMinutes(start, minutes) : undefined,
  isRecurring: false,
  lastSession: null,
  createdAt: daysAgo(10 + n),
  updatedAt: daysAgo(2),
  ...extra,
})

const liveStart = new Date(Math.floor(Date.now() / (15 * 60_000)) * 15 * 60_000).toISOString()

export const upcoming = [
  meeting(1, 'Daily stand-up', people.priya, [people.alex, people.lucas, people.sofia, people.jonas], liveStart, 15, {
    status: 'in_progress',
    activeSessionId: 'msess_live',
    isRecurring: true,
  }),
  meeting(2, 'Website redesign kickoff', people.alex, [people.emma, people.claire, people.noah], at(1, 10, 0), 60, {
    accessType: 'invited_only',
  }),
  meeting(3, 'Design critique', people.sofia, [people.alex, people.emma, people.mateo], at(1, 14, 30), 45),
  meeting(4, 'Sprint planning', people.lucas, [people.alex, people.priya, people.jonas, people.mateo, people.sofia], at(2, 9, 30), 60, {
    isRecurring: true,
  }),
  meeting(5, '1:1 Alex and Priya', people.alex, [people.priya], at(3, 11, 0), 30),
  meeting(6, 'Quarterly numbers review', people.jonas, [people.alex, people.priya, people.emma], at(6, 13, 0), 60),
  meeting(7, 'Onboarding call with a new client', people.emma, [people.alex, people.noah], at(8, 15, 0), 45, {
    accessType: 'anyone_with_link',
  }),
  meeting(8, 'Hiring sync', people.priya, [people.alex, people.lucas], at(9, 16, 0), 30),
  meeting(9, 'Team retrospective', people.lucas, [people.alex, people.priya, people.sofia, people.jonas, people.emma, people.mateo], at(14, 15, 30), 60),
  meeting(10, 'Brand guidelines workshop', people.mateo, [people.alex, people.sofia, people.emma, people.claire], at(15, 10, 0), 120),
]

/** A meeting that ran: who joined and for how long, without a recording. */
const ran = (n, title, organizer, joined, start, minutes, extra = {}) => {
  const seconds = minutes * 60 + ((n * 17) % 60)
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
      participants: [organizer, ...joined].map((p, i) => ({
        userId: p.userId || `guest_${n}_${i}`,
        userName: p.name,
        userAvatar: null,
        joinedAt: plusMinutes(start, i % 3),
        leftAt: end,
      })),
    },
    ...extra,
  })
}

export const history = [
  ran(23, 'Homepage copy review', people.sofia, [people.alex, people.mateo], at(-1, 15, 0), 52),
  ran(22, 'Client check-in', people.alex, [people.emma, people.claire], at(-1, 11, 30), 38),
  ran(21, 'Daily stand-up', people.priya, [people.alex, people.lucas, people.sofia, people.jonas], at(-1, 9, 0), 14, { isRecurring: true }),
  ran(24, 'Daily stand-up', people.priya, [people.alex, people.lucas, people.jonas], at(-2, 9, 0), 17, { isRecurring: true }),
  ran(25, 'Supplier call', people.jonas, [people.alex, people.noah], at(-3, 14, 0), 27),
  ran(26, 'Budget planning 2027', people.alex, [people.priya, people.jonas, people.emma], at(-4, 10, 0), 64),
  meeting(27, 'Photo shoot briefing', people.mateo, [people.alex, people.sofia], at(-5, 13, 0), 30, { status: 'cancelled' }),
  ran(28, 'Sprint review', people.lucas, [people.alex, people.priya, people.sofia, people.jonas, people.mateo], at(-7, 15, 30), 46),
  ran(29, 'Interview: product designer', people.priya, [people.alex], at(-8, 10, 0), 41),
  ran(30, 'Workshop prep', people.emma, [people.alex, people.mateo, people.sofia], at(-10, 11, 0), 33),
]

export const mockRoutes = fixtures([
  [/^GET \/api\/meetings\/upcoming$/, () => ({ data: upcoming.slice(0, 3) })],
  [/^GET \/api\/meetings\/recordings$/, () => ({ data: [] })],
  [/^GET \/api\/meetings$/, ({ url }) => list(url.searchParams.get('view') === 'history' ? history : upcoming)],
])

export default [
  moduleShot('weldmeet-home.png', '/weldmeet', 'text=Website redesign kickoff', { mockRoutes }),
  moduleShot('weldmeet-upcoming.png', '/weldmeet/upcoming', 'text=Brand guidelines workshop', { mockRoutes }),
  moduleShot('weldmeet-history.png', '/weldmeet/history', 'text=Budget planning 2027', { mockRoutes }),
]

