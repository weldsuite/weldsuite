// WeldConnect: workflows (weldconnect/index.md, weldconnect/create-workflow.md, weldconnect/triggers.md).
import { readFileSync } from 'node:fs'

import { daysAgo, fixtures, hoursAgo, list, minutesAgo, moduleShot } from './shot.mjs'

// The editor's pickers, as the backend serves them (`rust/catalogs/weldconnect.json`).
const catalog = JSON.parse(readFileSync(new URL('../../../../../rust/catalogs/weldconnect.json', import.meta.url), 'utf8'))

const trigger = {
  leadCreated: { id: 'trigger_main', type: 'entity_event', entityType: 'lead', eventType: 'created', isEnabled: true },
  dealWon: { id: 'trigger_main', type: 'entity_event', entityType: 'opportunity', eventType: 'won', isEnabled: true },
  ticketCreated: { id: 'trigger_main', type: 'entity_event', entityType: 'ticket', eventType: 'created', isEnabled: true },
  personCreated: { id: 'trigger_main', type: 'entity_event', entityType: 'person', eventType: 'created', isEnabled: true },
  orderCreated: { id: 'trigger_main', type: 'entity_event', entityType: 'order', eventType: 'created', isEnabled: true },
  monday: { id: 'trigger_main', type: 'schedule', scheduleType: 'recurring', cronExpression: '0 8 * * 1', timezone: 'Europe/Amsterdam', isEnabled: true },
  daily: { id: 'trigger_main', type: 'schedule', scheduleType: 'recurring', cronExpression: '0 9 * * *', timezone: 'Europe/Amsterdam', isEnabled: true },
  monthly: { id: 'trigger_main', type: 'schedule', scheduleType: 'recurring', cronExpression: '0 7 1 * *', timezone: 'Europe/Amsterdam', isEnabled: true },
  webhook: { id: 'trigger_main', type: 'webhook', isEnabled: true },
  statusPage: { id: 'trigger_main', type: 'feed', feedUrl: 'https://status.supplier.example/history.rss', feedItems: 'new_and_updated', isEnabled: true },
}

// "Route new leads": the workflow open in the editor.
const routeLeadSteps = [
  {
    id: 'step_task',
    name: 'Create follow-up task',
    type: 'create_task',
    order: 0,
    config: {
      title: 'Call {{trigger.record.fullName}}',
      projectId: 'proj_sales',
      priority: 'high',
      dueDate: 'tomorrow',
      description: 'New lead from {{trigger.record.companyName}}.',
    },
  },
  {
    id: 'step_check',
    name: 'Hot lead?',
    type: 'condition',
    order: 1,
    config: { field: '{{trigger.record.score}}', operator: 'gte', value: '70' },
  },
  {
    id: 'step_chat',
    name: 'Tell the sales channel',
    type: 'post_chat_message',
    order: 2,
    parentBranchId: 'step_check_if',
    config: { channelId: 'chan_sales', message: 'Hot lead: {{trigger.record.fullName}} from {{trigger.record.companyName}}' },
  },
  {
    id: 'step_notify',
    name: 'Notify the owner',
    type: 'send_notification',
    order: 3,
    parentBranchId: 'step_check_if_not',
    config: {
      title: 'New lead: {{trigger.record.fullName}}',
      body: 'A follow-up task is waiting for you.',
      userIds: ['user_alex'],
    },
  },
]

// "Required changes from suppliers": the workflow behind the feed trigger's panel.
const supplierSteps = [
  {
    id: 'step_task',
    name: 'Create a task',
    type: 'create_task',
    order: 0,
    config: { title: '{{trigger.title}}', projectId: 'proj_suppliers', priority: 'high', description: '{{trigger.text}} {{trigger.link}}' },
  },
  {
    id: 'step_chat',
    name: 'Tell the team',
    type: 'post_chat_message',
    order: 1,
    config: { channelId: 'chan_suppliers', message: '{{trigger.title}} {{trigger.link}}' },
  },
]

