// The Analytics overviews of WeldCall, WeldMeet, WeldCalendar, WeldMerge, WeldKnow, WeldChat and
// WeldData (`<app>/analytics.md`), each in the shape of its `GET <prefix>/overview`. The other calls
// of the screen (the sidebar's) are answered by the app's own screenshot list or video.
import leadsVideo from '../videos/welddata-find-leads.mjs'
import { change, count, dayPoints, duration, metric, overview, ratio, row, sum } from './analytics-fixture.mjs'
import { extend, moduleShot } from './shot.mjs'
import { fuller as calendarRoutes } from './weldcalendar.mjs'
import { mockRoutes as callRoutes } from './weldcall.mjs'
import { fuller as chatRoutes } from './weldchat.mjs'
import { mockRoutes as knowRoutes } from './weldknow.mjs'
import { mockRoutes as meetRoutes } from './weldmeet.mjs'
import { mockRoutes as mergeRoutes } from './weldmerge.mjs'

/** Thirty days around `level`, quiet in the weekends: the same numbers on every run. */
const days = (level, seed) =>
  Array.from({ length: 30 }, (_, day) => {
    const weekend = (day + seed) % 7 > 4
    const wave = ((day * 7 + seed * 5) % 11) / 10
    return Math.round(level * (weekend ? 0.2 : 0.6 + wave * 0.8))
  })

/** A tile of a count that a chart shows per day, and that chart. */
function perDay(id, level, seed, percent, good = null) {
  const now = days(level, seed)
  const value = sum(now)
  const before = Math.round(value / (1 + percent / 100))
  return {
    kpi: tile(id, count(value), count(before), percent, good),
    series: { metric: id, bucket: 'day', points: dayPoints(now), previous: dayPoints(days(level / (1 + percent / 100), seed + 3), 59) },
  }
}

const tile = (id, value, previous, percent, good = null) => ({
  metric: id, value, previous, change: change(percent < 0 ? 'down' : 'up', Math.abs(percent), good),
})

/** A tile of a number counted now. */
const nowTile = (id, value) => ({ metric: id, value: count(value), previous: null, change: null })

/** A breakdown of counts: `[key, label, value]` rows, or `[label, value]` when the label is the key. */
const bars = (id, dimension, rows, value = count) => ({
  metric: id,
  dimension,
  rows: rows.map((entry) => {
    const [key, label, ...rest] = entry.length > 2 ? entry : [entry[0], entry[0], entry[1]]
    return row(key, label, value(...rest))
  }),
  other: null,
})

/** The label key of `call.talk_minutes`: `call.talkMinutes`. */
const labelKey = (id) => id.replace(/_(\w)/g, (_, letter) => letter.toUpperCase())

const catalogue = (app, kinds) => Object.entries(kinds).map(([id, kind]) => metric(app, id, labelKey(id), kind))

const PEOPLE = [['usr_alex', 'Alex Morgan'], ['usr_sam', 'Sam Okafor'], ['usr_lena', 'Lena Vogel'], ['usr_noor', 'Noor de Wit']]
const people = (...values) => values.map((value, i) => [...PEOPLE[i], value])

const calls = perDay('call.calls', 24, 1, 12)
const talk = perDay('call.talk_minutes', 96, 2, 8)
const missed = perDay('call.missed', 3, 4, -15, true)
const weldcall = overview('weldcall', {
  metrics: catalogue('weldcall', {
    'call.calls': 'count', 'call.talk_minutes': 'count', 'call.answer_rate': 'ratio', 'call.missed': 'count', 'call.call_length': 'duration', 'call.wait_time': 'duration',
  }),
  kpis: [
    calls.kpi,
    talk.kpi,
    tile('call.answer_rate', ratio(412, 478), ratio(350, 427), 5.2, true),
    missed.kpi,
    tile('call.call_length', duration(3.4, 4.6, 412), duration(3.6, 4.9, 350), -5.6),
    tile('call.wait_time', duration(0.4, 0.7, 205), duration(0.6, 0.9, 190), -33.3, true),
  ],
  series: [calls.series, talk.series, missed.series],
  breakdowns: [
    bars('call.calls', 'direction', [['inbound', 'inbound', 281], ['outbound', 'outbound', 197]]),
    bars('call.calls', 'member', people(168, 131, 104, 75)),
    bars('call.talk_minutes', 'member', people(702, 554, 431, 236)),
    bars('call.missed', 'department', [['Support', 31], ['Sales', 18], ['Finance', 7]]),
  ],
})

