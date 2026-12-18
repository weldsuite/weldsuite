// WeldAds' App Store images: Velvoort's ad campaigns for the Cargo C3 launch
// and the spring test-ride weekends, planned per ad account. WeldAds keeps the
// campaigns in WeldSuite and has no live link to an ad platform, so the
// spend, impressions and clicks columns stay empty, as they do for a
// customer. Data from `./company.mjs`.
import { ME } from './company.mjs'
import { appShot, daysAgo, list, velvoort } from './shot.mjs'

// The Meta connection the workspace made earlier, with the ad accounts it brought.
const connections = [
  {
    id: 'adc_meta',
    platform: 'facebook',
    status: 'active',
    metaUserId: null,
    metaUserName: ME.name,
    tokenExpiresAt: null,
    lastSyncAt: daysAgo(21),
    lastError: null,
    createdAt: daysAgo(410),
    updatedAt: daysAgo(21),
  },
]

const adAccounts = [
  ['ada_nl', '1209447100931842', 'Velvoort Cycles, Netherlands', true],
  ['ada_de', '1209447101180557', 'Velvoort Cycles, Germany', true],
  ['ada_be', '1209447101264409', 'Velvoort Cycles, Belgium', true],
  ['ada_nordics', '1209447101342276', 'Velvoort Cycles, Nordics', true],
  ['ada_shop', '1209447101509913', 'Velvoort webshop, retargeting', true],
  ['ada_dealers', '1209447101691150', 'Velvoort dealer recruitment', true],
  ['ada_ride', '1209447101734468', 'Velvoort Ride app', true],
  ['ada_jobs', '1209447101772093', 'Velvoort workshop jobs', false],
].map(([id, platformAccountId, name, isSelected]) => ({
  id,
  connectionId: 'adc_meta',
  platformAccountId,
  name,
  currency: 'EUR',
  timezone: 'Europe/Amsterdam',
  status: 'active',
  isSelected,
}))

const account = (id) => adAccounts.find((a) => a.id === id)

/** Budgets in cents, as the API stores them. */
const campaign = (n, name, accountId, status, objective, budget) => ({
  id: `adm_${n}`,
  adAccountId: accountId,
  platformCampaignId: `local-${n}`,
  name,
  status,
  objective,
  dailyBudget: budget.daily ? budget.daily * 100 : null,
  lifetimeBudget: budget.lifetime ? budget.lifetime * 100 : null,
  currency: 'EUR',
  metrics: null,
  metricsSyncedAt: null,
  syncStatus: 'local',
  syncError: null,
  lastSyncedAt: null,
  accountName: account(accountId).name,
  platformAccountId: account(accountId).platformAccountId,
})

const campaigns = [
  campaign(1, 'Cargo C3 spring launch', 'ada_nl', 'ACTIVE', 'OUTCOME_SALES', { daily: 450 }),
  campaign(2, 'Cargo C3 spring launch, Germany', 'ada_de', 'ACTIVE', 'OUTCOME_SALES', { daily: 380 }),
  campaign(3, 'Test-ride weekend Utrecht', 'ada_nl', 'ACTIVE', 'OUTCOME_LEADS', { lifetime: 2500 }),
  campaign(4, 'Spring roadshow: book a test ride', 'ada_de', 'ACTIVE', 'OUTCOME_LEADS', { lifetime: 6000 }),
  campaign(5, 'Speed S45 for commuters, Antwerp', 'ada_be', 'ACTIVE', 'OUTCOME_TRAFFIC', { daily: 120 }),
  campaign(6, 'Become a Velvoort dealer', 'ada_dealers', 'ACTIVE', 'OUTCOME_LEADS', { lifetime: 4000 }),
  campaign(7, 'Accessories for new riders', 'ada_shop', 'ACTIVE', 'OUTCOME_SALES', { daily: 90 }),
  campaign(8, 'Winter riding with the Trek T10', 'ada_nordics', 'PAUSED', 'OUTCOME_AWARENESS', { daily: 200 }),
  campaign(9, 'Fold F1: train and bike', 'ada_nl', 'PAUSED', 'OUTCOME_TRAFFIC', { daily: 150 }),
  campaign(10, 'Cargo C2 for families, autumn', 'ada_nl', 'ARCHIVED', 'OUTCOME_SALES', { daily: 300 }),
  campaign(11, 'Black Friday 2026, webshop', 'ada_shop', 'ARCHIVED', 'OUTCOME_SALES', { lifetime: 12000 }),
]

const handlers = [
  ['GET /api/ad-connections', () => ({ data: connections })],
  ['GET /api/ad-accounts', () => ({ data: adAccounts })],
  [
    'GET /api/ad-campaigns',
    ({ url }) => {
      const limit = Number(url.searchParams.get('limit') ?? 50)
      return { ...list(campaigns.slice(0, limit)), pagination: { totalCount: campaigns.length, hasMore: limit < campaigns.length, cursor: null } }
    },
  ],
]

const restMouse = async (page) => page.mouse.move(1270, 790)

export default [
  appShot('weldads', 1, 'Ad campaigns for the Cargo C3 launch and the spring test rides, per ad account and status', '/weldads/campaigns', 'text=Cargo C3 spring launch, Germany', {
    mockRoutes: velvoort(handlers),
    steps: restMouse,
  }),
  appShot('weldads', 2, 'A new campaign for Cargo C3 test rides in Köln and Düsseldorf, with its ad account, objective and budgets', '/weldads/campaigns', 'text=Cargo C3 spring launch, Germany', {
    mockRoutes: velvoort(handlers),
    steps: async (page) => {
      await page.getByRole('button', { name: 'Create campaign' }).first().click()
      const dialog = page.getByRole('dialog')
      await dialog.waitFor({ state: 'visible' })
      await dialog.getByRole('combobox').first().click()
      await page.getByRole('option', { name: 'Velvoort Cycles, Germany' }).click()
      await dialog.getByLabel('Campaign', { exact: true }).fill('Cargo C3: book a test ride, Köln and Düsseldorf')
      await dialog.getByRole('combobox').nth(1).click()
      await page.getByRole('option', { name: 'Leads' }).click()
      await dialog.getByLabel('Daily budget').fill('180.00')
      await dialog.getByLabel('Lifetime budget').fill('5400.00')
      await dialog.getByLabel('Lifetime budget').blur()
      await page.waitForTimeout(300)
      await restMouse(page)
    },
  }),
  appShot('weldads', 3, 'The ad accounts WeldAds plans campaigns on, switched on per country and purpose', '/weldads/accounts', 'text=Velvoort Cycles, Netherlands', {
    mockRoutes: velvoort(handlers),
    steps: restMouse,
  }),
]
