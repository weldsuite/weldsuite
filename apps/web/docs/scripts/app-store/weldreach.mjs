// WeldReach's App Store images: Velvoort's sales team looking for new dealers
// across Europe. The bike shops written to here are prospects, so none of them
// is a Velvoort customer yet. Data from `./company.mjs`.
import { member } from './company.mjs'
import { appShot, daysAgo, hoursAgo, list, minutesAgo, velvoort } from './shot.mjs'

const JORIS = member('usr_joris')
const ERIK = member('usr_erik')

const access = {
  status: 'approved',
  limits: { maxDomains: 3, maxMailboxes: 10, maxDailySends: 500, allowConsumerRecipients: false, forceAllowDomains: [] },
  usage: { domains: 2, mailboxes: 6, sendsToday: 184 },
  sendingEnabled: true,
}

const settings = {
  id: 'rst_settings',
  senderCompanyName: 'Velvoort Cycles B.V.',
  senderAddress: 'Kanaalweg 14, 3526 KL Utrecht, Netherlands',
  optOutText: 'Not interested? Reply "stop" and we will not write again.',
  defaultTimezone: 'Europe/Amsterdam',
  defaultSendDays: [1, 2, 3, 4, 5],
  defaultWindowStart: '09:00',
  defaultWindowEnd: '17:00',
  defaultMailboxDailyCap: 40,
  stopOnReplyScope: 'company',
  onboardingCompletedAt: daysAgo(60),
}

// ---------------------------------------------------------------------------
// Mailboxes: two sending domains, so velvoort.eu itself stays clean.
// ---------------------------------------------------------------------------

const mailbox = (n, email, m, status, warmupDay, rate, sentToday) => ({
  id: `rmb_${n}`,
  domainId: email.endsWith('velvoortbikes.eu') ? 'rdm_1' : 'rdm_2',
  domainName: email.split('@')[1],
  email,
  firstName: m.first,
  lastName: m.last,
  signature: `${m.first} ${m.last}\n${m.title}, Velvoort Cycles`,
  type: 'google',
  status,
  warmupDay,
  warmupStatus: status === 'warming' ? 'warming' : 'maintaining',
  warmupInboxRate: rate,
  warmupSent7d: status === 'warming' ? 84 : 35,
  warmupSpamRescues7d: status === 'warming' ? 3 : 1,
  warmupBlocker: status === 'warming' ? 'too_early' : null,
  dailyCap: 40,
  rampCurrent: status === 'warming' ? 12 : 40,
  sentToday,
  lastSentAt: minutesAgo(9 + n),
  pausedReason: null,
  lastError: null,
  createdAt: daysAgo(status === 'warming' ? 11 : 75),
})

const mailboxes = [
  mailbox(1, 'joris@velvoortbikes.eu', JORIS, 'active', 75, 0.97, 38),
  mailbox(2, 'joris.vandam@velvoort-dealers.eu', JORIS, 'active', 75, 0.96, 36),
  mailbox(3, 'erik@velvoortbikes.eu', ERIK, 'active', 72, 0.98, 40),
  mailbox(4, 'erik.lindqvist@velvoort-dealers.eu', ERIK, 'active', 72, 0.95, 39),
  mailbox(5, 'sales@velvoortbikes.eu', JORIS, 'warming', 11, 0.91, 0),
  mailbox(6, 'dealers@velvoort-dealers.eu', ERIK, 'warming', 11, 0.89, 0),
]

// ---------------------------------------------------------------------------
// Overview: the last 14 days, sending on weekdays only.
// ---------------------------------------------------------------------------

const isoDay = (offset) => {
  const day = new Date()
  day.setDate(day.getDate() - offset)
  const pad = (v) => String(v).padStart(2, '0')
  return `${day.getFullYear()}-${pad(day.getMonth() + 1)}-${pad(day.getDate())}`
}

const SENT = [172, 168, 181, 176, 190, 158, 171, 186, 179, 192, 164, 183, 177, 169]
const REPLIES = [9, 11, 8, 12, 10, 7, 12, 9, 13, 10, 8, 11, 9, 7]
const daily = SENT.map((sent, i) => {
  const offset = 13 - i
  const date = isoDay(offset)
  const weekday = new Date(`${date}T00:00:00`).getDay()
  const weekend = weekday === 0 || weekday === 6
  const workdaySent = offset === 0 ? 184 : sent
  return { date, sent: weekend ? 0 : workdaySent, replies: weekend ? 1 + (i % 2) : REPLIES[i] }
})
const lastWeek = daily.slice(-7)
const sent7d = lastWeek.reduce((sum, day) => sum + day.sent, 0)
const replies7d = lastWeek.reduce((sum, day) => sum + day.replies, 0)

