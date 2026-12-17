// WeldHost's App Store images: Velvoort's domains, the DNS records of
// velvoort.eu (the webshop, WeldMail's mail records, the Ride app's API) and a
// search for a new domain. Data from `./company.mjs`.
import { COMPANY, REFERENCES, TEAM } from './company.mjs'
import { appShot, daysAgo, daysFromNow, hoursAgo, velvoort } from './shot.mjs'

const NAMESERVERS = ['ns1.weldhost.eu', 'ns2.weldhost.eu']
const WORKSPACE_ID = 'ws_velvoort'

/** A domain in the `Domain` shape (the list and the detail answer the same). */
function domain(id, fullDomain, { registeredDaysAgo, expiresInDays, ...overrides }) {
  const dot = fullDomain.indexOf('.')
  return {
    id,
    name: fullDomain.slice(0, dot),
    tld: fullDomain.slice(dot + 1),
    fullDomain,
    status: 'active',
    registrationStatus: 'registered',
    registrar: 'WeldHost',
    externalRegistrarId: null,
    registrarStatus: null,
    registrarSyncedAt: hoursAgo(3),
    workflowUrl: null,
    rtrRegistrantHandle: null,
    rtrProcessId: null,
    registeredAt: daysAgo(registeredDaysAgo),
    expiresAt: daysFromNow(expiresInDays),
    renewedAt: null,
    nameservers: NAMESERVERS,
    customNameservers: false,
    nameserverVerified: true,
    nameserverVerificationPending: false,
    autoRenew: true,
    privacyProtection: true,
    locked: true,
    sslEnabled: true,
    emailForwardingEnabled: false,
    authCode: null,
    authCodeExpiresAt: null,
    registrantContact: null,
    adminContact: null,
    techContact: null,
    billingContact: null,
    notes: null,
    metadata: null,
    workspaceId: WORKSPACE_ID,
    createdAt: daysAgo(Math.min(registeredDaysAgo, 700)),
    updatedAt: daysAgo(4),
    ...overrides,
  }
}

const [EU, NL, DE, CARGO, RIDE] = REFERENCES.domains

const MAIN = domain('dom_velvoort_eu', EU, { registeredDaysAgo: 2950, expiresInDays: 214 })
const DOMAINS = [
  MAIN,
  domain('dom_velvoort_nl', NL, { registeredDaysAgo: 3010, expiresInDays: 187 }),
  domain('dom_velvoort_de', DE, { registeredDaysAgo: 1420, expiresInDays: 96 }),
  domain('dom_velvoortcargo_eu', CARGO, { registeredDaysAgo: 41, expiresInDays: 324 }),
  domain('dom_velvoort_be', 'velvoort.be', { registeredDaysAgo: 1050, expiresInDays: 58 }),
  domain('dom_velvoort_fr', 'velvoort.fr', { registeredDaysAgo: 760, expiresInDays: 129, autoRenew: false }),
  domain('dom_velvoort_dk', 'velvoort.dk', { registeredDaysAgo: 610, expiresInDays: 248 }),
  domain('dom_velvoortbikes_com', 'velvoortbikes.com', {
    registeredDaysAgo: 2200,
    expiresInDays: 302,
    registrar: 'External',
    customNameservers: true,
    nameservers: ['ns1.weldhost.eu', 'ns2.weldhost.eu'],
  }),
  domain('dom_ridevelvoort_app', 'ridevelvoort.app', { registeredDaysAgo: 330, expiresInDays: 35 }),
  domain('dom_velvoort_shop', 'velvoort.shop', {
    registeredDaysAgo: 0.1,
    expiresInDays: 365,
    status: 'pending',
    registrationStatus: 'pending',
    nameserverVerified: false,
    nameserverVerificationPending: true,
  }),
]

