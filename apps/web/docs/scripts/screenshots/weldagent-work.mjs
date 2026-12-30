// The work an agent shows (weldagent/work.md): a spreadsheet open next to the chat, live.
// The sheet's room is a socket of its own here: it hands out the workbook below and
// confirms every edit, so the grid is the real one.
import { extend, hoursAgo, minutesAgo, moduleShot } from './shot.mjs'
import { mockRoutes as agentRoutes } from './weldagent.mjs'
import { fuller as weldchat } from './weldchat.mjs'

export const SHEET_ID = 'sht_tickets'
const CHAT = 'conv_work'
const MARK = '\u001e'
const visual = (spec) => `${MARK}visual:${JSON.stringify(spec)}${MARK}`

const HEAD = ['Customer', 'Open tickets', 'Solved', 'First reply (h)']
const ROWS = [
  ['Verhoeven Veiligheid', 3, 21, 2.1],
  ['Jansen & Zonen', 7, 18, 6.4],
  ['Kelders Papier', 1, 9, 1.8],
  ['Bouwmaterialen Rotterdam', 6, 30, 7.9],
  ['Van Dam Installaties', 1, 26, 3.2],
  ['De Groene Bakkerij', 0, 14, 1.4],
  ['Studio Noord', 2, 33, 2.6],
  ['Fietsen Van Loon', 0, 16, 2.9],
]
const TARGET = ['Over 4 hours', ...ROWS.map((row) => (row[3] > 4 ? 'Yes' : ''))]

const cells = [HEAD, ...ROWS].flatMap((row, r) =>
  row.map((v, c) => [r, c, r === 0 ? { v, s: '{"bold":true}' } : { v }]),
)
const snapshot = {
  version: 1,
  sheets: [
    {
      id: 'tab1',
      name: 'Tickets',
      rowCount: 200,
      colCount: 20,
      rows: { defaultSize: 21 },
      cols: { defaultSize: 100, sizes: [[0, 200], [1, 110], [2, 90], [3, 120], [4, 120]] },
      cells: [...cells, ...TARGET.map((v, r) => [r, 4, { v }])],
      freeze: { rows: 1, cols: 0 },
    },
  ],
}

export const work = {
  type: 'work',
  kind: 'sheet',
  id: SHEET_ID,
  title: 'Tickets per customer Q4',
  size: 9,
  finding: 'Two customers wait longer than our 4-hour target',
  detail: 'Jansen & Zonen and Bouwmaterialen Rotterdam have 13 of the 20 open tickets.',
  points: [
    { label: 'Jansen & Zonen waits 6.4 hours for a first reply', range: 'D3', tab: 'Tickets' },
    { label: 'Bouwmaterialen Rotterdam waits 7.9 hours', range: 'D5', tab: 'Tickets' },
    { label: 'Together they have 13 of the 20 open tickets', range: 'B2:B9', tab: 'Tickets' },
  ],
  next: [
    { label: 'Find out why', prompt: 'Find out why these two wait so long.' },
    { label: 'Make a task', prompt: 'Make a task to follow up on both customers.' },
  ],
  preview: [HEAD, ...ROWS.slice(0, 5)],
}
const column = {
  type: 'work-change',
  changeId: 'chg_target',
  kind: 'sheet',
  id: SHEET_ID,
  title: work.title,
  tab: 'Tickets',
  range: 'E1:E9',
  before: TARGET.map(() => [null]),
  after: TARGET.map((v) => [v || null]),
  proposal: true,
}

const message = (n, role, content, minutes) => ({
  id: `msg_w${n}`,
  conversationId: CHAT,
  role,
  content,
  toolInvocations: null,
  metadata: null,
  createdAt: minutesAgo(minutes),
})
export const reply = `${visual(work)}Most customers hear back within our 4-hour target. Two don't: Jansen & Zonen waits [6.4 hours](#D3) and Bouwmaterialen Rotterdam [7.9 hours](#D5). Together they have 13 of the [20 open tickets](#B2:B9).${visual(column)}`

const messages = [
  message(1, 'user', "Make a spreadsheet of this quarter's tickets per customer and show me where we're slow.", 9),
  message(2, 'assistant', reply, 8),
]

const sheet = {
  id: SHEET_ID,
  fileId: 'fil_tickets',
  name: work.title,
  folderId: null,
  projectId: null,
  createdAt: minutesAgo(9),
  updatedAt: minutesAgo(8),
  createdById: 'usr_alex',
  updatedById: 'usr_alex',
  role: 'owner',
  canEdit: true,
}

const api = extend(agentRoutes, [
  [
    /^POST \/api\/weldagent\/agents\/[^/]+\/chat$/,
    ({ url }) => ({
      data: { id: CHAT, name: 'Chat', moduleKey: null, agentId: url.pathname.split('/')[4], isPinned: false, lastMessageAt: minutesAgo(8), messageCount: messages.length, createdAt: hoursAgo(2) },
    }),
  ],
  [`GET /api/weldagent/conversations/${CHAT}/messages`, () => ({ data: messages })],
  [`GET /api/sheets/${SHEET_ID}`, () => ({ data: sheet })],
  [`POST /api/sheets/${SHEET_ID}/session`, () => ({ data: { ticket: 'tkt_help', canEdit: true, mode: 'edit', color: '#266df0' } })],
  [`GET /api/sheets/${SHEET_ID}/data-sources`, () => ({ data: [] })],
])

