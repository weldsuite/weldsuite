// WeldBound: the overview and a campaign's Audience step (weldbound/index.md, weldbound/campaigns.md).
import { daysAgo, daysFromNow, fixtures, hoursAgo, list, moduleShot } from './shot.mjs'

const topics = [
  { id: 'btp_1', name: 'Monthly newsletter', description: 'News from the studio, once a month', isDefault: true, visible: true, position: 0, archivedAt: null, subscriberCount: 1842, createdAt: daysAgo(200), updatedAt: daysAgo(30) },
  { id: 'btp_2', name: 'Product news', description: 'New products and collections', isDefault: false, visible: true, position: 1, archivedAt: null, subscriberCount: 967, createdAt: daysAgo(180), updatedAt: daysAgo(30) },
  { id: 'btp_3', name: 'Workshops and events', description: 'Invitations to workshops and open days', isDefault: false, visible: true, position: 2, archivedAt: null, subscriberCount: 412, createdAt: daysAgo(120), updatedAt: daysAgo(30) },
]

const EMPTY_COUNTS = {
  recipientsTotal: 0,
  submittedCount: 0,
  deliveredCount: 0,
  bouncedCount: 0,
  softBouncedCount: 0,
  failedCount: 0,
  skippedCount: 0,
  openedCount: 0,
  openTotal: 0,
  clickedCount: 0,
  clickTotal: 0,
  machineClickTotal: 0,
  unsubscribedCount: 0,
  complainedCount: 0,
}

const campaign = (n, name, status, topicId, subject, extra = {}) => ({
  id: `bcp_${n}`,
  name,
  status,
  topicId,
  audience: { listIds: [], excludeListIds: [] },
  subject,
  preheader: null,
  fromName: 'Acme Studio',
  fromEmail: 'news@acme.example',
  replyTo: 'hello@acme.example',
  templateId: null,
  document: null,
  trackOpens: true,
  trackClicks: true,
  utm: null,
  scheduledAt: null,
  startedAt: null,
  finishedAt: null,
  pausedAt: null,
  pauseReason: null,
  resumeCount: 0,
  ...EMPTY_COUNTS,
  createdBy: 'usr_alex',
  updatedBy: 'usr_alex',
  createdAt: daysAgo(n * 6),
  updatedAt: daysAgo(n * 3),
  ...extra,
})

const sent = (recipients, opened, clicked, when) => ({
  recipientsTotal: recipients,
  submittedCount: recipients,
  deliveredCount: Math.round(recipients * 0.986),
  openedCount: opened,
  openTotal: Math.round(opened * 1.4),
  clickedCount: clicked,
  clickTotal: Math.round(clicked * 1.3),
  startedAt: when,
  finishedAt: when,
})

const recentCampaigns = [
  campaign(1, 'January newsletter', 'draft', 'btp_1', 'New year, new workshop dates'),
  campaign(2, 'Spring collection preview', 'scheduled', 'btp_2', 'A first look at the spring collection', {
    recipientsTotal: 0,
    scheduledAt: daysFromNow(4),
  }),
  campaign(3, 'December newsletter', 'sent', 'btp_1', 'Our favourite gifts of the year', sent(1796, 902, 241, daysAgo(14))),
  campaign(4, 'Open studio day', 'sent', 'btp_3', 'Join us for the open studio day', sent(398, 231, 87, daysAgo(21))),
  campaign(5, 'November newsletter', 'sent', 'btp_1', 'Behind the scenes: the glaze kitchen', sent(1751, 846, 198, daysAgo(44))),
]

const overview = {
  subscribedByTopic: topics.map((topic) => ({ topicId: topic.id, name: topic.name, count: topic.subscriberCount })),
  campaigns: { draft: 2, scheduled: 1, sending: 0, sent: 14 },
  last30Days: { sent: 2194, delivered: 2163, opened: 1133, clicked: 328, unsubscribed: 9, complained: 0 },
  recentCampaigns,
}

// WeldCRM lists the Audience step narrows the campaign down with.
const crmList = (n, name, memberCount) => ({
  id: `lst_${n}`,
  name,
  description: null,
  color: 'blue',
  icon: 'users',
  kind: 'person',
  type: 'static',
  memberCount,
  createdAt: daysAgo(90),
  updatedAt: daysAgo(10),
})

const crmLists = [
  crmList(1, 'Customers, Benelux', 1206),
  crmList(2, 'Workshop attendees 2026', 318),
  crmList(3, 'Trade customers', 142),
  crmList(4, 'Press and partners', 37),
]

const draft = {
  ...recentCampaigns[0],
  audience: { listIds: ['lst_1'], excludeListIds: ['lst_4'] },
  updatedAt: hoursAgo(1),
}

const mockRoutes = fixtures([
  ['GET /api/bound/overview', () => ({ data: overview })],
  ['GET /api/bound/topics', () => ({ data: topics })],
  ['GET /api/bound/campaigns', () => list(recentCampaigns)],
  ['GET /api/bound/campaigns/bcp_1', () => ({ data: draft })],
  ['POST /api/bound/campaigns/audience-count', () => ({ data: { count: 1124 } })],
  ['GET /api/lists', () => list(crmLists)],
])

export default [
  moduleShot('weldbound-overview.png', '/weldbound', 'text=Subscribers per topic', { mockRoutes }),
  moduleShot('weldbound-campaign-audience.png', '/weldbound/campaigns/bcp_1', 'text=1,124', { mockRoutes }),
]
