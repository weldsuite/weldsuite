// WeldAds: the campaigns list and the ad accounts (weldads/index.md). WeldAds does not connect to an
// ad platform, so the campaigns live only in WeldSuite and their figures stay empty.
import { change, count, dayPoints, metric, money, overview, row, sum } from './analytics-fixture.mjs'
import { daysAgo, fixtures, list, moduleShot } from './shot.mjs'

// What adding the ad accounts by hand made: a connection per platform, without a platform user.
const connections = [
  { id: 'adc_1', platform: 'facebook', status: 'active', createdAt: daysAgo(40), updatedAt: daysAgo(40) },
  { id: 'adc_2', platform: 'google', status: 'active', createdAt: daysAgo(40), updatedAt: daysAgo(40) },
]

const adAccounts = [
  { id: 'ada_1', connectionId: 'adc_1', platformAccountId: 'ada_1', name: 'Acme Studio, shop', currency: 'EUR', timezone: null, status: null, isSelected: true },
  { id: 'ada_2', connectionId: 'adc_2', platformAccountId: 'ada_2', name: 'Acme Studio, workshops', currency: 'EUR', timezone: null, status: null, isSelected: true },
]

const campaign = (n, name, accountId, status, objective, budget) => ({
  id: `adm_${n}`,
  adAccountId: accountId,
  platformCampaignId: `local-${n}`,
  name,
  status,
  objective,
  dailyBudget: budget.daily ?? null,
  lifetimeBudget: budget.lifetime ?? null,
  currency: 'EUR',
  metrics: null,
  metricsSyncedAt: null,
  syncStatus: 'local',
  syncError: null,
  lastSyncedAt: null,
  accountName: adAccounts.find((a) => a.id === accountId).name,
  platformAccountId: adAccounts.find((a) => a.id === accountId).platformAccountId,
})

const campaigns = [
  campaign(1, 'Spring collection launch', 'ada_1', 'ACTIVE', 'OUTCOME_SALES', { daily: 4000 }),
  campaign(2, 'Stoneware mugs, retargeting', 'ada_1', 'ACTIVE', 'OUTCOME_SALES', { daily: 1500 }),
  campaign(3, 'Workshop sign-ups, March', 'ada_2', 'ACTIVE', 'OUTCOME_LEADS', { lifetime: 60000 }),
  campaign(4, 'Open studio day', 'ada_2', 'PAUSED', 'OUTCOME_AWARENESS', { lifetime: 25000 }),
  campaign(5, 'Newsletter sign-ups', 'ada_1', 'PAUSED', 'OUTCOME_LEADS', { daily: 1000 }),
  campaign(6, 'Gift guide, December', 'ada_1', 'ARCHIVED', 'OUTCOME_TRAFFIC', { lifetime: 80000 }),
  campaign(7, 'Brand awareness, Benelux', 'ada_1', 'ARCHIVED', 'OUTCOME_AWARENESS', { daily: 2500 }),
]

const mockRoutes = fixtures([
  ['GET /api/ads-analytics/overview', () => ({ data: analytics })],
  ['GET /api/ad-connections', () => ({ data: connections })],
  ['GET /api/ad-accounts', () => ({ data: adAccounts })],
  ['GET /api/ad-campaigns', () => list(campaigns)],
])

// The Analytics overview (weldads/analytics.md), in the shape of
// `GET /api/ads-analytics/overview`.
const createdByDay = [0, 1, 0, 0, 0, 2, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0]
const createdBefore = [0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0]
const analytics = overview('weldads', {
  metrics: [
    metric('weldads', 'ads.active_campaigns', 'ads.activeCampaigns', 'count', { polarity: 'neutral', buckets: [], compare: false, headline: false }),
    metric('weldads', 'ads.daily_budget', 'ads.dailyBudget', 'money', { polarity: 'neutral', buckets: [], compare: false, headline: false }),
    metric('weldads', 'ads.lifetime_budget', 'ads.lifetimeBudget', 'money', { polarity: 'neutral', buckets: [], compare: false, headline: false }),
    metric('weldads', 'ads.campaigns_created', 'ads.campaignsCreated', 'count'),
  ],
  kpis: [
    { metric: 'ads.active_campaigns', value: count(4), previous: null, change: null },
    { metric: 'ads.daily_budget', value: money(8500), previous: null, change: null },
    { metric: 'ads.lifetime_budget', value: money(120000), previous: null, change: null },
    { metric: 'ads.campaigns_created', value: count(sum(createdByDay)), previous: count(sum(createdBefore)), change: change('up', 75, null) },
  ],
  series: [
    { metric: 'ads.campaigns_created', bucket: 'day', points: dayPoints(createdByDay), previous: dayPoints(createdBefore, 59) },
  ],
  breakdowns: [
    { metric: 'ads.daily_budget', dimension: 'account', rows: [row('ada_1', 'Acme Studio, shop', money(6000)), row('ada_2', 'Acme Studio, workshops', money(2500))], other: null },
    { metric: 'ads.active_campaigns', dimension: 'account', rows: [row('ada_1', 'Acme Studio, shop', count(3)), row('ada_2', 'Acme Studio, workshops', count(1))], other: null },
    { metric: 'ads.active_campaigns', dimension: 'objective', rows: [row('OUTCOME_SALES', 'OUTCOME_SALES', count(2)), row('OUTCOME_TRAFFIC', 'OUTCOME_TRAFFIC', count(1)), row('OUTCOME_LEADS', 'OUTCOME_LEADS', count(1))], other: null },
  ],
})

export default [
  moduleShot('weldads-campaigns.png', '/weldads/campaigns', 'text=Spring collection launch', { mockRoutes }),
  moduleShot('weldads-accounts.png', '/weldads/accounts', 'text=Acme Studio, workshops', { mockRoutes }),
  moduleShot('weldads-analytics.png', '/weldads/analytics', 'text=Lifetime budget', {
    selector: '[data-video-frame]',
    mockRoutes,
    steps: async (page) => {
      await page.mouse.move(160, 800)
      // The charts draw themselves in.
      await page.waitForTimeout(1500)
    },
  }),
]
