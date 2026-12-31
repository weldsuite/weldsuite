// WeldPass: the Passwords page (weldpass/index.md), an opened login (weldpass/passwords.md),
// the Vaults page (weldpass/vaults.md) and the health report (weldpass/password-health.md).
//
// Vaults are encrypted on the server, not in the browser: lists carry titles, usernames and
// sites only, and a secret travels only when someone reveals it. So the list screens need no
// key or unlock step, and the opened item below shows its password masked, as it opens.
import { fixtures, minutesAgo, moduleShot } from './shot.mjs'

const ME = 'user_alex'

/**
 * `d` days ago, during working hours (09:00-17:00 in the capture's Europe/Amsterdam time zone),
 * at a time that differs per `name`, so the Updated columns read like real use.
 */
const changed = (d, name) => {
  const at = new Date(Date.now() - d * 24 * 60 * 60_000)
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Amsterdam' }).format(at)
  const minute = 9 * 60 + ((name.length * 97 + name.charCodeAt(0) * 13) % 480)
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

const vault = (id, kind, name, description, role, itemCount, memberCount, updated) => ({
  id,
  kind,
  ownerId: kind === 'personal' ? ME : null,
  name,
  description,
  createdBy: ME,
  createdAt: changed(300, name),
  updatedAt: changed(updated, name),
  role,
  itemCount,
  memberCount,
})

export const vaults = [
  vault('vlt_personal', 'personal', 'Personal', null, 'manager', 3, 1, 4),
  vault('vlt_engineering', 'shared', 'Engineering', 'Servers, databases and deploy accounts', 'manager', 4, 6, 1),
  vault('vlt_finance', 'shared', 'Finance', 'Bank, payroll and the company card', 'editor', 3, 3, 9),
  vault('vlt_marketing', 'shared', 'Marketing', 'Social accounts and design tools', 'editor', 3, 5, 2),
  vault('vlt_office', 'shared', 'Office', 'Wi-Fi, printer and building access', 'viewer', 2, 14, 30),
]


/** One list row: what the server sends for a list, nothing secret. */
export const item = (id, vaultId, type, [title, subtitle], host, updated, extra = {}) => ({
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
  createdBy: ME,
  updatedBy: ME,
  createdAt: changed(updated + 120, title),
  updatedAt: changed(updated, title),
  templateId: null,
  ...extra,
})

export const items = [
  item('pw_mail', 'vlt_personal', 'login', ['Webmail', 'alex@acme.example'], 'mail.acme.example', 4, { hasTotp: true }),
  item('pw_travel', 'vlt_personal', 'login', ['Rail travel account', 'alex.morgan'], 'tickets.railway.example', 21),
  item('pw_passport', 'vlt_personal', 'note', ['Passport', null], null, 60, { templateId: 'identity_document' }),

  item('pw_cloud', 'vlt_engineering', 'login', ['Cloud console', 'ops@acme.example'], 'console.cloudhost.example', 1, { hasTotp: true, hasPasskey: true }),
  item('pw_db', 'vlt_engineering', 'login', ['Production database', 'app_admin'], 'db.acme.example', 6, { templateId: 'database' }),
  item('pw_server', 'vlt_engineering', 'login', ['Build server', 'deploy'], 'build.acme.example', 12, { templateId: 'server' }),
  item('pw_registrar', 'vlt_engineering', 'login', ['Domain registrar', 'it@acme.example'], 'registrar.example', 33, { hasTotp: true }),

  item('pw_bank', 'vlt_finance', 'login', ['Business banking', 'acme-studio'], 'business.bank.example', 9, { hasTotp: true }),
  item('pw_payroll', 'vlt_finance', 'login', ['Payroll portal', 'finance@acme.example'], 'payroll.example.net', 15),
  item('pw_card', 'vlt_finance', 'card', ['Company card', '•••• 4417'], null, 45),

  item('pw_social', 'vlt_marketing', 'login', ['Social scheduler', 'marketing@acme.example'], 'app.postplanner.example', 2, { hasTotp: true }),
  item('pw_photos', 'vlt_marketing', 'login', ['Stock photo library', 'design@acme.example'], 'pixelstock.example.org', 18),
  item('pw_design', 'vlt_marketing', 'login', ['Design tool', 'design@acme.example'], 'canvasly.example.com', 26),

  item('pw_wifi', 'vlt_office', 'note', ['Office Wi-Fi', null], null, 30, { templateId: 'wifi' }),
  item('pw_printer', 'vlt_office', 'login', ['Printer admin', 'admin'], 'printer.office.acme.example', 90, { templateId: 'server' }),
]

/** The health report, with the leak check switched on. */
const flagged = [
  { id: 'pw_payroll', issues: ['leaked', 'weak'], reuseCount: 1, leakCount: 52_000 },
  { id: 'pw_photos', issues: ['leaked'], reuseCount: 1, leakCount: 14 },
  { id: 'pw_printer', issues: ['weak'], reuseCount: 1 },
  { id: 'pw_travel', issues: ['reused'], reuseCount: 2 },
  { id: 'pw_design', issues: ['reused'], reuseCount: 2 },
]
const health = {
  checked: 12,
  healthy: 7,
  weak: 2,
  reused: 2,
  old: 0,
  leaked: 2,
  leakCheck: 'on',
  items: flagged.map((flag) => ({ ...items.find((i) => i.id === flag.id), ...flag })),
}

const mockRoutes = fixtures([
  ['GET /api/weldpass/vaults', () => ({ data: vaults })],
  [
    'GET /api/weldpass/items',
    ({ url }) => {
      const vaultId = url.searchParams.get('vaultId')
      return { data: vaultId ? items.filter((i) => i.vaultId === vaultId) : items }
    },
  ],
  ['GET /api/weldpass/password-health', () => ({ data: health })],
  ['GET /api/weldpass/templates', () => ({ data: [] })],
])

export default [
  moduleShot('weldpass-passwords.png', '/weldpass', 'text=Production database', { mockRoutes }),
  moduleShot('weldpass-item.png', '/weldpass?item=pw_cloud', 'role=dialog >> text=Cloud console', { mockRoutes }),
  moduleShot('weldpass-vaults.png', '/weldpass/vaults', 'text=Servers, databases and deploy accounts', { mockRoutes }),
  moduleShot('weldpass-health.png', '/weldpass/health', 'text=Payroll portal', { mockRoutes }),
]