const workflow = (n, name, description, status, triggers, steps, stats = {}) => ({
  id: `wf_${n}`,
  name,
  description,
  status,
  triggers: Array.isArray(triggers) ? triggers : [triggers],
  steps,
  settings: {},
  tags: [],
  folderId: null,
  createdBy: 'user_alex',
  version: status === 'draft' ? 1 : 3,
  executionCount: 0,
  successCount: 0,
  failureCount: 0,
  averageExecutionTime: 1400,
  lastExecutedAt: null,
  templateId: null,
  createdAt: daysAgo(30 + n),
  updatedAt: daysAgo(n),
  ...stats,
})

const steps = (count) => Array.from({ length: count }, (_, i) => ({ id: `s${i}`, name: `Step ${i + 1}`, type: 'send_notification', order: i, config: {} }))

export const workflows = [
  workflow(1, 'Route new leads', 'Creates a follow-up task for every new lead and flags hot leads in #sales.', 'active', trigger.leadCreated, routeLeadSteps, {
    executionCount: 214, successCount: 211, failureCount: 3, lastExecutedAt: minutesAgo(26),
  }),
  workflow(2, 'Celebrate won deals', 'Announces won deals in #sales and logs a note on the deal.', 'active', trigger.dealWon, steps(2), {
    executionCount: 37, successCount: 37, lastExecutedAt: hoursAgo(5),
  }),
  workflow(3, 'Escalate urgent tickets', 'Sends tickets tagged urgent to the on-call team in WeldChat.', 'active', trigger.ticketCreated, steps(3), {
    executionCount: 482, successCount: 476, failureCount: 6, lastExecutedAt: minutesAgo(9),
  }),
  workflow(4, 'Weekly AI kickoff email', 'Every Monday at 08:00, AI writes a kickoff note and emails it to the team.', 'active', trigger.monday, steps(2), {
    executionCount: 18, successCount: 18, lastExecutedAt: daysAgo(1),
  }),
  workflow(5, 'Web form to contact', 'Adds people who fill in the website form as contacts.', 'active', trigger.webhook, steps(2), {
    executionCount: 129, successCount: 127, failureCount: 2, lastExecutedAt: hoursAgo(2),
  }),
  workflow(6, 'Daily overdue tasks', 'Every morning, tells each project lead which tasks are overdue.', 'active', trigger.daily, steps(3), {
    executionCount: 64, successCount: 64, lastExecutedAt: hoursAgo(4),
  }),
  workflow(7, 'Review new contacts', 'Asks for an approval before a new contact is marked as verified.', 'paused', trigger.personCreated, steps(4), {
    executionCount: 52, successCount: 50, failureCount: 2, lastExecutedAt: daysAgo(9),
  }),
  workflow(8, 'Monthly pipeline report', 'On the 1st of each month, posts pipeline value per stage to #sales.', 'paused', trigger.monthly, steps(3), {
    executionCount: 6, successCount: 6, lastExecutedAt: daysAgo(14),
  }),
  workflow(9, 'Thank big orders', 'Sends a personal thank-you email for orders over €500.', 'draft', trigger.orderCreated, steps(2)),
  // Just created: no trigger yet, so the canvas asks for one.
  workflow(10, 'Welcome new leads', null, 'draft', [], []),
  // Its trigger panel is open in weldconnect/triggers.md.
  workflow(11, 'Required changes from suppliers', 'Follows a supplier\'s status page.', 'draft', trigger.statusPage, supplierSteps),
]
// The list shows the workflows from before "Welcome new leads" was created in the dialog.
const listed = workflows.filter((w) => w.id !== 'wf_10' && w.id !== 'wf_11')

// What "Check feed" finds.
const feedPreview = {
  ok: true,
  title: 'Supplier status',
  itemCount: 18,
  items: [{
    itemId: 'notice-42',
    title: 'Version 1 of the orders API stops on 1 March',
    link: 'https://status.supplier.example/notices/42',
    text: 'Move to version 2 before 1 March.',
    author: null,
    publishedAt: daysAgo(1),
    updatedAt: null,
    categories: [],
  }],
}

