// WeldKnow: a teamspace page (weldknow/index.md), the block menu (weldknow/write-pages.md) and
// the assistant (weldknow/today.md).
// A page is edited live in its room (ADR KNOW-005): the shots stand in for the room with a
// socket that asks this browser to seed it from the stored page, then lets it in, as an
// empty room does. Two teammates are on the page.
import { daysAgo, fixtures, hoursAgo, minutesAgo, moduleShot } from './shot.mjs'
import { knowAssistantRoutes } from './weldknow-assistant.mjs'

const ME = 'usr_alex'

const space = (id, name, kind, extra = {}) => ({
  id,
  name,
  description: null,
  icon: null,
  color: null,
  kind,
  ownerId: kind === 'personal' ? ME : null,
  visibility: kind === 'personal' ? 'private' : 'open',
  isDefault: false,
  sortOrder: 0,
  createdBy: ME,
  createdAt: daysAgo(300),
  updatedAt: daysAgo(2),
  deletedAt: null,
  role: 'owner',
  isMember: true,
  canRead: true,
  canWrite: true,
  canManage: true,
  memberCount: kind === 'personal' ? 1 : 14,
  ...extra,
})

export const spaces = [
  space('ksp_private', 'Private', 'personal'),
  space('ksp_handbook', 'Studio handbook', 'team', { sortOrder: 1, role: 'editor', canManage: false }),
  space('ksp_clients', 'Client projects', 'team', { sortOrder: 2, memberCount: 9 }),
  space('ksp_sales', 'Sales and marketing', 'team', { sortOrder: 3, role: 'editor', canManage: false, memberCount: 6 }),
]

// [id, space, parent, title, icon, updated]
const pages = [
  ['kpg_notes', 'ksp_private', null, '1:1 notes', null, daysAgo(1)],
  ['kpg_reading', 'ksp_private', null, 'Reading list', null, daysAgo(12)],
  ['kpg_welcome', 'ksp_handbook', null, 'Welcome to Acme Studio', '👋', daysAgo(30)],
  ['kpg_howwework', 'ksp_handbook', null, 'How we work', '🧭', minutesAgo(8)],
  ['kpg_meetings', 'ksp_handbook', 'kpg_howwework', 'Meetings and rituals', null, daysAgo(4)],
  ['kpg_remote', 'ksp_handbook', 'kpg_howwework', 'Working remotely', null, daysAgo(9)],
  ['kpg_feedback', 'ksp_handbook', 'kpg_howwework', 'Giving feedback', null, daysAgo(15)],
  ['kpg_leave', 'ksp_handbook', null, 'Holidays and leave', '🌴', daysAgo(21)],
  ['kpg_tools', 'ksp_handbook', null, 'Tools we use', '🛠️', daysAgo(6)],
  ['kpg_kickoff', 'ksp_clients', null, 'Project kick-off checklist', '✅', daysAgo(3)],
  ['kpg_handover', 'ksp_clients', null, 'Design handover', null, daysAgo(11)],
  ['kpg_voice', 'ksp_sales', null, 'Brand voice', null, daysAgo(18)],
  ['kpg_pricing', 'ksp_sales', null, 'Pricing FAQ', '💶', hoursAgo(20)],
]

export const tree = pages.map(([id, spaceId, parentId, title, icon, updatedAt], position) => ({ id, spaceId, parentId, position, title, icon, updatedAt }))

const text = (t) => [{ type: 'text', text: t, styles: {} }]
const bold = (t) => [{ type: 'text', text: t, styles: { bold: true } }]

/** The body of "How we work", as BlockNote blocks. */
const howWeWork = [
  { type: 'paragraph', content: text('This is how the studio runs from week to week: when we meet, where decisions are written down, and what we expect from each other. New here? Read it in your first week, and ask in #studio when something is unclear.') },
  { type: 'heading', props: { level: 2 }, content: text('Our week') },
  { type: 'bulletListItem', content: [...bold('Monday'), ...text(': planning at 9:30, everyone in the studio or on the call')] },
  { type: 'bulletListItem', content: [...bold('Wednesday'), ...text(': design critique, one project per week')] },
  { type: 'bulletListItem', content: [...bold('Friday'), ...text(': demo of what shipped, then drinks')] },
  { type: 'heading', props: { level: 2 }, content: text('Writing things down') },
  { type: 'paragraph', content: text('Decisions go in the project page, not in chat. If it is not in WeldKnow, it did not happen. Link related pages with @ so the next person finds them.') },
  { type: 'heading', props: { level: 2 }, content: text('Before you go on holiday') },
  { type: 'checkListItem', props: { checked: true }, content: text('Hand over open client questions') },
  { type: 'checkListItem', props: { checked: true }, content: text('Set your out-of-office reply') },
  { type: 'checkListItem', props: { checked: false }, content: text('Add your days to the team calendar') },
  { type: 'paragraph', content: [] },
]

