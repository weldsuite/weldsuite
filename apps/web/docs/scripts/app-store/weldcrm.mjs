// WeldCRM's App Store images: Velvoort's dealer pipeline, its people and a
// dealer's record. Data from `./company.mjs`.
import { CUSTOMERS, customer } from './company.mjs'
import { appShot, daysAgo, daysFromNow, list, velvoort } from './shot.mjs'

const NOW = daysAgo(90)
const PIPELINE = 'pip_dealers'

const pipeline = {
  id: PIPELINE,
  name: 'Dealer sales',
  description: 'New dealers and fleet deals',
  color: 'bg-blue-500',
  icon: 'TrendingUp',
  template: 'sales',
  isDefault: true,
  isArchived: false,
  createdAt: NOW,
  updatedAt: NOW,
}

const stages = [
  ['intro', 'First call', 10, '#94a3b8'],
  ['demo', 'Test-ride day', 30, '#3b82f6'],
  ['proposal', 'Proposal', 55, '#8b5cf6'],
  ['contract', 'Contract', 80, '#f59e0b'],
  ['won', 'Won', 100, '#10b981'],
  ['lost', 'Lost', 0, '#ef4444'],
].map(([key, name, probability, color], position) => ({
  id: `stg_${key}`,
  name,
  color,
  probability,
  pipeline: PIPELINE,
  position,
  isDefault: position === 0,
  isWon: key === 'won',
  isLost: key === 'lost',
  createdAt: NOW,
  updatedAt: NOW,
}))

const lists = [
  ['lst_dealers', 'Dealers', 'company', 'bg-blue-500', 'Store', 9],
  ['lst_fleet', 'Fleet customers', 'company', 'bg-emerald-500', 'Truck', 3],
  ['lst_roadshow', 'Roadshow invites', 'person', 'bg-amber-500', 'Bike', 24],
].map(([id, name, kind, color, icon, memberCount]) => ({
  id, name, description: null, color, icon, kind, type: 'static', memberCount, createdAt: NOW, updatedAt: NOW,
}))

function person(n, c, days) {
  const { first, last, title, email, phone } = c.contact
  const displayName = `${first} ${last}`
  return {
    id: `per_${n}`,
    version: 1,
    createdAt: daysAgo(days),
    updatedAt: daysAgo(Math.max(0, days - 4)),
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
    directPhone: phone,
    mobilePhone: null,
    avatarUrl: null,
    ownerId: c.owner,
    status: c.kind === 'Dealer' ? 'active' : 'prospect',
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
    companyName: c.name,
    partyCode: `P-${2100 + n}`,
  }
}

const people = CUSTOMERS.map((c, i) => person(i + 1, c, 120 - i * 9))

function deal(n, name, customerId, amount, stage, probability, closeInDays, owner) {
  const c = customer(customerId)
  return {
    id: `opp_${n}`,
    name,
    customerId: c.id,
    customerName: c.name,
    amount: String(amount),
    value: amount,
    currency: 'EUR',
    stage: `stg_${stage}`,
    stageId: `stg_${stage}`,
    status: 'open',
    probability,
    closeDate: daysFromNow(closeInDays),
    ownerId: owner,
    pipeline: PIPELINE,
    tags: [],
    createdAt: daysAgo(40),
    updatedAt: daysAgo(2),
  }
}

const deals = [
  deal(1, '20 × Cargo C2 for parcel rounds', 'cus_greenline', 97800, 'intro', 10, 50, 'usr_joris'),
  deal(2, 'Nordic Ride: spring stock order', 'cus_nordicride', 64200, 'intro', 10, 42, 'usr_erik'),
  deal(3, 'Ciclofficina: become a dealer', 'cus_ciclo', 18500, 'demo', 30, 35, 'usr_joris'),
  deal(4, 'Bloom Bakery: 4 cargo bikes', 'cus_bloom', 19560, 'demo', 30, 28, 'usr_erik'),
  deal(5, 'Turia: Speed S45 range', 'cus_turia', 32940, 'proposal', 55, 21, 'usr_joris'),
  deal(6, 'Alpenrad: Trek T10 for rentals', 'cus_alpenrad', 41580, 'proposal', 55, 19, 'usr_erik'),
  deal(7, 'Stadsbezorging: fleet renewal', 'cus_stadsbezorging', 58680, 'contract', 80, 9, 'usr_joris'),
  deal(8, 'Rad & Tour: 2027 dealer terms', 'cus_radtour', 124000, 'won', 100, -4, 'usr_joris'),
  deal(9, 'Pedal Point: Fold F1 launch', 'cus_pedalpoint', 23990, 'won', 100, -11, 'usr_joris'),
]