export const members = [
  { id: 'mem_alex', userId: 'user_alex', name: 'Alex Morgan', email: 'alex@acme.example', role: 'OWNER', status: 'ACTIVE' },
  { id: 'mem_priya', userId: 'user_priya', name: 'Priya Shah', email: 'priya@acme.example', role: 'ADMIN', status: 'ACTIVE' },
  { id: 'mem_daniel', userId: 'user_daniel', name: 'Daniel Okafor', email: 'daniel@acme.example', role: 'MEMBER', status: 'ACTIVE' },
]

const byId = (url) => workflows.find((w) => w.id === url.pathname.split('/')[3]) ?? workflows[0]

export const mockRoutes = fixtures([
  ['GET /api/workflows', () => ({ data: listed, pagination: { totalCount: listed.length, hasMore: false, cursor: null } })],
  ['GET /api/workflows/for-chaining', () => ({ data: workflows.map(({ id, name, status }) => ({ id, name, status })) })],
  [/^GET \/api\/workflows\/[^/]+$/, ({ url }) => ({ data: byId(url) })],
  ['GET /api/workflow-dashboard/action-types', () => ({ data: catalog.actionTypes })],
  ['GET /api/workflow-dashboard/trigger-types', () => ({ data: catalog.triggerTypes })],
  ['GET /api/workflow-dashboard/entity-events', () => ({ data: catalog.entityEvents })],
  [/^GET \/api\/workflow-variables\/workflow\/[^/]+$/, () => ({ data: [] })],
  [/^GET \/api\/workflow-webhooks/, () => ({ data: null })],
  ['GET /api/workflow-triggers/feeds', () => ({ data: [] })],
  ['POST /api/workflow-triggers/feeds/preview', () => ({ data: feedPreview })],
  ['GET /api/mail-accounts', () => list([])],
  ['GET /api/team-members', () => list(members)],
])

export default [
  moduleShot('weldconnect-workflows-list.png', '/weldconnect/workflows', 'text=Route new leads', { mockRoutes }),
  moduleShot('weldconnect-editor-overview.png', '/weldconnect/workflows/wf_1/edit', 'button[aria-label="Reset layout"]', {
    mockRoutes,
    // The canvas opens zoomed in on the trigger: fit the whole workflow in view.
    steps: async (page) => {
      await page.getByRole('button', { name: 'Reset layout' }).click()
      await page.getByText('Create follow-up task').first().waitFor({ state: 'visible' })
      await page.waitForTimeout(600)
    },
  }),
  moduleShot('weldconnect-create-workflow-dialog.png', '/weldconnect/workflows', 'text=Route new leads', {
    mockRoutes,
    steps: async (page) => {
      await page.getByRole('button', { name: 'New workflow' }).click()
      await page.locator('#workflow-name').fill('Welcome new leads')
      await page.waitForTimeout(400)
    },
  }),
  moduleShot('weldconnect-choose-trigger.png', '/weldconnect/workflows/wf_10/edit', 'text=Choose a trigger', { mockRoutes }),
  moduleShot('weldconnect-trigger-feed.png', '/weldconnect/workflows/wf_11/edit', 'button[aria-label="Reset layout"]', {
    mockRoutes,
    steps: async (page) => {
      await page.getByText('RSS or Atom feed').first().click()
      await page.getByRole('button', { name: 'Check feed' }).click()
      await page.getByText('Version 1 of the orders API').waitFor({ state: 'visible' })
      await page.waitForTimeout(600)
    },
  }),
  moduleShot('weldconnect-add-step.png', '/weldconnect/workflows/wf_1/edit', 'button[aria-label="Reset layout"]', {
    mockRoutes,
    // Fit the workflow in view, then open the step picker under the last step of the If false branch.
    steps: async (page) => {
      await page.getByRole('button', { name: 'Reset layout' }).click()
      await page.getByText('Create follow-up task').first().waitFor({ state: 'visible' })
      await page.waitForTimeout(600)
      await page.getByRole('button', { name: 'Add step' }).last().click()
      await page.getByText('Communication', { exact: true }).waitFor({ state: 'visible' })
      // The panel narrows the canvas: zoom out one step so both branches stay in view.
      await page.getByRole('button', { name: 'Zoom out' }).click()
      await page.waitForTimeout(800)
    },
  }),
]
