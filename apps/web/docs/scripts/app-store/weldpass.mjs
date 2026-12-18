// WeldPass's App Store images: Velvoort's shared vaults, a login opened (its
// password masked, as it opens) and the password health report. Data from
// `./company.mjs`.
//
// Vaults are encrypted on the server: lists carry titles, usernames and sites
// only, and a secret travels only when someone reveals it. Nothing secret is
// in these fixtures.
import { COMPANY, ME, TEAM } from './company.mjs'
import { appShot, minutesAgo, velvoort } from './shot.mjs'

/**
 * `d` days ago, during working hours (09:00-17:00 in the capture's Europe/Amsterdam time zone),
 * at a time that differs per `name`, so the Updated columns read like real use.
 */
const changed = (d, name) => {
  const at = new Date(Date.now() - d * 24 * 60 * 60_000)
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Amsterdam' }).format(at)
  const minute = 9 * 60 + ((name.length * 97 + name.codePointAt(0) * 13) % 480)
  const offset = new Intl.DateTimeFormat('en', { timeZone: 'Europe/Amsterdam', timeZoneName: 'shortOffset' })
    .formatToParts(at)
    .find((part) => part.type === 'timeZoneName')
    .value.replace('GMT', '')
  const sign = offset.startsWith('-') ? '-' : '+'
  const hours = String(Math.abs(Number.parseInt(offset || '0', 10))).padStart(2, '0')
  const local = `${day}T${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}:00${sign}${hours}:00`
  const when = new Date(local)
  return when.getTime() < Date.now() ? when.toISOString() : minutesAgo(25)
}

const vault = (id, kind, name, description, role, itemCount, memberCount, updated, createdBy = ME.id) => ({
  id,
  kind,
  ownerId: kind === 'personal' ? ME.id : null,
  name,
  description,
  createdBy,
  createdAt: changed(380, name),
  updatedAt: changed(updated, name),
  role,
  itemCount,
  memberCount,
})

const vaults = [
  vault('vlt_personal', 'personal', 'Personal', null, 'manager', 0, 1, 40),
  vault('vlt_engineering', 'shared', 'Engineering', 'Servers, databases, app stores and signing keys', 'manager', 5, 4, 0.2, 'usr_lukas'),
  vault('vlt_webshop', 'shared', 'Webshop', 'Payments, shipping and the shop admin', 'editor', 3, 6, 1, 'usr_ravi'),
  vault('vlt_finance', 'shared', 'Finance', 'Bank, payroll and the company cards', 'manager', 3, 3, 8, 'usr_femke'),
  vault('vlt_marketing', 'shared', 'Marketing', 'Social accounts, newsletter and design tools', 'editor', 3, 4, 2, 'usr_ines'),
  vault('vlt_office', 'shared', 'Shared', 'Wi-Fi, alarm and the workshop tools, for everyone', 'editor', 2, 14, 21, 'usr_noor'),
]

/** One list row: what the server sends for a list, nothing secret. */
const item = (id, vaultId, type, title, subtitle, host, updated, extra = {}) => ({
  id,
  vaultId,
  type,
  title,
  subtitle,
  url: host ? `https://${host}/` : null,
  host,
  hasTotp: false,
  hasPasskey: false,
  passwordChangedAt: type === 'login' ? changed(updated + 20, title) : null,
  version: 3,
  createdBy: ME.id,
  updatedBy: ME.id,
  createdAt: changed(updated + 120, title),
  updatedAt: changed(updated, title),
  templateId: null,
  ...extra,
})

const items = [
  item('pw_ride_store', 'vlt_engineering', 'login', 'App store accounts (Ride app)', 'apps@velvoort.eu', 'developer.velvoort.eu', 0.2, { hasTotp: true, hasPasskey: true, updatedBy: 'usr_lukas' }),
  item('pw_db', 'vlt_engineering', 'login', 'Webshop database (production)', 'webshop_app', 'db-prod.velvoort.eu', 3, { templateId: 'database', updatedBy: 'usr_ravi' }),
  item('pw_ci', 'vlt_engineering', 'login', 'Build server', 'deploy', 'ci.velvoort.eu', 11, { templateId: 'server', updatedBy: 'usr_lukas' }),
  item('pw_fw_key', 'vlt_engineering', 'note', 'Display firmware signing key', null, null, 46, { templateId: 'ssh_key', updatedBy: 'usr_lukas' }),
  item('pw_staging', 'vlt_engineering', 'login', 'Dealer portal (staging)', 'tomasz@velvoort.eu', 'staging.dealers.velvoort.eu', 6, { updatedBy: 'usr_tomasz' }),

  item('pw_shop_admin', 'vlt_webshop', 'login', 'Webshop admin', 'ops@velvoort.eu', 'admin.velvoort.eu', 1, { hasTotp: true, hasPasskey: true, updatedBy: 'usr_ravi' }),
  item('pw_payments', 'vlt_webshop', 'login', 'Payment provider dashboard', 'finance@velvoort.eu', 'payments.velvoort.eu', 9, { hasTotp: true, updatedBy: 'usr_femke' }),
  item('pw_payments_api', 'vlt_webshop', 'note', 'Payment API key (live)', null, null, 9, { templateId: 'api_key', updatedBy: 'usr_ravi' }),

  item('pw_bank', 'vlt_finance', 'note', 'Business account', null, null, 30, { templateId: 'bank_account', updatedBy: 'usr_femke' }),
  item('pw_card_sanne', 'vlt_finance', 'card', 'Company card, Sanne', '•••• 7302', null, 64, { updatedBy: 'usr_femke' }),
  item('pw_payroll', 'vlt_finance', 'login', 'Payroll provider', 'femke@velvoort.eu', 'payroll.velvoort.eu', 8, { hasTotp: true, updatedBy: 'usr_femke' }),

  item('pw_social', 'vlt_marketing', 'login', 'Instagram, @velvoortcycles', 'marketing@velvoort.eu', 'instagram.com', 2, { hasTotp: true, updatedBy: 'usr_ines' }),
  item('pw_youtube', 'vlt_marketing', 'login', 'Video channel', 'marketing@velvoort.eu', 'video.velvoort.eu', 15, { updatedBy: 'usr_ines' }),
  item('pw_photos', 'vlt_marketing', 'login', 'Photo library', 'studio@velvoort.eu', 'photos.velvoort.eu', 27, { updatedBy: 'usr_chloe' }),

  item('pw_wifi', 'vlt_office', 'note', 'Wi-Fi, Kanaalweg workshop', null, null, 21, { templateId: 'wifi', updatedBy: 'usr_noor' }),
  item('pw_alarm', 'vlt_office', 'note', 'Alarm code, front door', null, null, 140, { updatedBy: 'usr_noor' }),

]

