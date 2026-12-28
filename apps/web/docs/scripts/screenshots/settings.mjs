// Settings: the settings home, Team Members and Billing (settings/index.md, settings/team-and-permissions.md,
// settings/billing-and-credits.md).
import teamVideo from '../videos/settings-team-and-permissions.mjs'
import { daysAgo, daysFromNow, list, moduleShot } from './shot.mjs'

const CORS_HEADERS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': '*',
  'access-control-allow-methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
}

/**
 * A video's `mockRoutes` plus a few more answers: `handlers` (as in
 * `../mock-api.mjs`) are tried first, anything else falls through to `base`.
 */
export function withMoreFixtures(base, handlers) {
  return async (page, env) => {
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
        return route.fulfill({
          status: 200,
          headers: { ...CORS_HEADERS, 'content-type': 'application/json' },
          body: JSON.stringify(await match[1]({ url })),
        })
      },
    )
  }
}

const profile = {
  id: 'user_alex',
  email: 'alex@acme.example',
  name: 'Alex Morgan',
  nickname: 'Alex',
  picture: '',
  phone: '+31 20 555 0142',
  company: 'Acme Studio',
  jobTitle: 'Operations lead',
  bio: 'Runs operations and the support team at Acme Studio.',
  timezone: 'Europe/Amsterdam',
}

const workday = { isOpen: true, openTime: '09:00', closeTime: '17:30' }
const workingHours = {
  monday: workday,
  tuesday: workday,
  wednesday: workday,
  thursday: workday,
  friday: { isOpen: true, openTime: '09:00', closeTime: '16:00' },
  saturday: { isOpen: false },
  sunday: { isOpen: false },
}

// The video's four members, plus more of the team and one open invitation.
function member(id, name, email, role, roleId, days, status = 'ACTIVE') {
  return {
    id: `mem_${id}`,
    userId: `user_${id}`,
    name,
    picture: null,
    email,
    role,
    roleId,
    status,
    memberType: 'INTERNAL',
    permissions: [],
    invitedBy: null,
    invitedAt: daysAgo(days),
    acceptedAt: status === 'ACTIVE' ? daysAgo(days) : null,
    createdAt: daysAgo(days),
  }
}

const activeMembers = [
  member('alex', 'Alex Morgan', 'alex@acme.example', 'OWNER', 'role_owner', 200),
  member('priya', 'Priya Shah', 'priya@acme.example', 'ADMIN', 'role_admin', 150),
  member('daniel', 'Daniel Okafor', 'daniel@acme.example', 'MEMBER', 'role_member', 90),
  member('mia', 'Mia Chen', 'mia.chen@acme.example', 'MEMBER', 'role_sales', 45),
  member('lucas', 'Lucas Fournier', 'lucas@acme.example', 'MEMBER', 'role_sales', 40),
  member('sofia', 'Sofia Rossi', 'sofia@acme.example', 'MEMBER', 'role_member', 32),
  member('jonas', 'Jonas Becker', 'jonas@acme.example', 'MEMBER', 'role_member', 21),
  member('emma', 'Emma de Vries', 'emma@acme.example', 'VIEWER', 'role_viewer', 12),
]
const pendingMembers = [member('sam', 'Sam Taylor', 'sam.taylor@example.com', 'MEMBER', 'role_member', 2, 'PENDING')]

// A custom role in the permission editor.
const crud = (app, object, actions) => actions.map((a) => `${app}:${object}:${a}`)
const salesRole = {
  id: 'role_sales',
  name: 'Sales team',
  description: 'WeldCRM and WeldMail for the sales team',
  isSystemRole: false,
  canDelete: true,
  canModify: true,
  memberCount: 2,
  apps: ['weldcrm', 'weldmail', 'weldcalendar'],
  permissions: [
    ...crud('weldcrm', 'companies', ['read', 'create', 'update']),
    ...crud('weldcrm', 'people', ['read', 'create', 'update']),
    ...crud('weldcrm', 'leads', ['read', 'create', 'update', 'delete']),
    ...crud('weldcrm', 'opportunities', ['read', 'create', 'update']),
    ...crud('weldcrm', 'activities', ['read', 'create', 'update', 'delete']),
    ...crud('weldcrm', 'pipelines', ['read']),
    ...crud('weldcrm', 'quotes', ['read', 'create', 'update']),
    ...crud('weldcrm', 'lists', ['read', 'create']),
    ...crud('weldmail', 'accounts', ['read']),
    ...crud('weldmail', 'messages', ['read', 'create', 'update']),
    ...crud('weldmail', 'templates', ['read', 'create']),
    ...crud('weldcalendar', 'events', ['read', 'create', 'update']),
    ...crud('weldcalendar', 'calendars', ['read']),
    ...crud('weldcalendar', 'bookings', ['read']),
  ],
  createdAt: daysAgo(60),
  updatedAt: daysAgo(3),
}
const installableApps = [
  ['weldcrm', 'WeldCRM'],
  ['weldmail', 'WeldMail'],
  ['weldflow', 'WeldFlow'],
  ['weldchat', 'WeldChat'],
  ['weldcalendar', 'WeldCalendar'],
  ['welddrive', 'WeldDrive'],
].map(([appCode, appName]) => ({ appCode, appName }))

