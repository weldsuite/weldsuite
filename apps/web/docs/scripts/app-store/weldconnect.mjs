// WeldConnect's App Store images: Velvoort's workflows, the warranty-claim
// workflow open in the editor, and the run history. Data from `./company.mjs`.
import { readFileSync } from 'node:fs'

import { COMPANY, TEAM } from './company.mjs'
import { appShot, daysAgo, hoursAgo, list, minutesAgo, velvoort } from './shot.mjs'

// The editor's pickers, as the backend serves them (`rust/catalogs/weldconnect.json`).
const catalog = JSON.parse(readFileSync(new URL('../../../../../rust/catalogs/weldconnect.json', import.meta.url), 'utf8'))

const trigger = {
  warrantyForm: { id: 'trigger_main', type: 'webhook', isEnabled: true },
  dealWon: { id: 'trigger_main', type: 'entity_event', entityType: 'opportunity', eventType: 'won', isEnabled: true },
  ticketEscalated: { id: 'trigger_main', type: 'entity_event', entityType: 'ticket', eventType: 'escalated', isEnabled: true },
  dealerSignup: { id: 'trigger_main', type: 'entity_event', entityType: 'company', eventType: 'created', isEnabled: true },
  invoiceOverdue: { id: 'trigger_main', type: 'entity_event', entityType: 'invoice', eventType: 'overdue', isEnabled: true },
  monday: { id: 'trigger_main', type: 'schedule', scheduleType: 'recurring', cronExpression: '0 8 * * 1', timezone: 'Europe/Amsterdam', isEnabled: true },
  daily: { id: 'trigger_main', type: 'schedule', scheduleType: 'recurring', cronExpression: '0 7 * * *', timezone: 'Europe/Amsterdam', isEnabled: true },
  monthly: { id: 'trigger_main', type: 'schedule', scheduleType: 'recurring', cronExpression: '0 9 1 * *', timezone: 'Europe/Amsterdam', isEnabled: true },
  webshopOrder: { id: 'trigger_main', type: 'webhook', isEnabled: true },
  prMerged: { id: 'trigger_main', type: 'entity_event', entityType: 'merge_pull_request', eventType: 'merged', isEnabled: true },
}

// "Warranty claim to WeldDesk ticket": the workflow open in the editor. The
// warranty form on velvoort.eu posts to the workflow's webhook.
const warrantySteps = [
  {
    id: 'step_classify',
    name: 'Sort the claim with AI',
    type: 'ai_classify',
    order: 0,
    config: {
      text: '{{trigger.problem}}',
      categories: ['Battery', 'Motor', 'Display error', 'Frame or parts'],
    },
  },
  {
    id: 'step_ticket',
    name: 'Open a WeldDesk ticket',
    type: 'create_conversation',
    order: 1,
    config: {
      title: 'Warranty claim: {{trigger.bike}}',
      message: '{{trigger.problem}}',
      name: '{{trigger.name}}',
      email: '{{trigger.email}}',
      priority: 'normal',
      tags: 'warranty',
    },
  },
  {
    id: 'step_check',
    name: 'Display problem?',
    type: 'condition',
    order: 2,
    config: { field: '{{trigger.part}}', operator: 'equals', value: 'display' },
  },
  {
    id: 'step_tech',
    name: 'Alert technician',
    type: 'send_notification',
    order: 3,
    parentBranchId: 'step_check_if',
    config: {
      title: 'Display problem on a {{trigger.bike}}',
      body: 'A warranty ticket is waiting for you.',
      userIds: ['usr_mehmet'],
    },
  },
  {
    id: 'step_care',
    name: 'Post in #customer-care',
    type: 'post_chat_message',
    order: 4,
    parentBranchId: 'step_check_if_not',
    config: { channelId: 'chan_customer_care', message: 'New warranty claim for a {{trigger.bike}}' },
  },
]

// Days since each workflow was last edited, so the list does not count up 1, 2, 3.
const EDITED = [2, 6, 1, 13, 4, 9, 27, 3, 16, 22, 0.1]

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
  createdBy: 'usr_pieter',
  version: status === 'draft' ? 1 : 4,
  executionCount: 0,
  successCount: 0,
  failureCount: 0,
  averageExecutionTime: 1800,
  lastExecutedAt: null,
  templateId: null,
  createdAt: daysAgo(60 + n * 7),
  updatedAt: daysAgo(EDITED[n - 1] ?? n),
  ...stats,
})