const zone = {
  id: `zone_${MAIN.id}`,
  domainId: MAIN.id,
  name: MAIN.fullDomain,
  status: 'active',
  provider: 'hetzner',
  externalZoneId: MAIN.fullDomain,
  externalNameservers: NAMESERVERS,
  syncedAt: hoursAgo(1),
  syncError: null,
  dnssecEnabled: true,
  defaultTtl: 3600,
  recordCount: 0,
  metadata: null,
  createdAt: daysAgo(700),
  updatedAt: hoursAgo(1),
}

function record(id, type, name, value, { ttl = 3600, priority = null, lock = null, comment = null } = {}) {
  return {
    id,
    zoneId: zone.id,
    externalRecordId: null,
    type,
    name,
    value,
    ttl,
    priority,
    weight: null,
    port: null,
    caaFlag: null,
    caaTag: null,
    status: 'active',
    syncedAt: hoursAgo(1),
    syncError: null,
    comment,
    metadata: lock ? { locks: [{ source: 'weldmail', reason: lock, lockedAt: daysAgo(300) }] } : null,
  }
}

// Documentation addresses (RFC 5737 / 3849) for the servers; the mail records are WeldMail's.
const records = [
  record('rec_a', 'A', '@', '198.51.100.24', { ttl: 300, comment: 'Webshop' }),
  record('rec_aaaa', 'AAAA', '@', '2001:db8:4a7::24', { ttl: 300 }),
  record('rec_www', 'CNAME', 'www', EU, { ttl: 300 }),
  record('rec_shop', 'CNAME', 'shop', `${EU}`, { ttl: 300 }),
  record('rec_ride', 'A', 'ride', '198.51.100.61', { ttl: 300, comment: 'Ride app API' }),
  record('rec_dealers', 'CNAME', 'dealers', 'portal.velvoort.eu', { ttl: 300 }),
  record('rec_mx1', 'MX', '@', 'mx1.weldsuite.eu', { priority: 10, lock: 'MX record managed by WeldMail' }),
  record('rec_mx2', 'MX', '@', 'mx2.weldsuite.eu', { priority: 20, lock: 'MX record managed by WeldMail' }),
  record('rec_spf', 'TXT', '@', 'v=spf1 include:_spf.weldsuite.eu ~all', { lock: 'SPF record managed by WeldMail' }),
  record('rec_dkim', 'TXT', 'weld._domainkey', 'v=DKIM1; k=rsa; p=MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAv3x…', { lock: 'DKIM record managed by WeldMail' }),
  record('rec_dmarc', 'TXT', '_dmarc', `v=DMARC1; p=quarantine; rua=mailto:dmarc@${EU}`, { lock: 'DMARC record managed by WeldMail' }),
  record('rec_caa', 'CAA', '@', '0 issue "letsencrypt.org"'),
]

// ---------------------------------------------------------------------------
// Connecting velvoort.at, registered elsewhere by the Austrian importer
// ---------------------------------------------------------------------------

const AT = 'velvoort.at'
const added = domain('dom_velvoort_at', AT, {
  registeredDaysAgo: 0,
  expiresInDays: 412,
  status: 'pending',
  registrar: 'External',
  customNameservers: true,
  nameserverVerified: false,
  nameserverVerificationPending: true,
  nameservers: [],
})
const verification = { name: `_weldhost-verify.${AT}`, type: 'TXT', value: 'weldhost-verify=3c91e0a7f25b4d18' }
const scanned = [
  { type: 'A', name: AT, value: '203.0.113.40', ttl: 3600 },
  { type: 'AAAA', name: AT, value: '2001:db8:40::1', ttl: 3600 },
  { type: 'CNAME', name: `www.${AT}`, value: AT, ttl: 3600 },
  { type: 'CNAME', name: `b2b.${AT}`, value: `dealers.${EU}`, ttl: 3600 },
  { type: 'MX', name: AT, value: 'mx1.weldsuite.eu', ttl: 3600, priority: 10 },
  { type: 'MX', name: AT, value: 'mx2.weldsuite.eu', ttl: 3600, priority: 20 },
  { type: 'TXT', name: AT, value: 'v=spf1 include:_spf.weldsuite.eu ~all', ttl: 3600 },
  { type: 'TXT', name: `_dmarc.${AT}`, value: `v=DMARC1; p=none; rua=mailto:dmarc@${EU}`, ttl: 3600 },
]

