// WeldCall's App Store images: Velvoort's calls with dealers and riders, a
// call to a dealer in progress, and the people it phones. Data from
// `./company.mjs`. weldsuite.eu keeps no call recordings, so no call has one.
import { CUSTOMERS, RIDERS, customer } from './company.mjs'
import { appShot, daysAgo, list, minutesAgo, velvoort } from './shot.mjs'

/** A local time `d` days back, so older calls fall in office hours. */
const atDay = (d, h, m) => {
  const date = new Date()
  date.setDate(date.getDate() - d)
  date.setHours(h, m, 0, 0)
  return date.toISOString()
}

const number = (id, e164, formatted, displayName, isDefault) => ({
  id,
  provider: 'didww',
  phoneNumber: e164,
  formattedNumber: formatted,
  countryCode: 'NL',
  numberType: 'local',
  status: 'active',
  isDefault,
  allowInbound: true,
  allowOutbound: true,
  enableRecording: false,
  displayName,
  verificationStatus: 'approved',
  emergencyStatus: 'approved',
  paidUntil: daysAgo(-21),
  pausedAt: null,
  createdAt: daysAgo(400),
  updatedAt: daysAgo(30),
})

const OFFICE = number('vpn_utrecht', '+31302074410', '+31 30 207 4410', 'Utrecht office', true)
const CARE = number('vpn_care', '+31302074420', '+31 30 207 4420', 'Customer care', false)
const numbers = [OFFICE, CARE]

/** "+49 221 4709 2210" → "+4922147092210". */
const e164 = (formatted) => formatted.replace(/[^\d+]/g, '')

/** Riders' mobiles, for the calls customer care takes. */
const RIDER_PHONES = {
  'Eva Kuipers': '+31 6 2873 4415',
  'Lotte Vos': '+31 6 4190 2286',
  'Thomas Weber': '+49 151 2384 6602',
  'Freya Andersen': '+45 28 71 40 93',
  'Aoife Byrne': '+353 87 412 6630',
}

const dealerPhone = (id) => customer(id).contact.phone

function call(n, direction, own, otherFormatted, startedAt, duration, status = 'completed', userId = 'usr_joris') {
  const outbound = direction === 'outbound'
  const other = e164(otherFormatted)
  return {
    id: `vcall_${n}`,
    workspaceId: 'ws_velvoort',
    userId,
    provider: 'didww',
    direction,
    status,
    fromNumber: outbound ? own.phoneNumber : other,
    toNumber: outbound ? other : own.phoneNumber,
    fromNumberFormatted: outbound ? own.formattedNumber : otherFormatted,
    toNumberFormatted: outbound ? otherFormatted : own.formattedNumber,
    initiatedAt: startedAt,
    answeredAt: status === 'completed' ? startedAt : undefined,
    endedAt: startedAt,
    duration: status === 'completed' ? duration : 0,
    isRecorded: false,
    createdAt: startedAt,
    updatedAt: startedAt,
  }
}

const calls = [
  call(1, 'outbound', OFFICE, dealerPhone('cus_radtour'), minutesAgo(14), 612),
  call(2, 'inbound', CARE, RIDER_PHONES['Thomas Weber'], minutesAgo(41), 274, 'completed', 'usr_amira'),
  call(3, 'inbound', OFFICE, dealerPhone('cus_stadsbezorging'), minutesAgo(88), 395),
  call(4, 'outbound', OFFICE, dealerPhone('cus_nordicride'), atDay(1, 16, 35), 0, 'no_answer', 'usr_erik'),
  call(5, 'outbound', OFFICE, dealerPhone('cus_amstel'), atDay(1, 14, 52), 1046),
  call(6, 'inbound', CARE, RIDER_PHONES['Lotte Vos'], atDay(1, 11, 18), 338, 'completed', 'usr_giulia'),
  call(7, 'outbound', CARE, RIDER_PHONES['Eva Kuipers'], atDay(1, 10, 4), 0, 'busy', 'usr_giulia'),
  call(8, 'outbound', OFFICE, dealerPhone('cus_velolumiere'), atDay(2, 15, 27), 724),
  call(9, 'inbound', OFFICE, dealerPhone('cus_pedalpoint'), atDay(3, 9, 46), 189),
  call(10, 'outbound', OFFICE, dealerPhone('cus_alpenrad'), atDay(4, 13, 10), 1385, 'completed', 'usr_erik'),
  call(11, 'inbound', CARE, RIDER_PHONES['Freya Andersen'], atDay(9, 10, 22), 461, 'completed', 'usr_mehmet'),
  call(12, 'outbound', OFFICE, dealerPhone('cus_greenline'), atDay(11, 14, 40), 1932),
]

