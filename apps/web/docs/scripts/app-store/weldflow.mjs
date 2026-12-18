// WeldFlow's App Store images: Velvoort's Cargo C3 launch on a board, every
// project the company runs, a launch task opened with its details, and the
// CEO's own task list. Data from `./company.mjs`.
import { member } from './company.mjs'
import { appShot, daysAgo, daysFromNow, hoursAgo, list, velvoort } from './shot.mjs'

const C3 = 'prj_cargo_c3'

/** A project row as `GET /api/projects` returns it. */
function project(id, name, color, icon, { status = 'active', health = 'on-track', progress = 0, priority = 'medium', start = -60, end = 60, owner } = {}) {
  return {
    id,
    workspaceId: 'ws_preview',
    name,
    description: null,
    status,
    priority,
    health: health.replace('-', '_'),
    derivedStatus: health,
    progress,
    derivedProgress: progress,
    color,
    icon,
    startDate: daysFromNow(start),
    endDate: daysFromNow(end),
    createdAt: daysAgo(-start),
    updatedAt: hoursAgo(3),
    projectManagerId: owner,
    canWrite: true,
    isAdmin: true,
    clientName: null,
    owner,
  }
}

const projects = [
  project(C3, 'Cargo C3 launch', 'bg-teal-500', 'Rocket', { progress: 46, priority: 'critical', start: -120, end: 84, owner: 'usr_chloe' }),
  project('prj_dealer_portal', 'Dealer portal v2', 'bg-blue-500', 'Globe', { progress: 71, priority: 'high', start: -95, end: 52, owner: 'usr_tomasz' }),
  project('prj_ride_app', 'Velvoort Ride app 3.0', 'bg-purple-500', 'Mobile', { progress: 38, priority: 'high', health: 'at-risk', start: -70, end: 118, owner: 'usr_lukas' }),
  project('prj_roadshow', 'Spring dealer roadshow', 'bg-orange-500', 'Truck', { progress: 24, priority: 'medium', start: -30, end: 97, owner: 'usr_joris' }),
  project('prj_checkout', 'Webshop checkout revamp', 'bg-green-500', 'Shopping', { progress: 88, priority: 'high', start: -110, end: 27, owner: 'usr_ravi' }),
  project('prj_iso', 'ISO 4210 recertification', 'bg-gray-500', 'Flag', { progress: 55, priority: 'high', health: 'at-risk', start: -45, end: 40, owner: 'usr_pieter' }),
  project('prj_eurobike', 'Eurobike 2027 stand', 'bg-amber-500', 'Star', { progress: 12, priority: 'medium', start: -14, end: 182, owner: 'usr_ines' }),
  project('prj_warehouse', 'Nieuwegein warehouse', 'bg-cyan-500', 'Package', { progress: 63, priority: 'medium', health: 'off-track', start: -80, end: 19, owner: 'usr_pieter' }),
  project('prj_firmware', 'Display firmware 2.4', 'bg-indigo-500', 'Code', { progress: 92, priority: 'medium', start: -64, end: 9, owner: 'usr_lukas' }),
  project('prj_catalogue', '2027 catalogue shoot', 'bg-pink-500', 'File', { progress: 34, priority: 'low', start: -21, end: 66, owner: 'usr_ines' }),
  project('prj_training', 'Dealer training 2027', 'bg-yellow-500', 'Users', { progress: 8, priority: 'low', start: -5, end: 75, owner: 'usr_mehmet' }),
  project('prj_service_plus', 'Service Plus for fleets', 'bg-red-500', 'Briefcase', { progress: 100, priority: 'medium', health: 'completed', status: 'completed', start: -150, end: -12, owner: 'usr_amira' }),
]

const projectById = (id) => projects.find((p) => p.id === id) ?? projects[0]

/** `{ id, name, email }`, the shape tasks and project members carry. */
const who = (id) => {
  const m = member(id)
  return { id: m.id, name: m.name, email: m.email }
}

const C3_TEAM = ['usr_chloe', 'usr_lukas', 'usr_pieter', 'usr_ines', 'usr_joris', 'usr_tomasz', 'usr_ravi', 'usr_mehmet', 'usr_sanne']

