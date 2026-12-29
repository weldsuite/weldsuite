// WeldCall: the call history (weldcall/index.md, weldcall/call-history.md) and
// the dialer (weldcall/make-calls.md). weldsuite.eu has no number purchase and
// no call transcription, so the fixtures hold one number already in place and
// calls without recordings.
import { daysAgo, daysFromNow, fixtures, minutesAgo, moduleShot } from './shot.mjs'

/** A local time `d` days back, so older calls fall in office hours. */
const atDay = (d, h, m) => {
  const date = new Date()
  date.setDate(date.getDate() - d)
  date.setHours(h, m, 0, 0)
  return date.toISOString()
}

const numbers = [
  {
    id: 'vpn_amsterdam',
    provider: 'didww',
    phoneNumber: '+31201234567',
    formattedNumber: '+31 20 123 4567',
    countryCode: 'NL',
    numberType: 'local',
    status: 'active',
    isDefault: true,
    allowInbound: true,
    allowOutbound: true,
    enableRecording: false,
    displayName: 'Amsterdam office',
    verificationStatus: 'approved',
    emergencyStatus: 'approved',
    paidUntil: daysFromNow(18),
    pausedAt: null,
    createdAt: daysAgo(120),
    updatedAt: daysAgo(12),
  },
  {
    id: 'vpn_brussels',
    provider: 'didww',
    phoneNumber: '+3225550142',
    formattedNumber: '+32 2 555 01 42',
    countryCode: 'BE',
    numberType: 'local',
    status: 'active',
    isDefault: false,
    allowInbound: true,
    allowOutbound: true,
    enableRecording: false,
    displayName: 'Support line',
    assignedUserId: 'user_sophie',
    verificationStatus: 'approved',
    emergencyStatus: 'approved',
    paidUntil: daysFromNow(18),
    pausedAt: null,
    createdAt: daysAgo(90),
    updatedAt: daysAgo(12),
  },
]

const AMS = numbers[0]
const BRU = numbers[1]

const call = (n, direction, own, other, otherFormatted, startedAt, duration, status = 'completed') => {
  const outbound = direction === 'outbound'
  return {
    id: `vcall_${n}`,
    workspaceId: 'ws_acmestudio',
    userId: 'user_alex',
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

export const calls = [
  call(1, 'outbound', AMS, '+31612481735', '+31 6 1248 1735', minutesAgo(18), 412),
  call(2, 'inbound', BRU, '+32470123456', '+32 470 12 34 56', minutesAgo(47), 187),
  call(3, 'outbound', AMS, '+4930901233', '+49 30 901 233', atDay(1, 16, 42), 0, 'no_answer'),
  call(4, 'outbound', AMS, '+33144556677', '+33 1 44 55 66 77', atDay(1, 15, 5), 954),
  call(5, 'inbound', AMS, '+31104567890', '+31 10 456 7890', atDay(1, 11, 28), 263),
  call(6, 'outbound', BRU, '+3292345678', '+32 9 234 56 78', atDay(1, 9, 51), 0, 'busy'),
  call(7, 'outbound', AMS, '+34612345678', '+34 612 345 678', atDay(2, 14, 17), 528),
  call(8, 'inbound', AMS, '+31655512049', '+31 6 5551 2049', atDay(3, 10, 3), 96),
  call(9, 'outbound', AMS, '+35312345678', '+353 1 234 5678', atDay(4, 13, 36), 1325),
  call(10, 'outbound', BRU, '+31207654321', '+31 20 765 4321', atDay(5, 16, 20), 0, 'canceled'),
  call(11, 'inbound', AMS, '+4989123456', '+49 89 123 456', atDay(9, 11, 12), 611),
  call(12, 'outbound', AMS, '+31302223344', '+31 30 222 3344', atDay(12, 14, 48), 342),
]

const stats = {
  totalCalls: calls.length,
  completedCalls: calls.filter((c) => c.status === 'completed').length,
  totalDuration: calls.reduce((s, c) => s + c.duration, 0),
  avgDuration: 312,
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

const members = [
  { userId: 'user_sophie', name: 'Sophie Janssens', email: 'sophie@example.com', picture: null, status: 'ACTIVE' },
  { userId: 'user_tom', name: 'Tom de Boer', email: 'tom@example.com', picture: null, status: 'ACTIVE' },
]

export const mockRoutes = fixtures([
  [/^GET \/api\/call-intelligence\/phone-numbers$/, () => ({ success: true, data: numbers })],
  [/^GET \/api\/call-intelligence\/stats$/, () => ({ success: true, data: stats })],
  [/^GET \/api\/calls$/, () => page(calls)],
  [/^GET \/api\/telephony\/configured$/, () => ({ data: { configured: true } })],
  [/^GET \/api\/team-members$/, () => page(members)],
])

export default [
  moduleShot('weldcall-history.png', '/weldcall/history', 'text=+31 6 1248 1735 >> visible=true', { mockRoutes }),
  moduleShot('weldcall-dialer.png', '/weldcall', '[data-testid="weldcall-landing"]', {
    mockRoutes,
    steps: async (page) => {
      await page.getByRole('button', { name: 'New call' }).first().click()
      await page.getByPlaceholder('+31 6 1234 5678').fill('+31612481735')
      await page.waitForTimeout(600)
    },
  }),
  moduleShot('weldcall-assign-number.png', '/settings/apps/phone-numbers', 'text=Support line', {
    selector: '[role="dialog"]',
    mockRoutes,
    steps: async (page) => {
      await page.getByRole('row', { name: /Support line/ }).getByRole('button').last().click()
      await page.getByRole('menuitem', { name: 'Settings' }).click()
      await page.getByLabel('Assigned to').waitFor({ state: 'visible' })
      await page.waitForTimeout(600)
    },
  }),
]

