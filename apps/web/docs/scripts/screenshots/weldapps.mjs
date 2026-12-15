// WeldApps: the App Store's Custom apps section (weldapps/index.md).
import { appStoreHandlers } from './getting-started.mjs'
import { daysAgo, fixtures, moduleShot } from './shot.mjs'

function userApp(n, code, name, icon, category, description, { visibility = 'public', installed = false, site = null, installs = 0 } = {}) {
  return {
    id: `uapp_${n}`,
    code,
    name,
    description,
    icon,
    category,
    visibility,
    reviewStatus: 'approved',
    currentVersionId: `uver_${n}`,
    manifest: null,
    requestedScopes: ['crm:read'],
    pricingType: 'free',
    priceMonthly: null,
    currency: null,
    publisherType: 'community',
    websiteUrl: site ? `https://${site}` : null,
    privacyUrl: site ? `https://${site}/privacy` : null,
    screenshots: [],
    webhookUrl: null,
    installCount: installs,
    isActive: true,
    createdAt: daysAgo(90 - n * 7),
    isInstalled: installed,
    pendingScopes: null,
  }
}

// Apps Acme Studio built for itself (Private) and free apps from other developers (Community).
const userApps = [
  userApp(1, 'studio-timesheets', 'Studio timesheets', 'Timer', 'Productivity', 'Log hours per client project and export them for invoicing.', { visibility: 'private', installed: true }),
  userApp(2, 'client-onboarding', 'Client onboarding', 'ClipboardCheck', 'Customers', 'A checklist for every new client: contract, kickoff call and first invoice.', { visibility: 'private', installed: true }),
  userApp(3, 'mileage-log', 'Mileage log', 'Car', 'Finance', 'Record business trips and mileage allowances for your expense claims.', { site: 'mileagelog.example.com', installs: 214 }),
  userApp(4, 'leave-planner', 'Leave planner', 'CalendarDays', 'Productivity', 'See who is off when, and plan time off around busy weeks.', { site: 'leaveplanner.example.org', installs: 563, installed: true }),
  userApp(5, 'quote-calculator', 'Quote calculator', 'Calculator', 'Sales', 'Price custom jobs from your own rate card and copy the total into a quote.', { site: 'quotecalc.example.net', installs: 98 }),
  userApp(6, 'supplier-scorecard', 'Supplier scorecard', 'Star', 'Operations', 'Rate suppliers on delivery, quality and price after every order.', { visibility: 'private' }),
]

export default [
  moduleShot('weldapps-app-store.png', '/appstore', 'text=Supplier scorecard', {
    // The App Store shell (`app/preview/appstore/`) marks its frame `data-video-frame`.
    selector: '[data-video-frame]',
    mockRoutes: fixtures(appStoreHandlers(userApps)),
    // The WeldApps come after the built-in apps: scroll down to them.
    steps: async (page) => {
      // Scroll the App Store's own scroll area to its end.
      await page.getByText('Supplier scorecard').evaluate((el) => {
        let box = el.parentElement
        while (box && box.scrollHeight <= box.clientHeight + 1) box = box.parentElement
        if (box) box.scrollTop = box.scrollHeight
      })
      await page.waitForTimeout(400)
    },
  }),
]