const steps = (count) => Array.from({ length: count }, (_, i) => ({ id: `s${i}`, name: `Step ${i + 1}`, type: 'send_notification', order: i, config: {} }))

const workflows = [
  workflow(1, 'Webshop order to WeldBooks invoice', 'Each paid order on velvoort.eu becomes an invoice in WeldBooks and a pick list in WeldStash.', 'active', trigger.webshopOrder, steps(3), {
    executionCount: 4826, successCount: 4819, failureCount: 7, lastExecutedAt: minutesAgo(4), averageExecutionTime: 2300,
  }),
  workflow(2, 'Warranty claim to WeldDesk ticket', 'Turns the warranty form on velvoort.eu into a ticket, sorts it with AI and alerts the technician on display errors.', 'active', trigger.warrantyForm, warrantySteps, {
    executionCount: 312, successCount: 309, failureCount: 3, lastExecutedAt: minutesAgo(38),
  }),
  workflow(3, 'New dealer: onboarding tasks', 'When a dealer is added in WeldCRM, creates the onboarding checklist in WeldFlow for their account manager.', 'active', trigger.dealerSignup, steps(4), {
    executionCount: 41, successCount: 41, lastExecutedAt: daysAgo(3),
  }),
  workflow(4, 'Won fleet deal: plan the delivery', 'Creates the delivery project and tells #operations when a fleet deal is won.', 'active', trigger.dealWon, steps(3), {
    executionCount: 18, successCount: 18, lastExecutedAt: daysAgo(4),
  }),
  workflow(5, 'Escalated ticket to #customer-care', 'Posts escalated tickets in WeldChat so Amira can pick them up.', 'active', trigger.ticketEscalated, steps(2), {
    executionCount: 96, successCount: 95, failureCount: 1, lastExecutedAt: hoursAgo(2),
  }),
  workflow(6, 'Morning stock check', 'Every morning at 07:00, warns #operations when a bike or battery runs low.', 'active', trigger.daily, steps(3), {
    executionCount: 211, successCount: 211, lastExecutedAt: hoursAgo(7),
  }),
  workflow(7, 'Weekly sales summary', 'Every Monday at 08:00, AI writes up last week\'s orders and dealer deals for the team.', 'active', trigger.monday, steps(2), {
    executionCount: 52, successCount: 52, lastExecutedAt: daysAgo(3),
  }),
  workflow(8, 'Overdue dealer invoice reminder', 'Sends a friendly reminder and asks Femke to call after 14 days.', 'active', trigger.invoiceOverdue, steps(4), {
    executionCount: 67, successCount: 65, failureCount: 2, lastExecutedAt: daysAgo(1),
  }),
  workflow(9, 'Firmware release notes to dealers', 'When a display firmware pull request is merged, emails the release notes to the dealers.', 'paused', trigger.prMerged, steps(3), {
    executionCount: 9, successCount: 9, lastExecutedAt: daysAgo(16),
  }),
  workflow(10, 'Service Plus renewal reminder', 'On the 1st of each month, emails riders whose Service Plus ends next month.', 'paused', trigger.monthly, steps(3), {
    executionCount: 11, successCount: 11, lastExecutedAt: daysAgo(16),
  }),
  workflow(11, 'Cargo C3 pre-order thank-you', 'A personal thank-you email from Sanne for every Cargo C3 pre-order.', 'draft', trigger.webshopOrder, steps(2)),
]

// ---------------------------------------------------------------------------
// Run history (`GET /api/workflow-executions`)
// ---------------------------------------------------------------------------

const wfById = Object.fromEntries(workflows.map((w) => [w.id, w]))

// A run id like the backend's (the list shows its last 8 characters), the same on every capture.
const runId = (seq) => {
  const chars = '0123456789abcdefghijkmnopqrstuvwxyz'
  let x = seq * 2654435761
  let id = ''
  for (let i = 0; i < 22; i += 1) {
    x = (x * 1103515 + 12345) % 2147483648
    id += chars[x % chars.length]
  }
  return `wfx_${id}`
}
const run = (seq, wfId, status, minutes, seconds, extra = {}) => {
  const wf = wfById[wfId]
  const startedAt = minutesAgo(minutes)
  const done = status === 'completed' || status === 'failed'
  return {
    id: runId(seq),
    workflowId: wf.id,
    workflowVersion: wf.version,
    workflowName: wf.name,
    status,
    triggeredBy: null,
    triggerType: wf.triggers[0]?.type ?? null,
    triggerData: null,
    totalSteps: Math.max(wf.steps.length, 2),
    currentStepIndex: done ? Math.max(wf.steps.length, 2) - 1 : 1,
    startedAt,
    completedAt: done ? new Date(Date.parse(startedAt) + seconds * 1000).toISOString() : null,
    duration: done ? seconds * 1000 : null,
    output: null,
    error: null,
    cfWorkflowInstanceId: null,
    createdAt: startedAt,
    updatedAt: startedAt,
    ...extra,
  }
}