const overview = {
  sentToday: 184,
  sent7d,
  replies7d,
  interested7d: 17,
  bounceRate7d: 0.011,
  replyRate7d: replies7d / sent7d,
  activeCampaigns: 5,
  mailboxes: { active: 4, warming: 2, paused: 0, error: 0 },
  unreadReplies: 5,
  daily,
}

// ---------------------------------------------------------------------------
// Prospects: bike shops across Europe that don't sell Velvoort yet.
// ---------------------------------------------------------------------------

const prospect = (n, firstName, lastName, email, companyName, title, timezone) => ({
  id: `rpr_${n}`,
  email,
  firstName,
  lastName,
  companyName,
  companyDomain: email.split('@')[1],
  title,
  timezone,
  customFields: {},
  source: 'csv',
  sourceRef: null,
  personId: null,
  validation: 'valid',
  createdAt: daysAgo(20),
})

const prospects = [
  prospect(1, 'Andreas', 'Pichler', 'andreas@fahrradhirsch.at', 'Fahrradladen Hirsch', 'Owner', 'Europe/Vienna'),
  prospect(2, 'Francesca', 'Conti', 'f.conti@bicilago.it', 'Bici Lago', 'Store Manager', 'Europe/Rome'),
  prospect(3, 'Camille', 'Laurent', 'camille@velopartage.fr', 'Vélo Partage', 'Founder', 'Europe/Paris'),
  prospect(4, 'Agnieszka', 'Kowalczyk', 'a.kowalczyk@rowerygdansk.pl', 'Rowery Gdańsk', 'Purchasing', 'Europe/Warsaw'),
  prospect(5, 'Claire', 'Weber', 'claire@bikecorner.lu', 'Bike Corner', 'Owner', 'Europe/Luxembourg'),
  prospect(6, 'Iker', 'Etxeberria', 'iker@ciclosmontana.es', 'Ciclos Montaña', 'Owner', 'Europe/Madrid'),
  prospect(7, 'Søren', 'Madsen', 'soren@cykelhusetaarhus.dk', 'Cykelhuset Aarhus', 'Shop Manager', 'Europe/Copenhagen'),
  prospect(8, 'Mikko', 'Laine', 'mikko.laine@pyorakeskus.fi', 'Pyöräkeskus Tampere', 'Workshop Lead', 'Europe/Helsinki'),
  prospect(9, 'Nina', 'Keller', 'nina@velowerk.ch', 'Velowerk Zürich', 'Co-owner', 'Europe/Zurich'),
  prospect(10, 'Tobias', 'Becker', 't.becker@radhaus-freiburg.de', 'Radhaus Freiburg', 'Owner', 'Europe/Berlin'),
  prospect(11, 'Ruud', 'Hendriks', 'ruud@fietspleinzwolle.nl', 'Fietsplein Zwolle', 'Owner', 'Europe/Amsterdam'),
  prospect(12, 'Luca', 'Marino', 'luca@biciclettetorino.it', 'Biciclette Torino', 'Buyer', 'Europe/Rome'),
]

// ---------------------------------------------------------------------------
// Campaigns
// ---------------------------------------------------------------------------

const SCHEDULE = {
  timezone: 'Europe/Amsterdam',
  sendDays: [1, 2, 3, 4, 5],
  windowStart: '09:00',
  windowEnd: '17:00',
  dailyLimit: 120,
  minGapMinutes: 6,
  stopOnAutoReply: true,
}

const campaign = (id, name, status, [prospectsCount, sent, replied, interested, bounced, unsubscribed], updated, owner = JORIS) => ({
  id,
  name,
  status,
  ...SCHEDULE,
  stats: { prospects: prospectsCount, sent, replied, interested, bounced, unsubscribed },
  pausedReason: status === 'paused' ? 'manual' : null,
  launchedAt: status === 'draft' ? null : daysAgo(30),
  completedAt: status === 'completed' ? daysAgo(12) : null,
  ownerId: owner.id,
  createdAt: daysAgo(45),
  updatedAt: updated,
})