const INTERACTIONS = ['meeting', 'call', 'email', 'demo', 'call', 'email', 'meeting', 'call', 'email', 'demo', 'email', 'call']
const STRENGTHS = ['very_strong', 'strong', 'strong', 'good', 'very_strong', 'good', 'strong', 'weak', 'very_strong', 'good', 'weak', 'strong']
const INDUSTRY = { Dealer: 'Bicycle retail', 'Fleet customer': 'Logistics' }

function company(c, i) {
  const contact = people[i]
  const cDeals = deals.filter((d) => d.customerId === c.id)
  return {
    id: `cmp_${c.id.slice(4)}`,
    version: 1,
    createdAt: daysAgo(400 - i * 23),
    updatedAt: daysAgo(i % 5),
    deletedAt: null,
    archivedAt: null,
    name: c.name,
    displayName: c.name,
    industry: INDUSTRY[c.kind],
    employeeCount: ['11-50', '11-50', '1-10', '11-50', '1-10', '11-50'][i % 6],
    // Made-up VAT and registration numbers in each country's format.
    vatNumber: `${c.country}${String(810000000 + i * 7654321).slice(0, 9)}`,
    registrationNumber: `${c.country === 'DE' ? 'HRB ' : ''}${40000 + i * 1373}`,
    mobile: c.contact.phone.replace(/\d{2}(\d)$/, (_, d) => `5${d}${(Number(d) + 3) % 10}`),
    website: `https://${c.domain}`,
    email: c.contact.email,
    phone: c.contact.phone,
    primaryAddress: { city: c.city, country: c.country },
    annualRevenue: { amount: c.revenue, currency: 'EUR' },
    ownerId: c.owner,
    accountManagerId: c.owner,
    status: c.kind === 'Dealer' ? 'active' : 'prospect',
    lifecycleStage: c.kind === 'Dealer' ? 'customer' : 'opportunity',
    isSupplier: false,
    isLead: false,
    isFavorite: i < 3,
    tags: [c.kind],
    customFields: {},
    partyCode: `C-${3100 + i}`,
    attributes: {
      team: [{ id: contact.id, name: contact.displayName, email: contact.email, phone: contact.directPhone, jobTitle: contact.title }],
      firstInteraction: { at: daysAgo(380 - i * 20), type: 'email', userId: c.owner },
      lastInteraction: { at: daysAgo(1 + i), type: INTERACTIONS[i], userId: c.owner },
      nextInteraction: i % 3 === 0 ? { at: daysFromNow(3 + i), type: 'meeting', userId: c.owner } : null,
      connectionStrength: STRENGTHS[i],
      strongestConnectionUserId: c.owner,
      nextDueTask: null,
      deals: cDeals.map((d) => ({ id: d.id, name: d.name, stage: d.stageId, status: d.status, amount: d.value, currency: 'EUR', closeDate: d.closeDate, ownerId: d.ownerId })),
    },
  }
}

const companies = CUSTOMERS.map((c, i) => company(c, i))

const handlers = [
  ['GET /api/companies', () => list(companies)],
  [/^GET \/api\/companies\/cmp_[a-z]+$/, ({ url }) => ({ data: companies.find((c) => url.pathname.endsWith(c.id)) })],
  ['GET /api/lists', () => list(lists)],
  ['GET /api/pipelines', () => list([pipeline])],
  [`GET /api/pipelines/${PIPELINE}`, () => ({ data: pipeline })],
  ['GET /api/pipeline-stages', () => list(stages)],
  ['GET /api/people', () => list(people)],
  ['GET /api/opportunities', () => list(deals)],
]

const restMouse = async (page) => page.mouse.move(1270, 790)

export default [
  appShot('weldcrm', 1, 'Dealer deals moving through the sales pipeline, from first call to won', `/weldcrm/pipeline/${PIPELINE}`, 'text=Rad & Tour: 2027 dealer terms', {
    mockRoutes: velvoort(handlers),
    steps: restMouse,
  }),
  appShot('weldcrm', 2, 'Every dealer contact in one table, with their company, title and phone', '/weldcrm/people', `text=${people[0].displayName}`, {
    mockRoutes: velvoort(handlers),
    steps: restMouse,
  }),
  appShot('weldcrm', 3, 'Dealers and fleet customers in one table, with their contact details, industry and status', '/weldcrm/companies', 'text=Rad & Tour GmbH', {
    mockRoutes: velvoort(handlers),
    steps: restMouse,
  }),
  // The object panel opens from the URL (`stack=<type>:<id>`, components/object-panel/stack-url.ts).
  appShot('weldcrm', 4, "A dealer's record open beside the list, with its owner, tags and company details", '/weldcrm/companies?stack=company:cmp_radtour', 'text=Greenline Logistics', {
    mockRoutes: velvoort(handlers),
    settle: 2500,
    steps: restMouse,
  }),
]