// Built per request, so the running one started a moment before the page asked.
const runs = () => [
  run(1, 'wf_1', 'running', 0.05, 0),
  run(2, 'wf_1', 'completed', 4, 2.1),
  run(3, 'wf_1', 'completed', 11, 2.4),
  run(4, 'wf_2', 'completed', 38, 3.8),
  run(5, 'wf_1', 'completed', 52, 1.9),
  run(6, 'wf_1', 'failed', 71, 1.2, { error: { message: 'WeldBooks: customer has no VAT number for a reverse-charge invoice', stepName: 'Create the invoice' } }),
  run(7, 'wf_5', 'completed', 124, 0.9),
  run(8, 'wf_1', 'completed', 140, 2.2),
  run(9, 'wf_2', 'completed', 203, 4.1),
  run(10, 'wf_6', 'completed', 7 * 60 + 2, 6.4),
  run(11, 'wf_1', 'completed', 8 * 60 + 15, 2.0),
  run(12, 'wf_8', 'completed', 24 * 60 + 30, 1.6),
]

const handlers = [
  ['GET /api/workflows', () => ({ data: workflows, pagination: { totalCount: workflows.length, hasMore: false, cursor: null } })],
  ['GET /api/workflows/for-chaining', () => ({ data: workflows.map(({ id, name, status }) => ({ id, name, status })) })],
  [/^GET \/api\/workflows\/[^/]+$/, ({ url }) => ({ data: wfById[url.pathname.split('/')[3]] ?? workflows[1] })],
  ['GET /api/workflow-executions', () => {
    const data = runs()
    return { data, pagination: { totalCount: data.length, hasMore: false, cursor: null } }
  }],
  ['GET /api/workflow-dashboard/action-types', () => ({ data: catalog.actionTypes })],
  ['GET /api/workflow-dashboard/trigger-types', () => ({ data: catalog.triggerTypes })],
  ['GET /api/workflow-dashboard/entity-events', () => ({ data: catalog.entityEvents })],
  [/^GET \/api\/workflow-variables\/workflow\/[^/]+$/, () => ({ data: [] })],
  [/^GET \/api\/workflow-webhooks/, () => ({ data: null })],
  ['GET /api/mail-accounts', () => list([])],
]

const restMouse = async (page) => page.mouse.move(page.viewportSize().width - 10, page.viewportSize().height - 10)

export default [
  appShot('weldconnect', 1, "Velvoort's workflows, from webshop orders to invoices and warranty claims to tickets, with their trigger and status", '/weldconnect/workflows', 'text=Webshop order to WeldBooks invoice', {
    mockRoutes: velvoort(handlers),
    steps: restMouse,
  }),
  appShot('weldconnect', 2, 'The warranty-claim workflow in the editor, with the AI step open: it sorts each claim into battery, motor, display error or frame and parts', '/weldconnect/workflows/wf_2/edit', 'button[aria-label="Reset layout"]', {
    mockRoutes: velvoort(handlers),
    // The canvas opens zoomed in on the trigger: fit the whole workflow in view.
    // Fit the workflow in view and open the AI step's settings.
    steps: async (page) => {
      await page.getByRole('button', { name: 'Reset layout' }).click()
      await page.getByText('Open a WeldDesk ticket').first().waitFor({ state: 'visible' })
      await page.waitForTimeout(600)
      await page.getByText('Sort the claim with AI').first().click()
      await page.getByText('Display error', { exact: true }).first().waitFor({ state: 'visible' })
      await page.waitForTimeout(600)
      await restMouse(page)
    },
  }),
  appShot('weldconnect', 3, 'Run history: every workflow run with its status, trigger and duration, and the one that failed', '/weldconnect/executions', 'text=Warranty claim to WeldDesk ticket', {
    mockRoutes: velvoort(handlers),
    // Fold the module sidebar so the workflow names fit.
    steps: async (page) => {
      await page.mouse.click(299, 29)
      await page.waitForTimeout(500)
      await restMouse(page)
    },
  }),
]

export { COMPANY, TEAM }