// ---------------------------------------------------------------------------
// Password health: weak, reused and old logins (verdicts only, no secrets)
// ---------------------------------------------------------------------------

const flagged = (base, issues, reuseCount = 1) => ({ ...items.find((i) => i.id === base), issues, reuseCount })
const extra = (id, vaultId, title, subtitle, host, updated, issues, reuseCount = 1) => ({ ...item(id, vaultId, 'login', title, subtitle, host, updated), issues, reuseCount })

const healthItems = [
  extra('pw_router', 'vlt_office', 'Workshop router', 'admin', 'router.velvoort.lan', 400, ['weak', 'old']),
  extra('pw_label_printer', 'vlt_office', 'Label printer', 'admin', 'printer.velvoort.lan', 260, ['weak', 'reused', 'old'], 3),
  extra('pw_test_bench', 'vlt_engineering', 'Motor test bench', 'technician', 'bench.velvoort.lan', 220, ['reused', 'old'], 3),
  extra('pw_parts', 'vlt_webshop', 'Parts supplier portal', 'orders@velvoort.eu', 'parts.velvoort.eu', 30, ['reused'], 3),
  flagged('pw_photos', ['weak']),
  extra('pw_newsletter', 'vlt_marketing', 'Newsletter archive', 'marketing@velvoort.eu', 'news.velvoort.eu', 410, ['old']),
  flagged('pw_staging', ['reused'], 2),
  extra('pw_old_shop', 'vlt_webshop', 'Old webshop (read only)', 'ops@velvoort.eu', 'old.velvoort.eu', 520, ['reused', 'old'], 2),
  extra('pw_dealer_demo', 'vlt_marketing', 'Dealer days demo account', 'demo@velvoort.eu', 'dealers.velvoort.eu', 190, ['weak', 'old']),
]

const health = {
  checked: 42,
  healthy: 42 - healthItems.length,
  weak: healthItems.filter((i) => i.issues.includes('weak')).length,
  reused: healthItems.filter((i) => i.issues.includes('reused')).length,
  old: healthItems.filter((i) => i.issues.includes('old')).length,
  items: healthItems,
}

const handlers = [
  ['GET /api/weldpass/vaults', () => ({ data: vaults })],
  [
    'GET /api/weldpass/items',
    ({ url }) => {
      const vaultId = url.searchParams.get('vaultId')
      return { data: vaultId ? items.filter((i) => i.vaultId === vaultId) : items }
    },
  ],
  ['GET /api/weldpass/templates', () => ({ data: [] })],
  ['GET /api/weldpass/password-health', () => ({ data: health })],
  // The 2FA code the opened login shows: made up, and gone again in half a minute.
  [
    /^POST \/api\/weldpass\/vaults\/[^/]+\/items\/[^/]+\/totp$/,
    () => ({ data: { code: '418207', period: 30, expiresAt: new Date(Date.now() + 23_000).toISOString() } }),
  ],
]

const restMouse = async (page) => page.mouse.move(page.viewportSize().width - 10, page.viewportSize().height - 10)

export default [
  appShot('weldpass', 1, "Velvoort's shared logins, keys and cards in one list, across the Engineering, Webshop, Finance and Marketing vaults", '/weldpass', 'text=Webshop database (production)', {
    mockRoutes: velvoort(handlers),
    steps: restMouse,
  }),
  appShot('weldpass', 2, 'The webshop admin login opened: username, a masked password, a one-time code and the site it belongs to', '/weldpass?item=pw_shop_admin', 'role=dialog >> text=Webshop admin', {
    mockRoutes: velvoort(handlers),
    steps: async (page) => {
      await page.getByRole('button', { name: 'Show code' }).click()
      await page.getByText('418').first().waitFor()
      await restMouse(page)
    },
  }),
  appShot('weldpass', 3, 'Password health: the logins with a weak, reused or old password, worst first', '/weldpass/health', 'text=Workshop router', {
    mockRoutes: velvoort(handlers),
    steps: async (page) => {
      await page.mouse.click(299, 29)
      await page.waitForTimeout(800)
      await restMouse(page)
    },
  }),
]

export { COMPANY, TEAM }