const line = (type, words, props) => ({ type, props, content: text(words) })
/** The pages WeldKnow asks something about (./weldknow-assistant.mjs). */
const BODIES = {
  kpg_howwework: howWeWork,
  kpg_pricing: [
    line('paragraph', 'What we answer when a client asks what something costs. All prices are without VAT.'),
    line('heading', 'Workshops', { level: 2 }),
    line('paragraph', 'A brand workshop costs €1,200.'),
    line('paragraph', 'It takes a morning, for up to eight people, at our studio or at the client.'),
  ],
  kpg_kickoff: [
    line('checkListItem', 'Plan the kick-off with the client'),
    line('checkListItem', 'Quote the workshop at €1,200'),
    line('checkListItem', 'Make the project in WeldFlow'),
  ],
  kpg_remote: [line('paragraph', 'Work from where you like on Tuesdays and Thursdays.'), line('paragraph', 'Ask for leave a week ahead.')],
  kpg_leave: [line('paragraph', 'Everyone has 25 days a year.'), line('paragraph', 'Ask for leave two weeks ahead.'), line('paragraph', 'Your request goes to the person you work for.')],
}

export const page = (id) => {
  const node = tree.find((n) => n.id === id) ?? tree[3]
  return {
    id: node.id,
    spaceId: node.spaceId,
    parentId: node.parentId,
    position: node.position,
    title: node.title,
    contentJson: BODIES[node.id] ?? [{ type: 'paragraph', content: [] }],
    contentText: null,
    icon: node.icon,
    coverImage: null,
    isLocked: false,
    createdBy: ME,
    lastEditedBy: ME,
    createdAt: daysAgo(90),
    updatedAt: node.updatedAt,
    deletedAt: null,
  }
}

export const favorites = [
  { id: 'kfv_1', pageId: 'kpg_kickoff', position: 0, title: 'Project kick-off checklist', icon: '✅', spaceId: 'ksp_clients' },
  { id: 'kfv_2', pageId: 'kpg_pricing', position: 1, title: 'Pricing FAQ', icon: '💶', spaceId: 'ksp_sales' },
]

const peers = [
  { clientId: 'c_sam', userId: 'usr_sam', name: 'Sam Okafor', picture: null, color: '#0ea5e9', canEdit: true },
  { clientId: 'c_lena', userId: 'usr_lena', name: 'Lena Vogel', picture: null, color: '#f97316', canEdit: true },
]

/** Stands in for the page's room: the first one in seeds it from the stored page, then joins `peers`. */
export async function fakeRoom(page, peers) {
  await page.routeWebSocket(/\/api\/knowledge\/connect/, (ws) => {
    ws.send(JSON.stringify({ type: 'welcome', clientId: 'c_alex', canEdit: true, epoch: null, seed: true }))
    ws.onMessage((message) => {
      if (typeof message === 'string') {
        if (message.includes('"seeded"')) {
          ws.send(JSON.stringify({ type: 'seeded', epoch: 'ep_help' }))
          ws.send(JSON.stringify({ type: 'peers', peers }))
        }
        return
      }
      // A sync step 1 (tag 0, step 0) is answered with step 2: the room has nothing this browser lacks.
      if (message[0] === 0 && message[1] === 0) ws.send(Buffer.from([0, 1, 2, 0, 0]))
    })
  })
}

const api = fixtures([
  ...knowAssistantRoutes,
  ['GET /api/knowledge/spaces', () => ({ data: spaces })],
  ['GET /api/knowledge/pages/tree', () => ({ data: tree })],
  ['GET /api/knowledge/favorites', () => ({ data: favorites })],
  [/^POST \/api\/knowledge\/pages\/[^/]+\/session$/, () => ({ data: { ticket: 'tkt_help', canEdit: true, color: '#8b5cf6' } })],
  [/^GET \/api\/knowledge\/pages\/[^/]+$/, ({ url }) => ({ data: page(url.pathname.split('/').pop()) })],
  [/^(PATCH|PUT) \/api\/knowledge\/pages\/[^/]+/, ({ url }) => ({ data: page(url.pathname.split('/')[4]) })],
])

export const mockRoutes = async (page, env) => {
  await fakeRoom(page, peers)
  await api(page, env)
}

const ready = 'text=Writing things down'

/** Waits for the live editor (the room let this browser in). */
async function openLive(page) {
  await page.waitForSelector('[contenteditable="true"]', { timeout: 30_000 })
  await page.waitForTimeout(1000)
}

export default [
  moduleShot('weldknow-today.png', '/weldknow', 'text=Does a brand workshop cost', { mockRoutes }),
  moduleShot('weldknow-answer.png', '/weldknow?ask=How%20do%20I%20ask%20for%20leave%3F', 'text=Ask for leave two weeks ahead', { mockRoutes }),
  moduleShot('weldknow-questions.png', '/weldknow/questions', 'text=Monday planning', { mockRoutes }),
  moduleShot('weldknow-done.png', '/weldknow/done', 'text=Tools we use', { mockRoutes }),
  moduleShot('weldknow-page.png', '/weldknow/page/kpg_howwework', ready, {
    mockRoutes,
    steps: async (page) => {
      await openLive(page)
      // Fold open the sub-pages of "How we work" in the sidebar.
      // (The row's hover buttons lie over the arrow, so the click goes to the arrow itself.)
      await page.getByRole('button', { name: 'Expand', exact: true }).first().dispatchEvent('click')
      await page.mouse.move(1300, 800)
      await page.waitForTimeout(600)
    },
  }),
  moduleShot('weldknow-block-menu.png', '/weldknow/page/kpg_howwework', ready, {
    mockRoutes,
    steps: async (page) => {
      await openLive(page)
      // A new line under the "Our week" heading, then "/" for the block menu.
      await page.getByText('Our week', { exact: true }).click()
      await page.keyboard.press('End')
      await page.keyboard.press('Enter')
      await page.keyboard.type('/')
      await page.waitForTimeout(800)
    },
  }),
]