const campaigns = [
  campaign('rca_austria', 'New dealers in Austria', 'active', [86, 214, 19, 7, 2, 1], minutesAgo(12)),
  campaign('rca_italy', 'New dealers in northern Italy', 'active', [124, 301, 22, 6, 4, 2], hoursAgo(1)),
  campaign('rca_cargo', 'Cargo C3 for cargo bike specialists', 'active', [210, 488, 41, 15, 5, 3], hoursAgo(3)),
  campaign('rca_iberia', 'Spain and Portugal: first dealers', 'active', [142, 276, 14, 4, 6, 2], hoursAgo(5)),
  campaign('rca_france', 'Delivery fleets in France', 'active', [98, 190, 12, 5, 1, 0], daysAgo(1), ERIK),
  campaign('rca_nordics', 'Nordic dealers after Eurobike', 'paused', [64, 122, 9, 3, 1, 1], daysAgo(2), ERIK),
  campaign('rca_expo', 'Bike Expo Utrecht follow-up', 'draft', [52, 0, 0, 0, 0, 0], daysAgo(2)),
  campaign('rca_poland', 'Poland and Czechia: first dealers', 'draft', [77, 0, 0, 0, 0, 0], daysAgo(4)),
  campaign('rca_swiss', 'Swiss dealers, autumn 2026', 'completed', [58, 168, 15, 6, 1, 1], daysAgo(12)),
  campaign('rca_eurobike', 'Eurobike 2026 follow-up', 'completed', [190, 512, 47, 18, 7, 4], daysAgo(40)),
]

const steps = [
  {
    id: 'rsp_1',
    order: 1,
    delayDays: 0,
    delayHours: 0,
    subject: 'Velvoort e-bikes at {{companyName|your shop}}?',
    body:
      'Hi {{firstName|there}},\n\nI am {{senderFirstName}} from Velvoort Cycles in Utrecht. We make e-bikes for city, touring and cargo riders, ' +
      'and we are looking for a few new dealers in Austria for 2027.\n\nOur dealers get a demo fleet for test rides, next-day spare parts and ' +
      'training for their workshop. Would {{companyName|your shop}} be open to a short call?\n\nBest,\n{{senderFirstName}}',
    replyInThread: false,
  },
  {
    id: 'rsp_2',
    order: 2,
    delayDays: 3,
    delayHours: 0,
    subject: 'The Cargo C3 arrives in March',
    body:
      'Hi {{firstName|there}},\n\nOne more thing I should have mentioned: our new Cargo C3 reaches dealers on 1 March. ' +
      'A longer box, a 750 Wh battery, and a box that comes off in ten seconds.\n\nShall I send you the dealer price list?\n\n{{senderFirstName}}',
    replyInThread: true,
  },
  {
    id: 'rsp_3',
    order: 3,
    delayDays: 5,
    delayHours: 0,
    subject: 'A test-ride day at {{companyName|your shop}}',
    body:
      'Hi {{firstName|there}},\n\nOur spring roadshow brings 14 test bikes to eight shops in March and April. ' +
      'If you would like to try the range with your customers first, we can add a stop at {{companyName|your shop}}.\n\n{{senderFirstName}}',
    replyInThread: true,
  },
]

const campaignDetail = { ...campaigns[0], steps, mailboxIds: ['rmb_1', 'rmb_2'] }

const enrollments = prospects.slice(0, 10).map((p, i) => ({
  id: `ren_${i + 1}`,
  campaignId: 'rca_austria',
  prospect: { id: p.id, email: p.email, firstName: p.firstName, lastName: p.lastName, companyName: p.companyName },
  mailboxId: i % 2 ? 'rmb_2' : 'rmb_1',
  mailboxEmail: i % 2 ? mailboxes[1].email : mailboxes[0].email,
  status: i === 0 ? 'replied' : 'active',
  currentStep: (i % 3) + 1,
  nextSendAt: hoursAgo(-2 - i),
  stoppedReason: null,
  updatedAt: hoursAgo(i + 1),
}))

const stepStats = [
  { stepId: 'rsp_1', order: 1, sent: 86, replied: 9, bounced: 2 },
  { stepId: 'rsp_2', order: 2, sent: 74, replied: 7, bounced: 0 },
  { stepId: 'rsp_3', order: 3, sent: 54, replied: 3, bounced: 0 },
]

const fill = (text, p) =>
  text
    .replaceAll('{{firstName|there}}', p.firstName)
    .replaceAll('{{companyName|your shop}}', p.companyName)
    .replaceAll('{{senderFirstName}}', JORIS.first)

// ---------------------------------------------------------------------------
// Reply inbox
// ---------------------------------------------------------------------------

const byId = Object.fromEntries(prospects.map((p) => [p.id, p]))

