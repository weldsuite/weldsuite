/**
 * Support video: "How to connect an external domain" (WeldHost).
 * Embedded in src/content/weldhost/connect-external-domain.md.
 *
 * Registrar-side steps (adding the TXT record, changing nameservers) happen in
 * another company's UI and are not shown or faked: the video ends on the
 * nameserver values WeldHost tells you to set there.
 */
import { mockApi } from '../mock-api.mjs'
import { domain, NAMESERVERS } from './weldhost-fixtures.mjs'

const NEW_DOMAIN = { name: 'example', tld: 'org', registrar: 'Namecheap' }
const FULL = `${NEW_DOMAIN.name}.${NEW_DOMAIN.tld}`

const EXISTING = [
  domain('dom_example', 'example', 'com'),
  domain('dom_brightwave', 'brightwave', 'example', { registrar: 'Namecheap' }),
]

const VERIFICATION = { name: `_weldhost-verify.${FULL}`, type: 'TXT', value: 'weldhost-verify=8f3a1c72d94b40e6' }

const SCANNED = [
  { type: 'A', name: FULL, value: '198.51.100.24', ttl: 3600 },
  { type: 'CNAME', name: `www.${FULL}`, value: FULL, ttl: 3600 },
  { type: 'MX', name: FULL, value: 'mail.example.org', ttl: 3600, priority: 10 },
  { type: 'TXT', name: FULL, value: 'v=spf1 include:_spf.mail.example.net ~all', ttl: 3600 },
]

function mockRoutes(page, env) {
  const added = domain('dom_external', NEW_DOMAIN.name, NEW_DOMAIN.tld, {
    status: 'pending',
    registrar: NEW_DOMAIN.registrar,
    nameserverVerified: false,
    nameserverVerificationPending: true,
    nameservers: [],
  })
  let domains = [...EXISTING]

  return mockApi(page, new URL(env.platformBase).origin, [
    [
      'GET /api/domains',
      () => ({
        domains,
        pagination: { page: 1, pageSize: 10, total: domains.length, totalPages: 1 },
        stats: { total: domains.length, active: domains.length, pending: 0, expired: 0 },
      }),
    ],
    [
      'POST /api/domains/external',
      () => {
        domains = [...EXISTING, added]
        return { data: { ...added, verificationRecord: VERIFICATION } }
      },
    ],
    [
      'POST /api/domains/dom_external/verify-ownership',
      () => ({
        data: {
          ...added,
          status: 'pending',
          nameservers: NAMESERVERS,
          dnsZone: { id: 'zone_dom_external', externalZoneId: 'cf_dom_external', externalNameservers: NAMESERVERS },
        },
      }),
    ],
    ['POST /api/dns-records/by-domain/dom_external/scan', () => ({ data: { records: SCANNED } })],
    [
      'POST /api/dns-records/by-domain/dom_external/import',
      ({ json }) => ({ data: { imported: json?.records?.length ?? 0, skipped: 0, failed: [] } }),
    ],
  ])
}

async function run(d, page) {
  await d.caption('Click **Add external domain** at the top right')
  await d.click(page.getByRole('button', { name: 'Add external domain' }))
  const name = page.getByPlaceholder('example.com')
  await name.waitFor({ state: 'visible' })

  await d.caption('Enter the domain name')
  await d.type(name, FULL)

  await d.caption('Enter where it is registered, if you want')
  await d.type(page.getByPlaceholder(/GoDaddy/), NEW_DOMAIN.registrar)

  await d.caption('Click **Continue**')
  await d.click(page.getByRole('button', { name: 'Continue' }))
  const record = page.getByText('Add this TXT record').first()
  await record.waitFor({ state: 'visible' })

  await d.caption('Add this TXT record at your current DNS provider')
  await d.moveTo(record)
  await d.pause(1600)

  await d.caption('Click **Verify ownership**')
  await d.click(page.getByRole('button', { name: 'Verify ownership' }))
  const existing = page.getByText('Existing DNS records').first()
  await existing.waitFor({ state: 'visible' })

  await d.caption('Select the DNS records to copy to WeldHost')
  await d.moveTo(existing)
  await d.pause(1200)

  await d.caption('Click **Import 4 records**')
  await d.click(page.getByRole('button', { name: 'Import 4 records' }))
  const nameservers = page.getByText('WeldHost nameservers').first()
  await nameservers.waitFor({ state: 'visible' })

  await d.caption('Set these nameservers at your registrar')
  await d.moveTo(nameservers)
  await d.pause(2200)
}

export default {
  name: 'weldhost-connect-external-domain',
  app: 'weldhost',
  url: (env) => `${env.platformBase}/preview/weldhost/domains`,
  readySelector: 'text=example.com',
  intro: { title: 'How to connect an external domain', subtitle: 'Manage a domain registered elsewhere in WeldHost' },
  outro: { title: "That's it", subtitle: 'More guides at help.weldsuite.eu' },
  mockRoutes,
  run,
}
