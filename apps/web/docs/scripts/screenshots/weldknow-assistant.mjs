// What WeldKnow's assistant answers in the shots of weldknow/today.md: `/api/knowledge/assistant/*`.
import { daysAgo, hoursAgo } from './shot.mjs'

const API = '/api/knowledge/assistant'

export const members = [
  ['usr_alex', 'Alex Morgan'],
  ['usr_sam', 'Sam Okafor'],
  ['usr_lena', 'Lena Vogel'],
  ['usr_noor', 'Noor de Wit'],
].map(([userId, name], n) => ({ id: `mem_${n}`, userId, name, email: `${userId.slice(4)}@example.com`, picture: null, role: 'MEMBER', status: 'ACTIVE', createdAt: daysAgo(300) }))

const edit = (over) => ({
  pageId: 'kpg_pricing', title: 'Pricing FAQ', icon: '💶', updatedAt: daysAgo(140), editedBy: 'usr_lena', before: 'A brand workshop costs €1,200.', after: 'A brand workshop costs €1,450.', canWrite: true, ...over,
})

const question = (id, kind, text, over) => ({
  id, status: 'open', kind, text, area: 'work', sources: [], edits: [], page: null, askedBy: null, userId: 'usr_alex', at: hoursAgo(3), outcome: null, ...over,
})

export const questions = [
  question('kq_price', 'change', 'Does a brand workshop cost €1,450 now?', {
    area: 'customers',
    sources: [{ app: 'weldmeet', title: 'Monday planning', at: daysAgo(1), url: null, quote: 'From January a brand workshop is 1,450 euros, also for existing clients.' }],
    edits: [edit(), edit({ pageId: 'kpg_kickoff', title: 'Project kick-off checklist', icon: '✅', before: 'Quote the workshop at €1,200', after: 'Quote the workshop at €1,450' })],
  }),
  question('kq_leave', 'conflict', 'How many days ahead do we ask for leave?', {
    area: 'office',
    edits: [
      edit({ pageId: 'kpg_remote', title: 'Working remotely', icon: null, before: 'Ask for leave a week ahead.', after: 'Ask for leave two weeks ahead.', updatedAt: daysAgo(210), editedBy: 'usr_sam' }),
      edit({ pageId: 'kpg_leave', title: 'Holidays and leave', icon: '🌴', before: 'Ask for leave two weeks ahead.', after: 'Ask for leave a week ahead.', updatedAt: daysAgo(21), editedBy: 'usr_noor' }),
    ],
  }),
  question('kq_print', 'gap', 'Which printer do we use for posters?', { askedBy: 'usr_sam' }),
  question('kq_launch', 'draft', 'Shall I keep how we launched the Northfield website?', {
    sources: [{ app: 'weldflow', title: 'Northfield website', at: daysAgo(2), url: null, quote: null }],
    page: {
      title: 'Launching a website',
      spaceId: 'ksp_clients',
      spaceName: 'Client projects',
      body: '## Before the launch\n\n- Test every form with the client\n- Lower the DNS lifetime two days ahead\n\n## On the day\n\n- Launch before noon, never on a Friday\n- Check the redirects of the old site',
    },
  }),
]

const done = (id, what, why, params, at, over = {}) => ({ id, what, why, params, entityType: 'knowledge_page', entityId: 'kpg_pricing', at, canUndo: true, undone: false, ...over })

export const doneItems = [
  done('kd_1', 'fact_updated', 'profile', { title: 'Welcome to Acme Studio', after: 'Call Sam on +31 20 555 0177', from: 'Sam Okafor' }, hoursAgo(5)),
  done('kd_2', 'page_changed', 'told', { title: 'Tools we use', after: 'We share files with clients through WeldDrive', from: null }, daysAgo(1)),
  done('kd_3', 'page_written', 'answer', { title: 'Sending a parcel to a client', after: null, from: null }, daysAgo(2)),
  done('kd_4', 'page_changed', 'weldmeet', { title: 'Meetings and rituals', after: 'The design critique starts at 14:00', from: 'Studio planning' }, daysAgo(4)),
  done('kd_5', 'page_changed', 'answer', { title: 'Brand voice', after: 'We write “you”, never “the client”', from: null }, daysAgo(6), { canUndo: false, undone: true }),
]

const counts = { answered: 38, unanswered: 2, pages: 14 }

export const today = {
  answers: counts,
  questions,
  told: [],
  check: { pageId: 'kpg_tools', title: 'Tools we use', line: 'We plan our work in WeldFlow.', at: daysAgo(190) },
  done: doneItems.slice(0, 3),
  empty: false,
  lookDue: false,
}

const source = (pageId, title, icon, passage, over = {}) => ({ pageId, title, icon, spaceId: 'ksp_handbook', spaceName: 'Studio handbook', keeper: 'usr_noor', updatedAt: daysAgo(21), passage, ...over })

const answer = {
  telling: false,
  answered: true,
  pagesOnly: false,
  parts: [
    { text: 'Ask for leave two weeks ahead, in WeldHR.', sources: [0] },
    { text: 'Before you go, hand over open client questions and set your out-of-office reply.', sources: [1] },
  ],
  sources: [
    source('kpg_leave', 'Holidays and leave', '🌴', 'Ask for leave two weeks ahead, in WeldHR.'),
    source('kpg_howwework', 'How we work', '🧭', 'Before you go on holiday: hand over open client questions, set your out-of-office reply.', { keeper: 'usr_alex', updatedAt: hoursAgo(2) }),
  ],
  next: { label: 'Ask for leave', prompt: 'Help me ask for leave' },
  people: ['usr_noor'],
}

export const settings = {
  tasks: { answerTeam: 'auto', keepFacts: 'auto', changePages: 'ask', writePages: 'ask' },
  people: { work: [], customers: ['usr_lena'], office: ['usr_noor'] },
  fallbackDays: 2,
  spaces: [
    { id: 'ksp_handbook', name: 'Studio handbook', icon: null, visibility: 'open', memberCount: 14, pageCount: 7, team: true, customers: false },
    { id: 'ksp_clients', name: 'Client projects', icon: null, visibility: 'closed', memberCount: 9, pageCount: 2, team: true, customers: false },
    { id: 'ksp_sales', name: 'Sales and marketing', icon: null, visibility: 'open', memberCount: 6, pageCount: 2, team: true, customers: true },
  ],
}

export const knowAssistantRoutes = [
  [`GET ${API}/today`, () => ({ data: today })],
  [`GET ${API}/questions`, () => ({ data: questions })],
  [/^GET \/api\/knowledge\/assistant\/questions\/.+$/, ({ url }) => ({ data: { ...questions.find((q) => url.pathname.endsWith(q.id)), current: true } })],
  [`GET ${API}/done`, () => ({ data: { items: doneItems, hasMore: false, answers: counts } })],
  [`GET ${API}/settings`, () => ({ data: settings })],
  [`POST ${API}/ask`, () => ({ data: answer })],
  ['GET /api/team-members', () => ({ data: members, pagination: { totalCount: members.length, hasMore: false, cursor: null } })],
]