const thread = (n, prospectId, campaignId, mailboxN, { label, kind = 'reply', subject, snippet, received, read = true, handled = false, count = 2 }) => {
  const p = byId[prospectId]
  const c = campaigns.find((item) => item.id === campaignId)
  return {
    threadKey: `thr${n}`,
    prospect: { id: p.id, email: p.email, firstName: p.firstName, lastName: p.lastName, companyName: p.companyName, personId: null },
    campaign: { id: c.id, name: c.name },
    mailbox: { id: `rmb_${mailboxN}`, email: mailboxes[mailboxN - 1].email },
    lastInbound: {
      id: `rms_in_${n}`,
      subject,
      snippet,
      kind,
      label,
      labelSource: 'ai',
      receivedAt: received,
      readAt: read ? received : null,
      handledAt: handled ? received : null,
    },
    messageCount: count,
  }
}

const ANDREAS_REPLY =
  'Hello Joris,\n\nThanks for your message, and for the follow-up about the Cargo C3. Your timing is good: we sell around 400 e-bikes a year here in Graz, ' +
  'and our customers keep asking for a cargo bike that we can service ourselves.\n\nWe would like to know more about the C3 and your dealer terms. ' +
  'Could you send the price list and tell us how the demo fleet works? I am free for a call next Tuesday or Wednesday morning.\n\n' +
  'Best regards,\nAndreas Pichler\nFahrradladen Hirsch, Graz'

const threads = [
  thread(1, 'rpr_1', 'rca_austria', 1, { label: 'interested', subject: 'Re: The Cargo C3 arrives in March', snippet: 'Thanks for your message, and for the follow-up about the Cargo C3. Your timing is good: we sell around 400 e-bikes a year', received: minutesAgo(12), count: 3 }),
  thread(2, 'rpr_2', 'rca_italy', 2, { label: 'meeting_request', subject: 'Re: Velvoort e-bikes at Bici Lago?', snippet: 'Could we talk on Thursday afternoon? Our shop on the lake is quiet in winter, so it is a good time to plan the spring.', received: minutesAgo(48), read: false }),
  thread(3, 'rpr_3', 'rca_france', 3, { label: 'interested', subject: 'Re: Cargo bikes for your delivery rounds', snippet: 'We run 22 cargo bikes for shop deliveries in Nantes. A bigger battery would help a lot. Can you send the C3 specs?', received: hoursAgo(2), read: false }),
  thread(4, 'rpr_4', 'rca_cargo', 4, { label: 'interested', subject: 'Re: The Cargo C3 for Rowery Gdańsk', snippet: 'Yes, please send the dealer price list. We would like to order two demo bikes for the spring if the terms work.', received: hoursAgo(4), read: false }),
  thread(5, 'rpr_5', 'rca_cargo', 1, { label: 'meeting_request', subject: 'Re: A test-ride day at Bike Corner', snippet: 'A roadshow stop in Luxembourg would be great. Saturday 10 April works for us, the square in front of the shop is free.', received: hoursAgo(6), read: false }),
  thread(6, 'rpr_6', 'rca_iberia', 2, { label: 'not_now', subject: 'Re: Velvoort e-bikes at Ciclos Montaña?', snippet: 'Thank you, but our 2027 orders are already placed. Please write to us again in September for the 2028 season.', received: hoursAgo(9), read: false }),
  thread(7, 'rpr_7', 'rca_nordics', 3, { label: 'out_of_office', kind: 'auto_reply', subject: 'Automatic reply: Velvoort e-bikes at Cykelhuset Aarhus?', snippet: 'I am away until 6 January. For urgent questions, please call the shop.', received: hoursAgo(20) }),
  thread(8, 'rpr_8', 'rca_nordics', 4, { label: 'wrong_person', subject: 'Re: Velvoort e-bikes at Pyöräkeskus Tampere?', snippet: 'I run the workshop. Our buyer is Hanna Virtanen, she decides on new brands. I have passed your email on to her.', received: daysAgo(1) }),
  thread(9, 'rpr_9', 'rca_swiss', 1, { label: 'interested', subject: 'Re: A test-ride day at Velowerk Zürich', snippet: 'We tried the Trek T10 at Eurobike and liked it. Send us the terms for Switzerland, including shipping and duties.', received: daysAgo(1), handled: true, count: 4 }),
  thread(10, 'rpr_10', 'rca_cargo', 2, { label: 'not_interested', subject: 'Re: The Cargo C3 for Radhaus Freiburg', snippet: 'Thanks, but we only sell two cargo bike brands and are happy with them. Please take us off your list.', received: daysAgo(2) }),
  thread(11, 'rpr_11', 'rca_cargo', 3, { label: 'other', subject: 'Re: The Cargo C3 for Fietsplein Zwolle', snippet: 'Do you also sell frames without the motor? Some of our customers want to fit their own drive.', received: daysAgo(2) }),
  thread(12, 'rpr_12', 'rca_italy', 4, { label: 'not_now', subject: 'Re: New dealers in Piedmont', snippet: 'We are moving to a bigger shop in February. Let us talk again once we have opened, in April.', received: daysAgo(3) }),
]

