// WeldAgent: workspace agents (weldagent/index.md,
// weldagent/create-an-agent.md, weldagent/connect-claude-code.md).
import { euRuntimeConfig } from '../eu-config.mjs'
import { daysAgo, fixtures, hoursAgo, minutesAgo, moduleShot } from './shot.mjs'

const agent = (n, name, icon, description, status, prompt, extra = {}) => ({
  id: `agt_${n}`,
  name,
  description,
  icon,
  status,
  systemPrompt: prompt,
  modelId: 'default',
  temperature: '0.3',
  maxTokens: 4096,
  permissions: [],
  enabledTools: [],
  eventSubscriptions: [],
  maxIterations: 20,
  maxTotalTokens: 100000,
  createdBy: 'user_alex',
  ownerId: 'user_alex',
  visibility: 'workspace',
  subagentIds: [],
  delegateToSelf: false,
  capabilities: { canEdit: true },
  totalRuns: 0,
  successfulRuns: 0,
  failedRuns: 0,
  lastRunAt: null,
  lastRunStatus: null,
  createdAt: daysAgo(40 - n),
  updatedAt: daysAgo(n),
  ...extra,
})

export const agents = [
  agent(1, 'Ticket triage', 'Inbox', 'Reads every new WeldDesk ticket, sets its priority and team, and drafts a first reply for the agent on duty.', 'active', 'Triage new helpdesk tickets.', {
    eventSubscriptions: ['ticket.created'],
    totalRuns: 312,
    successfulRuns: 309,
    lastRunAt: minutesAgo(14),
    lastRunStatus: 'completed',
  }),
  agent(2, 'Daily task digest', 'ListChecks', 'Sends each project lead a summary of overdue and due-today WeldFlow tasks at 08:00 on weekdays.', 'active', 'Send a daily task digest.', {
    totalRuns: 58,
    successfulRuns: 58,
    lastRunAt: hoursAgo(3),
    lastRunStatus: 'completed',
  }),
  agent(3, 'Lead follow-up', 'UserRoundCheck', 'Finds CRM leads with no activity in 10 days and suggests a follow-up email for their owner.', 'active', 'Follow up on quiet leads.', {
    totalRuns: 24,
    successfulRuns: 23,
    lastRunAt: daysAgo(1),
    lastRunStatus: 'completed',
  }),
  agent(4, 'Invoice reminders', 'Receipt', 'Checks WeldBooks for invoices more than 7 days overdue and prepares a friendly reminder.', 'paused', 'Prepare reminders for overdue invoices.', {
    totalRuns: 9,
    successfulRuns: 9,
    lastRunAt: daysAgo(12),
    lastRunStatus: 'completed',
  }),
  agent(5, 'Meeting notes', 'NotebookPen', 'Turns notes from WeldCalendar meetings into WeldFlow tasks with owners and due dates.', 'draft', 'Turn meeting notes into tasks.'),
  agent(6, 'Won deal handover', 'Handshake', 'When a deal is won, creates the onboarding project and posts a welcome note in #sales.', 'active', 'Hand over won deals to onboarding.', {
    eventSubscriptions: ['opportunity.won'],
    totalRuns: 17,
    successfulRuns: 17,
    lastRunAt: daysAgo(2),
    lastRunStatus: 'completed',
  }),
  agent(7, 'Weekly sales report', 'ChartLine', 'Every Monday at 09:00, posts last week\'s won deals, pipeline value and top performers to #sales.', 'active', 'Post a weekly sales report.', {
    totalRuns: 11,
    successfulRuns: 11,
    lastRunAt: daysAgo(4),
    lastRunStatus: 'completed',
  }),
  agent(8, 'Untitled agent', null, null, 'draft', '', { createdAt: minutesAgo(6), updatedAt: minutesAgo(1) }),
]

// The setup interview of a new agent: the job in the user's words, one answered question and one open.
const SETUP_CHAT = 'conv_setup'
const msg = (n, role, content, minutes, toolInvocations) => ({
  id: `msg_${n}`,
  conversationId: SETUP_CHAT,
  role,
  content,
  toolInvocations,
  metadata: null,
  createdAt: minutesAgo(minutes),
})
const ask = (question, options, multiSelect = false) => [
  { toolName: 'ask_user', state: 'result', args: { question, options, multiSelect }, result: { ok: true } },
]
const setupMessages = [
  msg(1, 'user', 'Triage new helpdesk tickets: set the priority, send each ticket to the right team and draft a first reply.', 5),
  msg(2, 'assistant', "Got it. I'll go through new WeldDesk tickets, set their priority, assign them to a team and leave a draft reply for whoever picks them up. A few questions first.", 5, ask('When should I triage a ticket?', [
    { label: 'As soon as it comes in', description: 'React to every new ticket' },
    { label: 'Every hour', description: 'Work through the new tickets in a batch' },
    { label: 'Only when someone asks me' },
  ])),
  msg(3, 'user', 'As soon as it comes in', 4),
  msg(4, 'assistant', 'Good, I will react to the **ticket created** event. Which tickets should I mark as urgent?', 4, ask('Which tickets are urgent?', [
    { label: 'The shop or checkout is down' },
    { label: 'Refunds and chargebacks' },
    { label: 'Customers on a Business plan' },
    { label: 'Anything mentioning a data breach' },
  ], true)),
]

export const mockRoutes = fixtures([
  ['GET /api/weldagent/agents', () => ({ data: agents })],
  [/^GET \/api\/weldagent\/agents\/[^/]+$/, ({ url }) => ({ data: agents.find((a) => a.id === url.pathname.split('/').pop()) ?? agents[0] })],
  [/^GET \/api\/weldagent\/agents\/[^/]+\/runs$/, () => ({ data: [] })],
  [
    /^POST \/api\/weldagent\/agents\/[^/]+\/chat$/,
    ({ url }) => ({
      data: { id: SETUP_CHAT, name: 'Chat', moduleKey: null, agentId: url.pathname.split('/')[4], isPinned: false, lastMessageAt: minutesAgo(4), messageCount: setupMessages.length, createdAt: minutesAgo(6) },
    }),
  ],
  [`GET /api/weldagent/conversations/${SETUP_CHAT}/messages`, () => ({ data: setupMessages })],
  ['GET /api/weldagent/conversations', () => ({ data: [] })],
  ['GET /api/weldagent/approvals', () => ({ data: [] })],
  ['GET /api/weldagent/routines', () => ({ data: [] })],
])

// On weldsuite.eu the sign-in command is plain `weld login`; a server at another
// address, as this preview is, is named in it.
const onWeldsuiteEu = async (page, env) => {
  await mockRoutes(page, env)
  await page.route('**/config.json', (route) =>
    route.fulfill({ json: { ...euRuntimeConfig, env: { VITE_EXTERNAL_API_URL: 'https://api.weldsuite.eu' } } }),
  )
}

export default [
  moduleShot('weldagent-agents.png', '/agents', 'text=Ticket triage', { mockRoutes }),
  moduleShot('weldagent-setup-chat.png', '/agents/agt_8', 'text=Which tickets are urgent?', { mockRoutes }),
  moduleShot('weldagent-connect-claude-code.png', '/agents', 'text=Ticket triage', {
    mockRoutes: onWeldsuiteEu,
    steps: async (page) => {
      await page.getByRole('button', { name: 'Connect Claude Code' }).click()
      await page.getByRole('dialog').waitFor()
    },
  }),
]
