// WeldAgent's App Store images: Velvoort's workspace agents, a chat with the
// service assistant, and that agent's settings. Data from `./company.mjs`.
// (WeldAgent's screens live under `/agents`; its store code is `weldagent`.)
import { REFERENCES } from './company.mjs'
import { appShot, daysAgo, daysFromNow, hoursAgo, minutesAgo, velvoort } from './shot.mjs'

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
  createdBy: 'usr_amira',
  ownerId: 'usr_amira',
  visibility: 'workspace',
  subagentIds: [],
  delegateToSelf: false,
  capabilities: { canEdit: true },
  totalRuns: 0,
  successfulRuns: 0,
  failedRuns: 0,
  lastRunAt: null,
  lastRunStatus: null,
  createdAt: daysAgo(90 - n * 6),
  updatedAt: daysAgo(n),
  ...extra,
})

const SERVICE = 'agt_1'

const SERVICE_PROMPT = `You are the service assistant of Velvoort Cycles, an e-bike maker in Utrecht. You help the customer care team answer riders and dealers.

When a ticket comes in
- Find the bike's model, frame number and error code in the ticket.
- Look the error code up in the Service manual teamspace in WeldKnow.
- Draft a reply with the first steps the rider can take themselves.
- Leave the reply as a draft: Giulia or Mehmet sends it.

When a problem comes back
- If three tickets mention the same code in one week, post them in #customer-care in WeldChat, with the batch they share.
- Ask Lukas before you blame a part on a supplier.

Swaps and refunds
- Suggest a swap at the nearest dealer only after the rider tried the steps.
- Book a swap only when that dealer has the part in stock.
- Never promise a refund or a new bike: Amira decides those.

How to write
- Short and friendly, in the rider's language.
- Use the rider's first name.
- One sentence per step.
- Sign off as "The Velvoort service team".`

const ran = (runs, failed, lastMinutes) => ({
  totalRuns: runs,
  successfulRuns: runs - failed,
  failedRuns: failed,
  lastRunAt: minutesAgo(lastMinutes),
  lastRunStatus: 'completed',
})

export const agents = [
  agent(1, 'Service assistant', 'Wrench', 'Reads new tickets, looks up the error code and drafts a reply.', 'active', SERVICE_PROMPT, {
    eventSubscriptions: ['ticket.created'],
    ...ran(1284, 9, 4),
  }),
  agent(2, 'Dealer sales assistant', 'Store', 'Prepares dealer quotes from the 2027 price list.', 'active', 'Help the sales team with dealer quotes and follow-ups.', {
    createdBy: 'usr_joris', ownerId: 'usr_joris', ...ran(412, 3, 38),
  }),
  agent(3, 'Invoice checker', 'ReceiptText', 'Checks supplier invoices against the purchase order.', 'active', 'Check supplier invoices against purchase orders.', {
    createdBy: 'usr_femke', ownerId: 'usr_femke', eventSubscriptions: ['bill.created'], ...ran(236, 1, 95),
  }),
  agent(4, 'Warranty claims', 'ShieldCheck', 'Collects photos, frame number and receipt for each claim.', 'active', 'Prepare warranty claims.', {
    ...ran(167, 2, 60 * 5),
  }),
  agent(5, 'Stock watcher', 'PackageSearch', 'Warns operations when batteries, motors or frames run low.', 'active', 'Watch stock levels.', {
    createdBy: 'usr_pieter', ownerId: 'usr_pieter', ...ran(58, 0, 60 * 9),
  }),
  agent(6, 'Roadshow planner', 'CalendarDays', 'Plans the spring test-ride days with each dealer.', 'active', 'Plan the dealer roadshow.', {
    createdBy: 'usr_joris', ownerId: 'usr_joris', ...ran(31, 0, 60 * 26),
  }),
  agent(7, 'Dealer onboarding', 'Handshake', 'Walks new dealers through their first order.', 'active', 'Onboard new dealers.', {
    createdBy: 'usr_erik', ownerId: 'usr_erik', ...ran(24, 0, 60 * 30),
  }),
  agent(8, 'Supplier follow-up', 'Truck', 'Chases suppliers about late frames, motors and batteries.', 'active', 'Follow up on late deliveries.', {
    createdBy: 'usr_pieter', ownerId: 'usr_pieter', ...ran(73, 1, 60 * 3),
  }),
  agent(9, 'Meeting notes', 'NotebookPen', 'Writes notes and action points after each WeldMeet call.', 'active', 'Write meeting notes.', {
    createdBy: 'usr_sanne', ownerId: 'usr_sanne', ...ran(129, 0, 60 * 2),
  }),
  agent(10, 'Lease requests', 'KeyRound', "Answers employers' questions about Lease a Velvoort.", 'active', 'Answer lease questions.', {
    createdBy: 'usr_femke', ownerId: 'usr_femke', ...ran(41, 0, 60 * 50),
  }),
  agent(11, 'Weekly KPI report', 'ChartColumn', "Posts last week's orders, returns and tickets every Monday.", 'paused', 'Post the weekly KPI report.', {
    createdBy: 'usr_sanne', ownerId: 'usr_sanne', totalRuns: 46, successfulRuns: 46, lastRunAt: daysAgo(10), lastRunStatus: 'completed',
  }),
  agent(12, 'Press release writer', 'Newspaper', 'Drafts press releases in Dutch, English and German.', 'draft', 'Draft press releases.', {
    createdBy: 'usr_ines', ownerId: 'usr_ines',
  }),
]

