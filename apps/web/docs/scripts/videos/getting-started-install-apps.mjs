/**
 * Support video: "How to install an app" (App Store).
 * Embedded in src/content/getting-started/install-apps.md.
 */
import { mockApi } from '../mock-api.mjs'

const TARGET = { code: 'welddesk', name: 'WeldDesk' }

function app(code, name, category, description, overview, installed) {
  return {
    code,
    name,
    description,
    overview,
    icon: code,
    category,
    provider: 'WeldSuite',
    verified: true,
    isInstalled: installed,
    features: [],
    version: '1.0.0',
    releasedAt: '2025-03-01T00:00:00.000Z',
    websiteUrl: null,
    documentationUrl: null,
    contactUrl: null,
  }
}

const catalog = [
  app('weldcrm', 'WeldCRM', 'Sales & CRM', 'Contacts, companies, leads and deals in one pipeline.', null, true),
  app('welddesk', 'WeldDesk', 'Customer support', 'Answer customer questions from one shared inbox with tickets, live chat and SLAs.', 'WeldDesk brings every customer conversation into one shared inbox. Turn emails and chat messages into tickets, assign them to your team, set response targets and keep customers up to date, without switching tools.', false),
  app('weldstash', 'WeldStash', 'Warehouse', 'Products, stock, pick lists and packing for your warehouse.', null, false),
  app('weldmail', 'WeldMail', 'Email', 'A shared business inbox with labels, templates and scheduling.', null, true),
  app('weldchat', 'WeldChat', 'Team chat', 'Channels, direct messages and calls for your team.', null, true),
  app('weldmeet', 'WeldMeet', 'Video meetings', 'Host video meetings with recording and transcripts.', null, false),
  app('weldflow', 'WeldFlow', 'Project management', 'Plan projects, track tasks and hit deadlines together.', null, true),
  app('weldcalendar', 'WeldCalendar', 'Calendar', 'Shared calendars, booking pages and reminders.', null, true),
  app('weldknow', 'WeldKnow', 'Knowledge base', 'Write and share internal docs and wikis.', null, false),
  app('welddrive', 'WeldDrive', 'File storage', 'Store, share and organise files for the whole workspace.', null, true),
  app('weldhost', 'WeldHost', 'Domains & hosting', 'Register domains and manage DNS records.', null, false),
  app('weldbooks', 'WeldBooks', 'Accounting', 'Invoices, bills and bookkeeping for your business.', null, false),
]

const installedCodes = () => catalog.filter((a) => a.isInstalled).map((a) => a.code)

function mockRoutes(page, env) {
  // Fresh state per recording.
  for (const a of catalog) a.isInstalled = !['welddesk', 'weldstash', 'weldmeet', 'weldknow', 'weldhost', 'weldbooks'].includes(a.code)

  return mockApi(page, new URL(env.platformBase).origin, [
    ['GET /api/appstore/can-manage-apps', () => ({ data: { canManage: true } })],
    ['GET /api/app-catalog', () => ({ data: catalog })],
    ['GET /api/app-catalog/categories', () => ({ data: ['Customers', 'Communication', 'Work', 'Storage', 'Finance'] })],
    ['GET /api/dashboard/installed-apps', () => ({ data: installedCodes() })],
    ['GET /api/user-apps/store', () => ({ data: [] })],
    ['GET /api/user-apps/installed', () => ({ data: [] })],
    [
      /^POST \/api\/app-catalog\/[^/]+\/install$/,
      ({ url }) => {
        const code = url.pathname.split('/')[3]
        const target = catalog.find((a) => a.code === code)
        if (target) target.isInstalled = true
        return { data: { appCode: code, installed: true } }
      },
    ],
  ])
}

async function run(d, page) {
  await d.caption('Click **+** in the left rail to open the App Store')
  await d.click(page.getByTestId('app-nav-appstore'))

  await d.caption('Click the app you want to add')
  await d.click(page.getByRole('link', { name: new RegExp(TARGET.name) }))
  await page.getByRole('heading', { name: TARGET.name, level: 1 }).waitFor({ state: 'visible' })
  await d.pause(900)

  await d.caption('Click **Install**')
  await d.click(page.getByRole('button', { name: 'Install', exact: true }).first())
  await page.getByRole('button', { name: 'Uninstall', exact: true }).first().waitFor({ state: 'visible' })

  await d.caption('The app now appears in the left rail')
  await d.moveTo(page.getByTestId(`app-nav-${TARGET.code}`))
  await d.pause(900)

  await d.caption('The App Store marks it as **Installed**')
  await d.click(page.getByRole('link', { name: 'Back to the App Store' }))
  await page.getByText('Installed', { exact: true }).first().waitFor({ state: 'visible' })
  await d.pause(1200)
}

export default {
  name: 'getting-started-install-apps',
  app: 'weldapps',
  url: (env) => `${env.platformBase}/preview/appstore`,
  readySelector: 'text=WeldStash',
  intro: { title: 'How to install an app', subtitle: 'Add apps to your workspace from the App Store' },
  outro: { title: "That's it", subtitle: 'More guides at help.weldsuite.eu' },
  mockRoutes,
  run,
}