/** The project's owner, the next two people its admins, the rest members. */
function memberRole(isOwner, i) {
  if (isOwner) return 'owner'
  return i < 3 ? 'admin' : 'member'
}

function membersOf(projectId) {
  const p = projectById(projectId)
  const ids = projectId === C3 ? C3_TEAM : [p.owner, 'usr_sanne', 'usr_lukas'].filter((v, i, a) => a.indexOf(v) === i)
  return ids.map((userId, i) => ({
    id: `pm_${projectId}_${i}`,
    projectId,
    userId,
    role: memberRole(userId === p.owner, i),
    isActive: true,
    joinedAt: daysAgo(100 - i),
    createdAt: daysAgo(100 - i),
    updatedAt: daysAgo(2),
    user: who(userId),
  }))
}

const labels = [
  { id: 'lbl_frame', name: 'Frame & hardware', color: '#0d9488' },
  { id: 'lbl_battery', name: 'Battery', color: '#7c3aed' },
  { id: 'lbl_dealers', name: 'Dealers', color: '#2563eb' },
  { id: 'lbl_marketing', name: 'Marketing', color: '#ea580c' },
  { id: 'lbl_software', name: 'Software', color: '#0891b2' },
  { id: 'lbl_cert', name: 'Certification', color: '#dc2626' },
].map((l) => ({ ...l, projectId: C3, createdAt: daysAgo(110), updatedAt: daysAgo(110) }))

const stages = [
  ['stg_todo', 'To do', '#94a3b8', 'todo'],
  ['stg_progress', 'In progress', '#60a5fa', 'in_progress'],
  ['stg_review', 'In review', '#fcd34d', 'review'],
  ['stg_done', 'Done', '#34d399', 'done'],
].map(([id, name, color, systemStatus], position) => ({
  id, name, color, systemStatus, position, projectId: C3, createdAt: daysAgo(120), updatedAt: daysAgo(120),
}))

let seq = 0
/** A task in the `/api/tasks` shape. */
function task(projectId, number, title, assigneeId, { status = 'todo', priority = 'medium', due = null, start = null, labels: taskLabels = [], comments = 0, attachments = 0, hours = null, description = null, parentTaskId = null } = {}) {
  seq += 1
  const person = who(assigneeId)
  const p = projectById(projectId)
  return {
    id: `tsk_vv_${number}`,
    workspaceId: 'ws_preview',
    createdAt: daysAgo(40 - (seq % 20)),
    updatedAt: hoursAgo(seq),
    projectId,
    parentTaskId,
    title,
    description,
    number,
    status,
    stageId: stages.find((s) => s.systemStatus === status)?.id ?? null,
    priority,
    progress: status === 'done' ? 100 : 0,
    labels: taskLabels,
    tags: [],
    assigneeId: person.id,
    assigneeIds: [person.id],
    startDate: start === null ? null : daysFromNow(start),
    dueDate: due === null ? null : daysFromNow(due),
    completedAt: status === 'done' ? daysAgo(Math.max(1, -(due ?? -3))) : null,
    estimatedHours: hours,
    position: seq,
    isBillable: false,
    commentsCount: comments,
    attachmentsCount: attachments,
    project: { id: p.id, name: p.name },
    assignee: person,
    assignees: [person],
    dependsOn: [],
    blocks: [],
  }
}

const HINGE_DESCRIPTION =
  'The second hinge for the longer cargo box. Round one flexed 4 mm under a 90 kg load; the target is under 1.5 mm. ' +
  'Test both the cast and the welded version on the Cargo C3 frame from batch P2, then pick one before the tooling order goes out.'