const meetings = perDay('meet.meetings', 7, 2, 9)
const minutes = perDay('meet.minutes', 260, 3, -6)
const participants = perDay('meet.participants', 26, 1, 14)
const weldmeet = overview('weldmeet', {
  metrics: catalogue('weldmeet', {
    'meet.meetings': 'count', 'meet.minutes': 'count', 'meet.participants': 'count', 'meet.length': 'duration', 'meet.recorded': 'count',
  }),
  kpis: [
    meetings.kpi,
    minutes.kpi,
    participants.kpi,
    tile('meet.length', duration(31, 37, 142), duration(35, 42, 130), -11.4),
    tile('meet.recorded', count(38), count(29), 31),
  ],
  series: [meetings.series, minutes.series, participants.series],
  breakdowns: [
    bars('meet.meetings', 'organizer', people(52, 41, 33, 16)),
    bars('meet.minutes', 'organizer', people(1930, 1480, 1240, 610)),
    bars('meet.meetings', 'meeting_type', [['video', 'video', 124], ['audio', 'audio', 18]]),
    bars('meet.recorded', 'organizer', people(17, 12, 9)),
  ],
})

const bookings = perDay('calendar.bookings', 5, 1, 22, true)
const appointments = perDay('calendar.appointments', 4, 3, 18, true)
const events = perDay('calendar.events', 12, 2, 4)
const weldcalendar = overview('weldcalendar', {
  metrics: catalogue('weldcalendar', {
    'calendar.bookings': 'count', 'calendar.appointments': 'count', 'calendar.booked_minutes': 'count', 'calendar.cancellation_rate': 'ratio', 'calendar.events': 'count', 'calendar.event_minutes': 'count',
  }),
  kpis: [
    bookings.kpi,
    appointments.kpi,
    tile('calendar.booked_minutes', count(2730), count(2310), 18.2),
    tile('calendar.cancellation_rate', ratio(9, 96), ratio(11, 82), -30.1, true),
    events.kpi,
    tile('calendar.event_minutes', count(9840), count(9420), 4.5),
  ],
  series: [bookings.series, appointments.series, events.series],
  breakdowns: [
    bars('calendar.bookings', 'booking_page', [['Intro call', 48], ['Studio tour', 31], ['Portfolio review', 17]]),
    bars('calendar.appointments', 'member', people(46, 28, 13)),
    bars('calendar.events', 'calendar', [['Work', 132], ['Team', 74], ['Personal', 29]]),
    bars('calendar.event_minutes', 'event_type', [['meeting', 'meeting', 5820], ['appointment', 'appointment', 2730], ['call', 'call', 910], ['event', 'event', 380]]),
  ],
})

const opened = perDay('merge.opened', 6, 2, 10)
const merged = perDay('merge.merged', 5, 1, 16, true)
const completed = perDay('merge.issues_completed', 7, 3, 11, true)
const weldmerge = overview('weldmerge', {
  metrics: catalogue('weldmerge', {
    'merge.opened': 'count', 'merge.merged': 'count', 'merge.time_to_merge': 'duration', 'merge.open_pull_requests': 'count', 'merge.issues_completed': 'count', 'merge.issue_time': 'duration', 'merge.open_issues': 'count',
  }),
  kpis: [
    merged.kpi,
    tile('merge.time_to_merge', duration(410, 960, 98), duration(530, 1210, 84), -22.6, true),
    nowTile('merge.open_pull_requests', 14),
    completed.kpi,
    tile('merge.issue_time', duration(2900, 4100, 121), duration(3200, 4600, 109), -9.4, true),
    nowTile('merge.open_issues', 47),
  ],
  series: [opened.series, merged.series, completed.series],
  breakdowns: [
    bars('merge.merged', 'repository', [['acme-studio/website', 44], ['acme-studio/shop', 33], ['acme-studio/design-system', 21]]),
    bars('merge.merged', 'author', [['alexmorgan', 36], ['samokafor', 29], ['lenavogel', 22], ['noordewit', 11]]),
    bars('merge.issues_completed', 'assignee', people(41, 35, 28, 17)),
    bars('merge.open_issues', 'team', [['Platform', 26], ['Design', 13], ['Mobile', 8]]),
  ],
})