const stats = {
  totalCalls: calls.length,
  completedCalls: calls.filter((c) => c.status === 'completed').length,
  totalDuration: calls.reduce((s, c) => s + c.duration, 0),
  avgDuration: 658,
  inboundCalls: calls.filter((c) => c.direction === 'inbound').length,
  outboundCalls: calls.filter((c) => c.direction === 'outbound').length,
  recordedCalls: 0,
  totalCreditsConsumed: 0,
}

const page = (rows) => ({
  success: true,
  data: rows,
  pagination: { page: 1, pageSize: 20, totalCount: rows.length, totalPages: 1, hasMore: false, cursor: null },
})

/** A CRM person (`/api/people` shape) with a phone number. */
function person(n, { first, last, title, email, directPhone, mobilePhone, companyName, ownerId }, days, lastContactedDays) {
  const displayName = `${first} ${last}`
  return {
    id: `per_${n}`,
    version: 1,
    createdAt: daysAgo(days),
    updatedAt: daysAgo(Math.max(0, days - 6)),
    deletedAt: null,
    archivedAt: null,
    firstName: first,
    lastName: last,
    fullName: displayName,
    displayName,
    title,
    department: null,
    role: null,
    email,
    directPhone: directPhone ?? null,
    mobilePhone: mobilePhone ?? null,
    avatarUrl: null,
    ownerId: ownerId ?? 'usr_joris',
    status: 'active',
    lifecycleStage: null,
    rating: null,
    source: null,
    isSupplier: false,
    isLead: false,
    isFavorite: false,
    inCrm: true,
    tags: [],
    customFields: {},
    notes: null,
    companyName: companyName ?? null,
    partyCode: `P-${2100 + n}`,
    lastContactedAt: daysAgo(lastContactedDays),
  }
}

/** Dealer mobiles, so the grid's second phone column isn't empty for everyone. */
const DEALER_MOBILES = {
  cus_amstel: '+31 6 1934 5502',
  cus_radtour: '+49 172 840 3316',
  cus_norrebro: '+45 22 61 08 47',
  cus_pedalpoint: '+32 476 18 29 63',
  cus_nordicride: '+46 70 381 22 94',
  cus_stadsbezorging: '+31 6 5208 7713',
  cus_greenline: '+49 160 9127 4458',
}

const dealerPeople = CUSTOMERS.map((c, i) =>
  person(
    i + 1,
    {
      ...c.contact,
      directPhone: c.contact.phone,
      mobilePhone: DEALER_MOBILES[c.id],
      companyName: c.name,
      ownerId: c.owner,
    },
    300 - i * 17,
    [0, 0, 2, 1, 5, 3, 4, 8, 1, 0, 12, 11][i],
  ),
)

const riderPeople = RIDERS.filter((r) => RIDER_PHONES[r.name]).map((r, i) =>
  person(
    40 + i,
    { first: r.first, last: r.last, title: `${r.bike} rider`, email: r.email, mobilePhone: RIDER_PHONES[r.name], ownerId: 'usr_amira' },
    60 - i * 7,
    [1, 0, 1, 9, 6][i],
  ),
)

const people = [...dealerPeople, ...riderPeople].sort((a, b) => a.displayName.localeCompare(b.displayName))

/** Calls per person: dealers ring often, riders once or twice. */
const contactStats = people.map((p, i) => {
  const dealer = !!p.companyName
  const inbound = dealer ? 3 + ((i * 5) % 9) : 1 + (i % 2)
  const outbound = dealer ? 6 + ((i * 7) % 14) : i % 2
  const total = inbound + outbound
  return {
    contactId: p.id,
    totalCalls: total,
    inboundCalls: inbound,
    outboundCalls: outbound,
    totalDuration: total * (dealer ? 540 + ((i * 97) % 420) : 300 + ((i * 53) % 200)),
    lastCallAt: p.lastContactedAt,
  }
})

