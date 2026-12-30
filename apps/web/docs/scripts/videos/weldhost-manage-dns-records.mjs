/**
 * Support video: "How to add a DNS record" (WeldHost).
 * Embedded in src/content/weldhost/manage-dns-records.md.
 */
import { mockApi } from '../mock-api.mjs'
import { domain, zoneFor, dnsRecord } from './weldhost-fixtures.mjs'

const MAIN = domain('dom_example', 'example', 'com')
const DOMAINS = [
  MAIN,
  domain('dom_northfield', 'northfield-studio', 'example'),
  domain('dom_brightwave', 'brightwave', 'example', { registrar: 'Namecheap' }),
]
const ZONE = zoneFor(MAIN)

const RECORD = { type: 'CNAME', name: 'www', value: 'example.com' }

function initialRecords() {
  const z = ZONE.id
  return [
    dnsRecord(z, 'rec_a', 'A', '@', '203.0.113.10'),
    dnsRecord(z, 'rec_spf', 'TXT', '@', 'v=spf1 include:_spf.mx.example.net ~all', { lock: 'SPF record managed by WeldMail' }),
    dnsRecord(z, 'rec_mx1', 'MX', '@', 'route1.mx.example.net', { priority: 10, lock: 'MX record managed by WeldMail' }),
    dnsRecord(z, 'rec_mx2', 'MX', '@', 'route2.mx.example.net', { priority: 20, lock: 'MX record managed by WeldMail' }),
    dnsRecord(z, 'rec_dmarc', 'TXT', '_dmarc', 'v=DMARC1; p=none; rua=mailto:dmarc@example.com', { lock: 'DMARC record managed by WeldMail' }),
    dnsRecord(z, 'rec_verify', 'TXT', '@', 'site-verification=abc123xyz'),
  ]
}

function mockRoutes(page, env) {
  const records = initialRecords()
  const zoneMeta = () => ({ id: ZONE.id, syncedAt: ZONE.syncedAt, syncError: null })

  return mockApi(page, new URL(env.platformBase).origin, [
    [
      'GET /api/domains',
      () => ({
        domains: DOMAINS,
        pagination: { page: 1, pageSize: 10, total: DOMAINS.length, totalPages: 1 },
        stats: { total: DOMAINS.length, active: DOMAINS.length, pending: 0, expired: 0 },
      }),
    ],
    [/^GET \/api\/domains\/[^/]+$/, ({ url }) => ({ data: DOMAINS.find((d) => url.pathname.endsWith(d.id)) ?? MAIN })],
    [
      /^POST \/api\/domains\/[^/]+\/refresh-zone-status$/,
      () => ({ data: { zoneStatus: 'active', domainStatus: 'active', providerStatus: 'active' } }),
    ],
    ['GET /api/dns-zones/by-domain/dom_example', () => ({ data: { ...ZONE, recordCount: records.length } })],
    ['GET /api/dns-records/by-domain/dom_example', () => ({ data: { records, zone: zoneMeta() } })],
    [
      'POST /api/dns-records/by-domain/dom_example',
      ({ json }) => {
        records.push(
          dnsRecord(ZONE.id, `rec_${records.length + 1}`, json.type, json.name, json.value, {
            ttl: json.ttl ?? 3600,
            priority: json.priority ?? null,
          }),
        )
        return { data: { records } }
      },
    ],
  ])
}

async function run(d, page) {
  await d.caption('Click your domain')
  await d.click(page.getByText(MAIN.fullDomain, { exact: true }).first(), { spot: true })
  await page.getByRole('button', { name: 'Add record' }).waitFor({ state: 'visible' })

  await d.caption('Click **Expand** for more room')
  await d.click(page.getByRole('button', { name: 'Expand' }))

  await d.caption('Click **Add record**')
  await d.click(page.getByRole('button', { name: 'Add record' }))
  await page.getByText('New record', { exact: false }).first().waitFor({ state: 'visible' })

  await d.caption('Choose the record type')
  await d.click(page.getByRole('combobox').first())
  await d.click(page.getByRole('option', { name: RECORD.type, exact: true }))

  await d.caption('Enter the name, here **www**')
  await d.type(page.getByLabel('Name', { exact: false }).first(), RECORD.name)

  await d.caption(`Enter the value, here **${RECORD.value}**`)
  await d.type(page.getByLabel('Value', { exact: false }).first(), RECORD.value)

  await d.caption('Click **Add record** to save it')
  await d.click(page.getByRole('button', { name: 'Add record' }).last())
  const added = page.getByText('www', { exact: true }).first()
  await added.waitFor({ state: 'visible' })

  await d.caption('The new record is now in the list')
  await d.moveTo(added)
  await d.pause(1200)
}

export default {
  name: 'weldhost-manage-dns-records',
  app: 'weldhost',
  url: (env) => `${env.platformBase}/preview/weldhost/domains`,
  readySelector: `text=${MAIN.fullDomain}`,
  intro: { title: 'How to add a DNS record', subtitle: 'Point a name at a server, alias or service' },
  outro: { title: "That's it", subtitle: 'More guides at help.weldsuite.eu' },
  mockRoutes,
  run,
}