const created = perDay('know.pages_created', 3, 1, 20)
const edits = perDay('know.edits', 18, 2, 13)
const weldknow = overview('weldknow', {
  metrics: catalogue('weldknow', { 'know.pages_created': 'count', 'know.edits': 'count', 'know.pages': 'count', 'know.stale_pages': 'count' }),
  kpis: [created.kpi, edits.kpi, nowTile('know.pages', 214), nowTile('know.stale_pages', 37)],
  series: [created.series, edits.series],
  breakdowns: [
    bars('know.pages', 'space', [['Studio handbook', 88], ['Client projects', 71], ['Sales and marketing', 34], ['Private', 21]]),
    bars('know.edits', 'space', [['Client projects', 164], ['Studio handbook', 121], ['Sales and marketing', 58], ['Private', 19]]),
    bars('know.edits', 'member', people(143, 102, 79, 38)),
    bars('know.stale_pages', 'space', [['Studio handbook', 19], ['Sales and marketing', 11], ['Client projects', 7]]),
  ],
})

const messages = perDay('chat.messages', 140, 1, 7)
const replies = perDay('chat.replies', 48, 2, 15)
const chatCalls = perDay('chat.calls', 5, 3, -9)
const weldchat = overview('weldchat', {
  metrics: catalogue('weldchat', { 'chat.messages': 'count', 'chat.replies': 'count', 'chat.files': 'count', 'chat.calls': 'count', 'chat.call_minutes': 'count' }),
  kpis: [
    messages.kpi,
    replies.kpi,
    tile('chat.files', count(186), count(171), 8.8),
    chatCalls.kpi,
    tile('chat.call_minutes', count(934), count(1010), -7.5),
  ],
  series: [messages.series, replies.series, chatCalls.series],
  breakdowns: [
    bars('chat.messages', 'channel', [['dm', 'dm', 1120], ['general', 684], ['design', 512], ['project-website', 397]]),
    bars('chat.messages', 'channel_type', [['public', 'public', 1340], ['dm', 'dm', 1120], ['private', 'private', 486], ['entity', 'entity', 91]]),
    bars('chat.call_minutes', 'channel', [['dm', 'dm', 611], ['design', 204], ['general', 119]]),
    bars('chat.files', 'channel', [['design', 82], ['dm', 'dm', 57], ['project-website', 47]]),
  ],
})

const saved = perDay('data.leads_saved', 22, 1, 25, true)
const converted = perDay('data.converted', 5, 2, 17, true)
const enrichments = perDay('data.enrichments', 14, 3, 9)
const welddata = overview('welddata', {
  metrics: catalogue('welddata', { 'data.leads_saved': 'count', 'data.converted': 'count', 'data.conversion_rate': 'ratio', 'data.enrichments': 'count', 'data.credits': 'count' }),
  kpis: [
    saved.kpi,
    converted.kpi,
    tile('data.conversion_rate', ratio(88, 431), ratio(71, 345), -0.8, false),
    enrichments.kpi,
    tile('data.credits', count(1240), count(1130), 9.7),
  ],
  series: [saved.series, converted.series, enrichments.series],
  breakdowns: [
    bars('data.leads_saved', 'list', [['Q4 outreach', 186], ['Event contacts', 142], ['Partner companies', 103]]),
    bars('data.leads_saved', 'member', people(214, 131, 86)),
    bars('data.conversion_rate', 'list', [['Event contacts', 'Event contacts', 41, 142], ['Q4 outreach', 'Q4 outreach', 33, 186], ['Partner companies', 'Partner companies', 14, 103]], ratio),
    bars('data.leads_saved', 'industry', [['Architecture', 171], ['Hospitality', 142], ['Retail', 118]]),
  ],
})

const shot = (app, prefix, answer, base, readyText) =>
  moduleShot(`${app}-analytics.png`, `/${app}/analytics`, `text=${readyText}`, {
    selector: '[data-video-frame]',
    mockRoutes: extend(base, [[`GET ${prefix}/overview`, () => ({ data: answer })]]),
    steps: async (page) => {
      await page.mouse.move(160, 800)
      // The charts draw themselves in.
      await page.waitForTimeout(1500)
    },
  })

export default [
  shot('weldcall', '/api/call-analytics', weldcall, callRoutes, 'Answer rate'),
  shot('weldmeet', '/api/meet-analytics', weldmeet, meetRoutes, 'Recorded meetings'),
  shot('weldcalendar', '/api/calendar-analytics', weldcalendar, calendarRoutes, 'Cancellation rate'),
  shot('weldmerge', '/api/merge/analytics', weldmerge, mergeRoutes, 'Time to merge'),
  shot('weldknow', '/api/knowledge/analytics', weldknow, knowRoutes, 'Pages to review'),
  shot('weldchat', '/api/chat-analytics', weldchat, chatRoutes, 'Files shared'),
  shot('welddata', '/api/welddata/analytics', welddata, leadsVideo.mockRoutes, 'Conversion rate'),
]