const message = (id, direction, step, subject, bodyText, at, extra = {}) => ({
  id,
  direction,
  campaignId: 'rca_austria',
  stepId: step,
  mailboxId: 'rmb_1',
  prospectId: 'rpr_1',
  threadKey: 'thr1',
  fromEmail: direction === 'out' ? mailboxes[0].email : byId.rpr_1.email,
  toEmail: direction === 'out' ? byId.rpr_1.email : mailboxes[0].email,
  subject,
  snippet: bodyText.slice(0, 120),
  bodyText,
  status: direction === 'out' ? 'sent' : null,
  kind: direction === 'in' ? 'reply' : null,
  label: direction === 'in' ? 'interested' : null,
  labelSource: direction === 'in' ? 'ai' : null,
  readAt: at,
  handledAt: null,
  sentAt: direction === 'out' ? at : null,
  receivedAt: direction === 'in' ? at : null,
  ...extra,
})

const andreasThread = {
  threadKey: 'thr1',
  summary: threads[0],
  messages: [
    message('rms_out_1', 'out', 'rsp_1', fill(steps[0].subject, byId.rpr_1), fill(steps[0].body, byId.rpr_1), daysAgo(4)),
    message('rms_out_2', 'out', 'rsp_2', `Re: ${fill(steps[0].subject, byId.rpr_1)}`, fill(steps[1].body, byId.rpr_1), daysAgo(1)),
    message('rms_in_1', 'in', null, 'Re: The Cargo C3 arrives in March', ANDREAS_REPLY, minutesAgo(12)),
  ],
}

// ---------------------------------------------------------------------------

const handlers = [
  ['GET /api/reach/access', () => ({ data: access })],
  ['GET /api/reach/settings', () => ({ data: settings })],
  ['GET /api/reach/overview', () => ({ data: overview })],
  ['GET /api/reach/mailboxes', () => list(mailboxes)],
  ['GET /api/reach/prospects', () => list(prospects)],
  ['GET /api/reach/lists', () => ({ data: [] })],
  ['GET /api/reach/campaigns', () => list(campaigns)],
  [/^GET \/api\/reach\/campaigns\/rca_austria$/, () => ({ data: campaignDetail })],
  [/^GET \/api\/reach\/campaigns\/rca_austria\/enrollments$/, () => list(enrollments)],
  [/^GET \/api\/reach\/campaigns\/rca_austria\/stats$/, () => ({ data: stepStats })],
  [
    /^POST \/api\/reach\/campaigns\/rca_austria\/preview$/,
    ({ json }) => {
      const step = steps.find((s) => s.id === json?.stepId) ?? steps[0]
      const p = byId[json?.prospectId] ?? byId.rpr_1
      return { data: { subject: fill(json?.subject ?? step.subject, p), body: fill(json?.body ?? step.body, p), missingVariables: [] } }
    },
  ],
  ['GET /api/reach/inbox', () => list(threads)],
  ['GET /api/reach/inbox/unread-count', () => ({ data: { count: 5 } })],
  [/^GET \/api\/reach\/inbox\/threads\/thr1$/, () => ({ data: andreasThread })],
  [/^PATCH \/api\/reach\/inbox\/messages\//, () => ({ data: { id: 'rms_in_1' } })],
]

const mockRoutes = velvoort(handlers)
const restMouse = async (page) => page.mouse.move(1270, 790)

export default [
  appShot('weldreach', 1, 'Outreach campaigns looking for new bike dealers across Europe, with prospects, emails sent and replies', '/weldreach/campaigns', 'text=Cargo C3 for cargo bike specialists', {
    mockRoutes,
    steps: restMouse,
  }),
  appShot('weldreach', 2, 'Results of a campaign to bike shops in Austria, per email in the sequence', '/weldreach/campaigns/rca_austria?tab=stats', 'text=Step 3', {
    mockRoutes,
    steps: restMouse,
  }),
  appShot('weldreach', 3, 'A reply from a bike shop in Graz that wants the dealer terms, labelled as interested', '/weldreach/inbox?thread=thr1', 'text=Your timing is good', {
    mockRoutes,
    steps: restMouse,
  }),
  appShot('weldreach', 4, 'The outreach overview: emails sent, replies, interested shops and mailbox health', '/weldreach', 'text=Mailbox health', {
    mockRoutes,
    steps: restMouse,
  }),
]