/** Stands in for the sheet's room: hands out the workbook and confirms every edit. */
async function fakeRoom(page) {
  await page.routeWebSocket(/\/api\/sheets\/connect/, (ws) => {
    let revision = 1
    ws.onMessage((raw) => {
      const msg = JSON.parse(String(raw))
      if (msg.type === 'hello') ws.send(JSON.stringify({ type: 'welcome', clientId: 'c_alex', revision, peers: [], canEdit: true, snapshot }))
      if (msg.type === 'submit') ws.send(JSON.stringify({ type: 'ack', batchId: msg.batchId, revision: ++revision }))
      if (msg.type === 'ping') ws.send(JSON.stringify({ type: 'pong' }))
    })
  })
}

export const mockRoutes = async (page, env) => {
  await api(page, env)
  await fakeRoom(page)
}

// The same work in a WeldChat channel: a card with who can open it.
const { preview: _cells, ...cardInRoom } = work
const inChannel = {
  id: 'msg_work',
  channelId: 'ch_general',
  content: `Two customers wait longer than our 4-hour target: Jansen & Zonen (6.4 hours) and Bouwmaterialen Rotterdam (7.9 hours).`,
  htmlContent: null,
  type: 'message',
  authorId: 'agt_1',
  authorName: 'Ticket triage',
  authorAvatar: null,
  authorType: 'agent',
  reactions: {},
  attachments: [],
  mentions: [],
  threadReplyCount: 0,
  isEdited: false,
  isPinned: false,
  createdAt: minutesAgo(3),
  updatedAt: minutesAgo(3),
  metadata: { visuals: [cardInRoom] },
}
const roomMembers = [
  ['user_alex', 'Alex Morgan'],
  ['user_priya', 'Priya Shah'],
  ['user_daniel', 'Daniel Okafor'],
].map(([userId, name]) => ({ id: `cm_${userId}`, userId, name, memberType: 'user', role: 'member' }))
const person = (userId, name) => ({ userId, name, email: null, picture: null })
const shares = []
const sharing = () => ({
  data: {
    owner: person('user_alex', 'Alex Morgan'),
    generalAccess: 'restricted',
    effectiveGeneralAccess: 'restricted',
    accessRole: 'owner',
    shares,
    inherited: [],
  },
})
const roomApi = extend(weldchat, [
  ['GET /api/channels/ch_general/messages', () => ({ data: { messages: [inChannel], hasMore: false } })],
  ['GET /api/channels/ch_general/members', () => ({ data: roomMembers })],
  [`GET /api/sheets/${SHEET_ID}`, () => ({ data: sheet })],
  [`POST /api/sheets/${SHEET_ID}/session`, () => ({ data: { ticket: 'tkt_help', canEdit: true, mode: 'edit', color: '#266df0' } })],
  [`GET /api/sheets/${SHEET_ID}/data-sources`, () => ({ data: [] })],
  ['GET /api/files/fil_tickets/shares', sharing],
  [
    /^PUT \/api\/files\/fil_tickets\/shares\//,
    ({ url }) => {
      shares.push({ ...person(url.pathname.split('/').pop(), ''), role: 'viewer', sharedBy: 'user_alex', createdAt: minutesAgo(0) })
      return sharing()
    },
  ],
])
export const roomRoutes = async (page, env) => {
  await roomApi(page, env)
  await fakeRoom(page)
}

// Home, with the same work and two others ready.
const readyWork = (n, agentName, item) => ({
  messageId: `msg_r${n}`,
  conversationId: `cnv_r${n}`,
  agentId: `agt_${n}`,
  agentName,
  createdAt: minutesAgo(n * 40),
  work: item,
})
const homeApi = extend(api, [
  ['GET /api/user-preferences', () => ({ data: { uiPreferences: {} } })],
  [
    'GET /api/weldagent/ready',
    () => ({
      data: {
        work: [
          readyWork(1, 'Ticket triage', work),
          readyWork(2, 'Lead researcher', {
            type: 'work',
            kind: 'presentation',
            id: 'prs_leads',
            title: 'New leads in October',
            size: 8,
            finding: 'Three leads look like your best customers',
          }),
        ],
        approvals: [{ agentId: 'agt_3', agentName: 'Invoice chaser', count: 2 }],
      },
    }),
  ],
])
export const homeRoutes = async (page, env) => {
  await homeApi(page, env)
  await fakeRoom(page)
}

const openWork = async (page) => {
  await page.getByRole('button', { name: `Open ${work.title}` }).click()
  await page.getByTestId('sheet-grid').waitFor()
}

const openFullWidth = async (page) => {
  await openWork(page)
  await page.getByRole('button', { name: 'Full width' }).click()
  await page.getByTestId('work-lead').waitFor()
}

export default [
  moduleShot('weldagent-work-next-to-chat.png', '/agents/agt_1', 'text=Most customers hear back', { mockRoutes, steps: openWork }),
  moduleShot('weldagent-work-in-weldchat.png', '/weldchat/ch_general', 'text=Two customers wait longer', { mockRoutes: roomRoutes, selector: '[data-video-frame]' }),
  moduleShot('weldagent-work-full-width.png', '/agents/agt_1', 'text=Most customers hear back', { mockRoutes, steps: openFullWidth }),
  moduleShot('weldagent-ready-for-you.png', '/', 'text=Ready for you', { mockRoutes: homeRoutes, selector: '[data-testid="home-ready"]' }),
]