const c3Tasks = [
  task(C3, 412, 'Order the hinge tooling', 'usr_pieter', { priority: 'high', due: 16, labels: ['lbl_frame'], comments: 2 }),
  task(C3, 418, 'Rain cover for the C3 box', 'usr_chloe', { priority: 'medium', due: 21, labels: ['lbl_frame'] }),
  task(C3, 421, 'C3 page on velvoort.eu', 'usr_tomasz', { priority: 'medium', due: 34, labels: ['lbl_marketing'] }),
  task(C3, 423, 'Dealer service manual', 'usr_mehmet', { priority: 'low', due: 48, labels: ['lbl_dealers'] }),
  task(C3, 403, 'Box hinge prototype 2', 'usr_lukas', { status: 'in_progress', priority: 'high', due: 3, labels: ['lbl_frame'], comments: 5, attachments: 3, description: HINGE_DESCRIPTION }),
  task(C3, 407, 'Range test, 750 Wh battery', 'usr_lukas', { status: 'in_progress', priority: 'high', due: 6, labels: ['lbl_battery'], comments: 3 }),
  task(C3, 409, 'Dealer launch kit', 'usr_ines', { status: 'in_progress', priority: 'medium', due: 12, labels: ['lbl_marketing'], attachments: 6 }),
  task(C3, 415, 'C3 profile in the Ride app', 'usr_ravi', { status: 'in_progress', priority: 'medium', due: 19, labels: ['lbl_software'] }),
  task(C3, 398, 'EN 17860 load test', 'usr_mehmet', { status: 'review', priority: 'urgent', due: 2, labels: ['lbl_cert'], comments: 4, attachments: 2 }),
  task(C3, 401, 'Dealer prices for 2027', 'usr_joris', { status: 'review', priority: 'high', due: 5, labels: ['lbl_dealers'], comments: 7 }),
  task(C3, 384, 'Frame geometry sign-off', 'usr_chloe', { status: 'done', priority: 'high', due: -18, labels: ['lbl_frame'], comments: 9 }),
  task(C3, 389, 'Battery supply contract', 'usr_pieter', { status: 'done', priority: 'high', due: -11, labels: ['lbl_battery'], attachments: 1 }),
  task(C3, 392, 'Book frame production slots', 'usr_pieter', { status: 'done', priority: 'medium', due: -7, labels: ['lbl_frame'] }),
]

const HINGE = c3Tasks.find((t) => t.number === 403)
HINGE.duration = 16 * 60

const hingeSubtasks = [
  task(C3, 404, 'Load test the cast hinge at 90 kg', 'usr_lukas', { status: 'done', due: -2, parentTaskId: HINGE.id }),
  task(C3, 405, 'Load test the welded hinge at 90 kg', 'usr_mehmet', { status: 'in_progress', due: 1, parentTaskId: HINGE.id }),
  task(C3, 406, 'Compare cost per unit with the supplier', 'usr_pieter', { due: 2, parentTaskId: HINGE.id }),
]

/** Sanne's own tasks across projects (My Tasks; she is the signed-in member). */
const myTasks = [
  task(C3, 431, 'Approve the C3 launch budget', 'usr_sanne', { status: 'in_progress', priority: 'urgent', due: 1 }),
  task(C3, 433, 'Approve 2027 dealer prices', 'usr_sanne', { status: 'review', priority: 'high', due: 5 }),
  task('prj_roadshow', 152, 'Confirm the roadshow dates', 'usr_sanne', { priority: 'high', due: 3 }),
  task('prj_warehouse', 77, 'Sign the warehouse lease', 'usr_sanne', { status: 'in_progress', priority: 'urgent', due: 2 }),
  task('prj_eurobike', 44, 'Pick the Eurobike stand size', 'usr_sanne', { priority: 'medium', due: 12 }),
  task('prj_iso', 63, 'Read the ISO 4210 audit', 'usr_sanne', { priority: 'medium', due: 8 }),
  task('prj_ride_app', 521, 'Decide on free theft alerts', 'usr_sanne', { priority: 'medium', due: 10 }),
  task('prj_catalogue', 91, 'Write the catalogue foreword', 'usr_sanne', { priority: 'low', due: 19 }),
  task('prj_dealer_portal', 240, 'Try the dealer order screen', 'usr_sanne', { priority: 'low', due: 24 }),
  task(C3, 386, 'Approve the C3 frame design', 'usr_sanne', { status: 'done', priority: 'high', due: -18 }),
  task('prj_service_plus', 58, 'Approve fleet service prices', 'usr_sanne', { status: 'done', priority: 'medium', due: -9 }),
]

