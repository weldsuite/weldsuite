// The links of the website's header (www.weldsuite.eu), which the help site
// shows as well (components/Header.tsx). They follow the website's own list,
// in its order and with its names: change them there first.

export const WEBSITE_URL = 'https://www.weldsuite.eu'
export const APP_URL = 'https://app.weldsuite.eu'
export const API_REFERENCE_URL = 'https://docs.weldsuite.eu'
export const REPOSITORY_URL = 'https://github.com/weldsuite/weldsuite'

export type WebsiteLink = { title: string; href: string }

export type Product = WebsiteLink & {
  description: string
  /** The app's logo, public/images/apps/<app>.svg. */
  app: string
  /** The app's colour: a light tint of it fills the logo's box on hover. */
  color: string
}

function product(title: string, description: string, slug: string, app: string, color: string): Product {
  return { title, description, href: `${WEBSITE_URL}/products/${slug}`, app, color }
}

export const products: Array<Product> = [
  product('WeldFlow', 'Project management', 'projects', 'weldflow', '#f55d52'),
  product('WeldCRM', 'Customer management', 'crm', 'weldcrm', '#3673ed'),
  product('WeldBooks', 'Accounting & invoicing', 'books', 'weldbooks', '#10b981'),
  product('WeldMail', 'Business email', 'mail', 'weldmail', '#f6663e'),
  product('WeldKnow', 'Team wiki', 'know', 'weldknow', '#7a5af8'),
  product('WeldDesk', 'Customer support', 'helpdesk', 'welddesk', '#1e8ff9'),
  product('WeldChat', 'Messaging for teams', 'chat', 'weldchat', '#22c55e'),
  product('WeldSign', 'Electronic signatures', 'sign', 'weldsign', '#4f46e5'),
  product('WeldForm', 'Online forms', 'form', 'weldforms', '#0891b2'),
  product('WeldCommerce', 'Orders & shipping', 'commerce', 'weldcommerce', '#7a5af8'),
  product('WeldStash', 'Warehouse management', 'stash', 'weldstash', '#ea580c'),
  product('WeldBound', 'Email marketing', 'bound', 'weldbound', '#0d9488'),
  product('WeldPass', 'Passwords & secrets', 'pass', 'weldpass', '#4f46e5'),
  product('WeldMeet', 'Video conferencing', 'meet', 'weldmeet', '#09cf84'),
  product('WeldCall', 'Voice calls', 'call', 'weldcall', '#0d9488'),
  product('WeldConnect', 'Third-party integrations', 'connect', 'weldconnect', '#f4af3c'),
  product('WeldCalendar', 'Shared calendars', 'calendar', 'weldcalendar', '#fe466c'),
  product('WeldSheets', 'Spreadsheets', 'sheets', 'weldsheets', '#16a34a'),
  product('WeldDocs', 'Documents', 'docs', 'welddocs', '#2563eb'),
  product('WeldHR', 'Employees & leave', 'hr', 'weldhr', '#0d9488'),
  product('WeldHost', 'Cloud hosting', 'host', 'weldhost', '#38bdf8'),
  product('WeldDrive', 'Cloud storage', 'drive', 'welddrive', '#06cbad'),
  product('WeldPanel', 'Web analytics', 'panel', 'weldpanel', '#ea580c'),
  product('WeldMerge', 'Code review', 'merge', 'weldmerge', '#c026d3'),
  product('WeldBoard', 'Whiteboards', 'board', 'weldboard', '#f59e0b'),
  product('Custom WeldSuite apps', 'Build your own apps', 'apps', 'weldapps', '#475569'),
  product('WeldAgent', 'AI assistant', 'agent', 'weldagent', '#7c3aed'),
]

export const pricing: WebsiteLink = { title: 'Pricing', href: `${WEBSITE_URL}/pricing` }
export const enterprise: WebsiteLink = { title: 'Enterprise', href: `${WEBSITE_URL}/enterprise` }

const allApps = { title: 'All apps', href: `${WEBSITE_URL}/products` }
const integrations = { title: 'Integrations', href: `${WEBSITE_URL}/integrations` }
const desktop = { title: 'Desktop application', href: `${WEBSITE_URL}/desktop` }
const mobile = { title: 'Mobile apps', href: `${WEBSITE_URL}/mobile` }
const mcp = { title: 'MCP server', href: `${WEBSITE_URL}/mcp` }
const openSource = { title: 'Open source', href: `${WEBSITE_URL}/open-source` }
const api = { title: 'API', href: `${WEBSITE_URL}/api` }

/** The grey column beside the products. */
export const productLinks: Array<WebsiteLink> = [allApps, integrations, desktop, mobile, mcp, openSource, api]

/** The Resources menu. */
export const resources: Array<WebsiteLink> = [
  { title: 'Blog', href: `${WEBSITE_URL}/blog` },
  mcp,
  api,
  openSource,
  { title: 'Support', href: `${WEBSITE_URL}/support` },
  { title: 'Contact Sales', href: `${WEBSITE_URL}/contact-sales` },
  { title: 'Status', href: `${WEBSITE_URL}/status` },
  allApps,
  integrations,
  desktop,
  mobile,
]
