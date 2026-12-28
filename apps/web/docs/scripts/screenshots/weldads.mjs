// WeldAds: the campaigns list and the ad accounts (weldads/index.md). WeldAds does not connect to an
// ad platform, so the campaigns live only in WeldSuite and their figures stay empty.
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
  ['GET /api/ad-connections', () => ({ data: connections })],
  ['GET /api/ad-accounts', () => ({ data: adAccounts })],
  ['GET /api/ad-campaigns', () => list(campaigns)],
])

export default [
  moduleShot('weldads-campaigns.png', '/weldads/campaigns', 'text=Spring collection launch', { mockRoutes }),
  moduleShot('weldads-accounts.png', '/weldads/accounts', 'text=Acme Studio, workshops', { mockRoutes }),
]