// The billing page of a plan for work, its monthly allowances counted but not charged.
const subscription = {
  id: 'sub_acme',
  provider: 'mollie',
  planId: 'plan_business',
  planName: 'Business',
  planSlug: 'business',
  status: 'active',
  cycle: 'monthly',
  // Not on the page itself: it says that a paid period runs, which gives Manage seats.
  pricePerCycle: 0,
  currency: 'EUR',
  flatPrice: false,
  priceIncludesVat: false,
  purchasedSeats: 10,
  usedSeats: activeMembers.length,
  currentPeriodStart: daysAgo(12),
  currentPeriodEnd: daysFromNow(18),
  cancelAtPeriodEnd: false,
  stripeCustomerId: null,
  stripeSubscriptionId: null,
  scheduledChange: null,
  outstanding: null,
  paymentMethodRequired: null,
  paidPlanRequired: false,
  trialExpiredAt: null,
  scheduledDeletionAt: null,
  isLocked: false,
  extras: null,
}
const meter = (key, used, allowance = null) => ({
  meter: key,
  used,
  allowance,
  blocksCharged: 0,
  tokensCharged: 0,
  mode: 'shadow',
})
const month = new Date()
const monthStart = (add) => new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth() + add, 1)).toISOString()
const planLimits = {
  planId: 'plan_business',
  planName: 'Business',
  purchasedSeats: 10,
  currentUsage: { memberCount: activeMembers.length, creditsBalance: 4280 },
  meters: [
    meter('workflow_runs', 8420, 30000),
    meter('sign_requests', 46, 200),
    meter('emails', 12650, 30000),
    meter('form_responses', 1310, 25000),
    meter('transcription_minutes', 540),
    meter('recording_minutes', 310),
    meter('call_minutes', 865),
    meter('agent_browser_minutes', 74),
    meter('webhook_deliveries', 2190),
    meter('secret_reads', 128),
  ],
  usagePeriod: { start: monthStart(0), end: monthStart(1) },
}

const mockRoutes = withMoreFixtures(teamVideo.mockRoutes, [
  ['GET /api/settings/profile', () => ({ data: profile })],
  ['GET /api/working-hours', () => ({ data: { workingHours } })],
  ['GET /api/roles/installable-apps', () => ({ data: installableApps })],
  ['GET /api/roles/role_sales', () => ({ data: salesRole })],
  ['GET /api/team-members', ({ url }) => list(url.searchParams.get('status') === 'PENDING' ? pendingMembers : activeMembers)],
  ['GET /api/billing/subscription', () => ({ data: subscription })],
  ['GET /api/billing/limits', () => ({ data: planLimits })],
  ['GET /api/billing/invoices', () => list([])],
  ['GET /api/credits/balance', () => ({ data: { currentBalance: 4280, isLow: false } })],
])

// The Settings shell (`app/preview/settings/`) marks its frame `data-video-frame`.
const settingsShot = (file, route, readySelector, options = {}) =>
  moduleShot(file, route, readySelector, { selector: '[data-video-frame]', mockRoutes, ...options })

export default [
  settingsShot('settings-profile.png', '/settings', 'input[value="Alex Morgan"]'),
  settingsShot('settings-team-members.png', '/settings/team', 'text=Priya Shah'),
  settingsShot('settings-role-permissions.png', '/settings/roles/role_sales', 'input[value="Sales team"]', {
    // Open the role's WeldCRM permissions.
    steps: async (page) => {
      await page.getByRole('button', { name: /WeldCRM\s*\d+\/\d+/ }).click()
      await page.getByText('Members with this role can open', { exact: false }).first().waitFor({ state: 'visible' })
    },
  }),
  settingsShot('settings-billing.png', '/settings/billing', 'text=Monthly allowances'),
  settingsShot('settings-monthly-allowances.png', '/settings/billing', 'text=Monthly allowances', {
    steps: async (page) => {
      await page.getByRole('heading', { name: 'Monthly allowances' }).evaluate((el) => el.scrollIntoView({ block: 'start' }))
    },
  }),
]