let connected = false

const domainsHandler = () => ({
  domains: connected ? [...DOMAINS, added] : DOMAINS,
  pagination: { page: 1, pageSize: 25, total: DOMAINS.length, totalPages: 1 },
  stats: {
    total: DOMAINS.length,
    active: DOMAINS.filter((d) => d.status === 'active').length,
    pending: DOMAINS.filter((d) => d.status === 'pending').length,
    expired: 0,
  },
})

const handlers = [
  ['GET /api/domains', domainsHandler],
  [/^GET \/api\/domains\/[^/]+$/, ({ url }) => ({ data: DOMAINS.find((d) => url.pathname.endsWith(d.id)) ?? MAIN })],
  [
    /^POST \/api\/domains\/[^/]+\/refresh-zone-status$/,
    () => ({ data: { zoneStatus: 'active', domainStatus: 'active', providerStatus: 'active' } }),
  ],
  [
    'POST /api/domains/external',
    () => {
      connected = true
      return { data: { ...added, verificationRecord: verification } }
    },
  ],
  [
    `POST /api/domains/${added.id}/verify-ownership`,
    () => ({
      data: {
        ...added,
        nameservers: NAMESERVERS,
        dnsZone: { id: `zone_${added.id}`, externalZoneId: `ext_${added.id}`, externalNameservers: NAMESERVERS },
      },
    }),
  ],
  [`POST /api/dns-records/by-domain/${added.id}/scan`, () => ({ data: { records: scanned } })],
  [`GET /api/dns-zones/by-domain/${MAIN.id}`, () => ({ data: { ...zone, recordCount: records.length } })],
  [
    `GET /api/dns-records/by-domain/${MAIN.id}`,
    () => ({ data: { records, zone: { id: zone.id, syncedAt: zone.syncedAt, syncError: null } } }),
  ],
]

const restMouse = async (page) => page.mouse.move(page.viewportSize().width - 10, page.viewportSize().height - 10)

export default [
  appShot('weldhost', 1, "Velvoort's domains in one list, with their registrar, renewal date and status", '/weldhost/domains', `text=${CARGO}`, {
    mockRoutes: velvoort(handlers),
    steps: restMouse,
  }),
  appShot('weldhost', 2, "The DNS records of velvoort.eu: the webshop's addresses, WeldMail's MX, SPF, DKIM and DMARC records, and the Ride app's API", `/weldhost/domains/${MAIN.id}`, 'text=198.51.100.24', {
    mockRoutes: velvoort(handlers),
    steps: async (page) => {
      // Fold the module sidebar away, so the records table gets the room.
      await page.mouse.click(299, 29)
      await page.waitForTimeout(800)
      await restMouse(page)
    },
  }),
  appShot('weldhost', 3, 'Connecting velvoort.at, registered elsewhere: after the ownership check, WeldHost finds its DNS records to copy over', '/weldhost/domains', `text=${CARGO}`, {
    mockRoutes: (page, env) => {
      connected = false
      return velvoort(handlers)(page, env)
    },
    steps: async (page) => {
      await page.getByRole('button', { name: 'Add External Domain' }).click()
      await page.getByPlaceholder('example.com').fill(AT)
      await page.getByRole('button', { name: 'Continue' }).click()
      await page.getByText('Add this TXT record').first().waitFor()
      await page.getByRole('button', { name: 'Verify ownership' }).click()
      await page.getByText('Existing DNS Records').first().waitFor()
      await page.mouse.move(640, 400)
      await page.getByText('Domain ownership verified').waitFor({ state: 'hidden', timeout: 15_000 }).catch(() => {})
      await restMouse(page)
    },
  }),
]

export { COMPANY, TEAM, RIDE }
