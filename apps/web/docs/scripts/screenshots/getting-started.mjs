// Getting started: the workspace layout and the App Store (getting-started/workspace-layout.md, install-apps.md).
import { daysAgo, fixtures, list, moduleShot } from './shot.mjs'

// --- The App Store (also used by ./weldapps.mjs) ---------------------------------

function app(code, name, category, description, installed) {
  return {
    code,
    name,
    description,
    overview: null,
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

// The built-in apps, in the App Store's five groups. Descriptions stay within what weldsuite.eu offers.
export const catalog = [
  app('weldcrm', 'WeldCRM', 'Sales & CRM', 'Companies, people, leads and deals in one pipeline.', true),
  app('welddesk', 'WeldDesk', 'Customer support', 'Answer customers from one shared inbox with tickets, live chat and SLAs.', true),
  app('weldforms', 'WeldForms', 'Marketing', 'Forms and surveys you share by link or embed on your website.', false),
  app('weldmail', 'WeldMail', 'Email', 'Your business email with shared inboxes, labels, templates and rules.', true),
  app('weldchat', 'WeldChat', 'Team chat', 'Channels, direct messages and huddles for your team.', true),
  app('weldmeet', 'WeldMeet', 'Video meetings', 'Video meetings in the browser, with screen sharing and chat.', false),
  app('weldflow', 'WeldFlow', 'Project management', 'Plan projects, track tasks and hit deadlines together.', true),
  app('weldcalendar', 'WeldCalendar', 'Calendar', 'Shared calendars, booking pages and reminders.', true),
  app('weldknow', 'WeldKnow', 'Knowledge base', 'Write and share internal docs and wikis.', false),
  app('weldsign', 'WeldSign', 'Documents', 'Send documents for electronic signature and track who signed.', false),
  app('welddrive', 'WeldDrive', 'File storage', 'Store, share and organise files for the whole workspace.', true),
  app('weldhost', 'WeldHost', 'Domains & DNS', 'Connect your domains and manage their DNS records.', false),
  app('weldbooks', 'WeldBooks', 'Accounting', 'Invoices, bills, bank reconciliation and VAT returns.', false),
]

const installedCodes = () => catalog.filter((a) => a.isInstalled).map((a) => a.code)

/** The App Store's API calls; `userApps` answers the WeldApps sections (`GET /api/user-apps/store`). */
export const appStoreHandlers = (userApps = []) => [
  ['GET /api/appstore/can-manage-apps', () => ({ data: { canManage: true } })],
  ['GET /api/app-catalog', () => ({ data: catalog })],
  ['GET /api/app-catalog/categories', () => ({ data: ['Customers', 'Communication', 'Work', 'Storage', 'Finance'] })],
  ['GET /api/app-catalog/beta', () => ({ data: [] })],
  ['GET /api/dashboard/installed-apps', () => ({ data: installedCodes() })],
  ['GET /api/user-apps/store', () => ({ data: userApps })],
  // Installed WeldApps get their own icon in the app rail.
  ['GET /api/user-apps/installed', () => ({
    data: userApps
      .filter((app) => app.isInstalled)
      .map((app) => ({ appCode: app.code, userAppId: app.id, grantedScopes: app.requestedScopes, app })),
  })],
]

// --- A module page for the layout: WeldCRM's people ---------------------------------

function person(n, first, last, email, title, phone, days, status = 'active') {
  const displayName = `${first} ${last}`
  return {
    id: `per_${n}`,
    version: 1,
    createdAt: daysAgo(days),
    updatedAt: daysAgo(days),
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
    ownerId: null,
    status,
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
    partyCode: `P-${1000 + n}`,
  }
}

const people = [
  person(1, 'Hannah', 'Vermeulen', 'hannah@lindenhof.example.com', 'Head of Procurement', '+31 20 555 0118', 64),
  person(2, 'Mateo', 'García', 'mateo.garcia@example.org', 'Marketing Lead', '+34 91 555 0127', 52),
  person(3, 'Claire', 'Dubois', 'claire.dubois@example.net', 'Event Coordinator', '+33 1 55 50 01 63', 47, 'prospect'),
  person(4, 'Jakob', 'Lindqvist', 'jakob@nordbyte.example.com', 'CTO', '+46 8 555 0179', 39),
  person(5, 'Giulia', 'Ferraro', 'giulia.ferraro@example.com', 'Finance Director', '+39 02 555 0184', 31),
  person(6, 'Tomás', 'Novák', 'tomas.novak@example.org', 'Operations Manager', '+420 2 555 0102', 26),
  person(7, 'Eva', 'Jansen', 'eva.jansen@example.net', 'Office Manager', '+31 30 555 0145', 18, 'prospect'),
  person(8, 'Liam', "O'Brien", 'liam.obrien@example.com', 'Founder', '+353 1 555 0161', 11),
  person(9, 'Anna', 'Kowalska', 'anna.kowalska@example.org', 'Purchasing Agent', '+48 22 555 0190', 6),
  person(10, 'Noah', 'Peeters', 'noah.peeters@example.com', 'Sales Director', '+32 2 555 0133', 3),
]

// The CRM sidebar's Deals and Lists groups.
const pipelines = [
  { id: 'pip_sales', name: 'Sales pipeline', icon: null, color: null, isDefault: true, createdAt: daysAgo(300), updatedAt: daysAgo(10) },
  { id: 'pip_partners', name: 'Partnerships', icon: null, color: null, isDefault: false, createdAt: daysAgo(120), updatedAt: daysAgo(30) },
]
const lists = [
  { id: 'lst_key', name: 'Key accounts', icon: null, color: null, kind: 'company', createdAt: daysAgo(200), updatedAt: daysAgo(5) },
  { id: 'lst_events', name: 'Trade fair contacts', icon: null, color: null, kind: 'person', createdAt: daysAgo(90), updatedAt: daysAgo(8) },
]

const layoutRoutes = fixtures([
  ['GET /api/people', () => list(people)],
  ['GET /api/pipelines', () => list(pipelines)],
  ['GET /api/lists', () => list(lists)],
  // Owners and admins get the App Store's + at the bottom of the rail.
  ['GET /api/appstore/can-manage-apps', () => ({ data: { canManage: true } })],
])

export default [
  // The CRM mirror's shell (`app/preview/weldcrm/`) marks its frame `data-video-frame`.
  moduleShot('getting-started-layout.png', '/weldcrm/people', 'text=Hannah Vermeulen', {
    selector: '[data-video-frame]',
    mockRoutes: layoutRoutes,
  }),
  moduleShot('getting-started-app-store.png', '/appstore', 'text=WeldBooks', {
    selector: '[data-video-frame]',
    mockRoutes: fixtures(appStoreHandlers()),
  }),
]