const allTasks = [...c3Tasks, ...hingeSubtasks, ...myTasks]

function tasksFor(url) {
  const parent = url.searchParams.get('parentTaskId')
  if (parent) return allTasks.filter((t) => t.parentTaskId === parent)
  const projectId = url.searchParams.get('projectId')
  if (projectId === C3) return c3Tasks
  if (projectId) return []
  return c3Tasks
}

const permissions = { role: 'admin', canRead: true, canWrite: true, isAdmin: true }

const handlers = [
  ['GET /api/projects', () => list(projects)],
  [/^GET \/api\/projects\/[^/]+\/permissions$/, () => ({ data: permissions })],
  [/^GET \/api\/projects\/[^/]+$/, ({ url }) => ({ data: projectById(url.pathname.split('/').pop()) })],
  ['GET /api/project-members', ({ url }) => list(membersOf(url.searchParams.get('projectId') ?? C3))],
  ['GET /api/project-labels', () => list(labels)],
  ['GET /api/project-pipeline-stages', () => ({ data: stages })],
  ['GET /api/my-tasks', () => list(myTasks)],
  ['GET /api/tasks', ({ url }) => list(tasksFor(url))],
  [/^GET \/api\/tasks\/[^/]+\/subtasks$/, ({ url }) => list(allTasks.filter((t) => t.parentTaskId === url.pathname.split('/')[3]))],
  [/^GET \/api\/tasks\/[^/]+$/, ({ url }) => ({ data: allTasks.find((t) => t.id === url.pathname.split('/').pop()) ?? HINGE })],
  ['GET /api/task-comments', () => list([])],
]

/** The project chat opens beside a project's tabs; close it so the work has the room. */
async function closeProjectChat(page) {
  const closeChat = page.getByRole('button', { name: 'Close project chat' })
  if (await closeChat.isVisible().catch(() => false)) await closeChat.click()
}

/**
 * Next to the open task the list has no room for label chips (they fold into
 * "+1"), so that shot's list leaves them out; the task itself keeps its label.
 */
const listWithoutLabels = [
  ['GET /api/tasks', ({ url }) => list(tasksFor(url).map((t) => (url.searchParams.get('parentTaskId') ? t : { ...t, labels: [] })))],
  ...handlers,
]

const restMouse = async (page) => page.mouse.move(1270, 790)

/** Folds the module sidebar away, so a wide screen gets the room. */
async function collapseSidebar(page) {
  await page.locator('[data-sidebar="trigger"]').first().click()
  await page.waitForTimeout(500)
}

export default [
  appShot('weldflow', 1, 'The Cargo C3 launch project on a board, with tasks in columns from to do to done', `/weldflow/project/${C3}/pipeline`, 'text=Box hinge prototype 2', {
    mockRoutes: velvoort(handlers),
    steps: async (page) => {
      await closeProjectChat(page)
      await restMouse(page)
    },
  }),
  appShot('weldflow', 2, 'All of Velvoort’s projects in one list, with their status, priority, progress, owner and due date', '/weldflow/projects', 'text=Nieuwegein warehouse', {
    mockRoutes: velvoort(handlers),
    steps: restMouse,
    settle: 1500,
  }),
  appShot('weldflow', 3, 'A Cargo C3 task opened beside the task list, with its description, details and subtasks', `/weldflow/project/${C3}/tasks`, 'text=Box hinge prototype 2', {
    mockRoutes: velvoort(listWithoutLabels),
    steps: async (page) => {
      await closeProjectChat(page)
      await collapseSidebar(page)
      await page.getByText('Box hinge prototype 2').first().click()
      await page.waitForSelector('text=Load test the welded hinge at 90 kg', { timeout: 30_000 })
      await restMouse(page)
    },
    settle: 1500,
  }),
  appShot('weldflow', 4, 'My Tasks: the CEO’s tasks across every project, with status, priority and due date', '/weldflow', 'text=Approve the C3 launch budget', {
    mockRoutes: velvoort(handlers),
    steps: restMouse,
  }),
]