// ── The service assistant's chat ────────────────────────────────────────────

const CHAT = 'conv_service'
const msg = (n, role, content, minutes, toolInvocations) => ({
  id: `msg_${n}`,
  conversationId: CHAT,
  role,
  content,
  toolInvocations,
  metadata: null,
  createdAt: minutesAgo(minutes),
})
const used = (...names) => names.map((toolName) => ({ toolName, state: 'result', args: {}, result: { ok: true } }))

/** A visual the agent showed, as it travels inside the reply text (ADR AGENT-017). */
const visual = (spec) => `\u001evisual:${JSON.stringify(spec)}\u001e`

const e30Chart = visual({
  type: 'chart',
  kind: 'bar',
  title: 'E30 tickets per week, by production batch',
  caption: 'WeldDesk, last 6 weeks',
  labels: ['wk 45', 'wk 46', 'wk 47', 'wk 48', 'wk 49', 'wk 50'],
  series: [
    { name: 'October batch', values: [0, 1, 1, 3, 4, 6] },
    { name: 'Other batches', values: [1, 0, 1, 1, 0, 1] },
  ],
  stacked: true,
})

const messages = [
  msg(1, 'user', 'Are there more E30 tickets than usual? Riders keep writing that the display goes dark.', 9),
  msg(
    2,
    'assistant',
    [
      `Yes: **7 tickets with E30** (${REFERENCES.displayErrors.E30.toLowerCase()}) this week, against about one a week before. Six are Trek T10 bikes from the **October batch**, all with the PowerPack 625.`,
      e30Chart,
      'Cleaning the contacts and reseating the battery fixed it for 4 riders. I drafted replies with those steps for the 3 open tickets and posted a summary in #customer-care. Shall I ask Lukas to check the battery connectors of the October batch?',
    ].join('\n\n'),
    8,
    used('search_tickets', 'get_knowledge_page', 'show_chart', 'draft_ticket_reply', 'post_chat_message'),
  ),
]

// ── Its skills, memories and routines (the Knowledge and Routines tabs) ─────

const skills = [
  { id: 'skl_1', name: 'Error code replies', description: 'Answer a ticket about a display error code with the steps from the service manual.', status: 'active' },
  { id: 'skl_2', name: 'Dealer swap', description: 'Find the nearest dealer with the part in stock and book the swap.', status: 'active' },
  { id: 'skl_3', name: 'Batch report', description: 'Group tickets by model and production batch, with a chart per week.', status: 'active' },
]

const memories = [
  { id: 'mem_1', kind: 'preference', content: 'Amira wants refunds and new bikes left to her, never promised in a reply.' },
  { id: 'mem_2', kind: 'fact', content: 'Rad & Tour in Köln keeps PowerPack 625 batteries in stock for swaps in Germany.' },
  { id: 'mem_3', kind: 'correction', content: 'Riders in Belgium get replies in Dutch, riders in Wallonia in French.' },
]