const handlers = [
  // "Does the workspace have a usable number?" asks for the active ones. Answered
  // empty, so the dialer runs its own pretend call (no LiveKit room in a picture).
  [
    /^GET \/api\/call-intelligence\/phone-numbers$/,
    ({ url }) => ({ success: true, data: url.searchParams.get('status') === 'active' && simulate.on ? [] : numbers }),
  ],
  [/^GET \/api\/call-intelligence\/stats$/, () => ({ success: true, data: stats })],
  [/^GET \/api\/calls\/contact-stats$/, () => ({ data: contactStats })],
  [/^POST \/api\/calls$/, () => ({ data: { id: 'vcall_live' } })],
  [/^GET \/api\/calls$/, () => page(calls)],
  [/^GET \/api\/people$/, () => list(people)],
]

/** The call in progress uses the pretend call; the other images see a configured line. */
const simulate = { on: false }
const withSimulation = (on) => async (page, env) => {
  simulate.on = on
  await velvoort(handlers)(page, env)
}

/** Parks the mouse on the empty part of the module sidebar, where it hovers nothing. */
const restMouse = async (page) => page.mouse.move(160, 760)

/** Who the call in progress goes to: Fietshuis Amstel's owner. */
const CALLEE = dealerPhone('cus_amstel')

/** A frame of speech for the call's level meter (no audio plays in a capture). */
const SPEECH = [
  0.08, 0.12, 0.1, 0.18, 0.26, 0.2, 0.34, 0.46, 0.38, 0.52, 0.64, 0.5, 0.72, 0.86, 0.7, 0.94, 0.8, 1, 0.88, 0.76,
  0.92, 0.82, 0.68, 0.84, 0.6, 0.72, 0.54, 0.62, 0.44, 0.5, 0.36, 0.42, 0.28, 0.22, 0.3, 0.18, 0.14, 0.2, 0.1, 0.08,
]

export default [
  appShot(
    'weldcall',
    1,
    'Calls with dealers and riders from the office and customer care lines, grouped by day',
    '/weldcall/history',
    'text=Yesterday',
    // The "To" column takes what the fixed columns leave: at 1280 it wraps every number.
    { mockRoutes: withSimulation(false), steps: restMouse, viewport: { width: 1440, height: 900 } },
  ),
  appShot(
    'weldcall',
    2,
    'A call to a dealer in Amsterdam in progress, with the people on the call and the mute, keypad and hold buttons',
    '/weldcall',
    '[data-testid="weldcall-landing"]',
    {
      mockRoutes: withSimulation(true),
      steps: async (page) => {
        await page.getByRole('button', { name: 'New call' }).first().click()
        await page.getByPlaceholder('+31 6 1234 5678').fill(e164(CALLEE))
        // weldsuite.eu keeps no call recordings: the call goes out unrecorded.
        await page.getByRole('switch').last().click()
        await page.getByRole('button', { name: 'Call', exact: true }).click()
        await page.getByTestId('weldcall-active-call').waitFor({ state: 'visible' })
        await page.getByTestId('weldcall-call-status').filter({ hasText: /\d:\d\d/ }).waitFor({ timeout: 30_000 })
        await page.waitForTimeout(6_000)
        await page.getByRole('button', { name: /^People/ }).click()
        await page.getByTestId('weldcall-people-panel').waitFor({ state: 'visible' })
        await page.evaluate((levels) => {
          document.querySelectorAll('[data-testid="weldcall-waveform"] > span').forEach((bar, i) => {
            bar.style.transform = `scaleY(${levels[i]})`
          })
        }, SPEECH)
        await restMouse(page)
      },
      settle: 400,
    },
  ),
  appShot(
    'weldcall',
    3,
    'Dealer contacts and riders with their phone numbers and how often each was called',
    '/weldcall/people',
    `text=${people[0].displayName}`,
    {
      mockRoutes: withSimulation(false),
      viewport: { width: 1440, height: 900 },
      // The call columns in sight: email, job title and last contacted hidden in View settings.
      steps: async (page) => {
        await page.getByRole('button', { name: 'View settings' }).click()
        for (const column of ['Email', 'Job Title', 'Last contacted']) {
          await page.getByRole('menuitem', { name: column, exact: true }).click()
        }
        await page.keyboard.press('Escape')
        await page.getByRole('menu').waitFor({ state: 'hidden' })
        // The menu hands focus back to its button after closing; take it away so no ring shows.
        await page.waitForTimeout(300)
        await page.evaluate(() => document.activeElement?.blur())
        await restMouse(page)
      },
    },
  ),
]