const routines = [
  {
    id: 'rtn_1',
    name: 'Morning ticket summary',
    instructions: 'Summarise the tickets that came in overnight for #customer-care.',
    scheduleKind: 'cron',
    cronExpr: '0 8 * * 1-5',
    timezone: 'Europe/Amsterdam',
    eventKey: null,
    enabled: true,
    requireApproval: false,
    lastRunAt: hoursAgo(6),
    nextRunAt: daysFromNow(0.75),
  },
]

// The EU install's model picker: the workspace default and the Mistral models
// (no providers outside the EU turned on).
const mistral = (id, label) => ({ id, provider: 'mistral', region: 'eu', label })
const aiSettings = {
  installProvider: 'mistral',
  defaultProvider: 'mistral',
  providers: [
    { id: 'mistral', region: 'eu', install: true, offered: true, enabled: true, keySource: 'weldsuite', keySources: ['weldsuite'] },
    { id: 'anthropic', region: 'outside-eu', install: false, offered: true, enabled: false, keySource: null, keySources: ['weldsuite', 'own'] },
    { id: 'openai', region: 'outside-eu', install: false, offered: true, enabled: false, keySource: null, keySources: ['own'] },
  ],
  features: [
    {
      id: 'agents',
      overridable: true,
      override: null,
      effective: { provider: 'mistral', model: 'mistral/mistral-large-4-0', region: 'eu' },
      models: [mistral('mistral/mistral-large-4-0', 'Mistral Large 4'), mistral('mistral/mistral-medium-3-5', 'Mistral Medium 3.5')],
    },
  ],
  canManage: true,
}

const handlers = [
  ['GET /api/ai-settings', () => ({ data: aiSettings })],
  ['GET /api/weldagent/agents', () => ({ data: agents })],
  [/^GET \/api\/weldagent\/agents\/[^/]+$/, ({ url }) => ({ data: agents.find((a) => a.id === url.pathname.split('/').pop()) ?? agents[0] })],
  [/^GET \/api\/weldagent\/agents\/[^/]+\/runs$/, () => ({ data: [] })],
  [/^GET \/api\/weldagent\/agents\/[^/]+\/skills$/, () => ({ data: skills })],
  [/^GET \/api\/weldagent\/agents\/[^/]+\/memories$/, () => ({ data: memories })],
  [
    /^POST \/api\/weldagent\/agents\/[^/]+\/chat$/,
    ({ url }) => ({
      data: { id: CHAT, name: 'Chat', moduleKey: null, agentId: url.pathname.split('/')[4], isPinned: false, lastMessageAt: minutesAgo(8), messageCount: messages.length, createdAt: daysAgo(30) },
    }),
  ],
  [`GET /api/weldagent/conversations/${CHAT}/messages`, () => ({ data: messages })],
  ['GET /api/weldagent/conversations', () => ({ data: [] })],
  ['GET /api/weldagent/approvals', () => ({ data: [] })],
  ['GET /api/weldagent/routines', () => ({ data: routines })],
]

// The mouse rests in the empty part of the app menu.
const restMouse = async (page) => page.mouse.move(200, 760)

export default [
  appShot('weldagent', 1, "Velvoort's workspace agents: service, dealer sales, invoices, warranty and stock", '/agents', 'text=Service assistant', {
    mockRoutes: velvoort(handlers),
    steps: restMouse,
  }),
  appShot('weldagent', 2, 'The service assistant finds a pattern in E30 tickets, shows it in a chart and drafts the replies', `/agents/${SERVICE}`, 'text=E30 tickets per week, by production batch', {
    mockRoutes: velvoort(handlers),
    steps: async (page) => {
      // The chart draws after its bars are measured.
      await page.locator('.recharts-bar-rectangle path').first().waitFor({ state: 'attached' })
      await page.waitForTimeout(800)
      await restMouse(page)
    },
  }),
  appShot('weldagent', 3, "The service assistant's instructions, written in plain language", `/agents/${SERVICE}?settings=general`, 'text=Mistral Large 4', {
    mockRoutes: velvoort(handlers),
    steps: async (page) => {
      const sheet = page.getByRole('dialog')
      // The sheet focuses its first tab on open; a click on its subtitle takes the focus ring away.
      await sheet.getByText(/How this agent works/).click()
      // Down to the instructions.
      await sheet.getByText('Instructions', { exact: true }).evaluate((el) => el.scrollIntoView({ block: 'start' }))
      await page.waitForTimeout(600)
      await restMouse(page)
    },
  }),
]
