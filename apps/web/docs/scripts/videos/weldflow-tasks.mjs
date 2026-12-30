/**
 * Support video: "How to break a task into subtasks" (WeldFlow).
 * Embedded in src/content/weldflow/tasks.md.
 */
import { mockApi } from '../mock-api.mjs'
import { daysAgo, daysFromNow, list, minutesAgo } from '../screenshots/shot.mjs'

const PROJECT = 'prj_website'
const NEW_TASK = 'Launch the online shop'
const SUBTASKS = ['Add the products', 'Test the checkout', 'Write the delivery page']

const PEOPLE = {
  alex: { id: 'usr_alex', name: 'Alex Morgan', email: 'alex@example.com' },
  priya: { id: 'usr_priya', name: 'Priya Shah', email: 'priya@example.com' },
  daniel: { id: 'usr_daniel', name: 'Daniel Okafor', email: 'daniel@example.com' },
  mia: { id: 'usr_mia', name: 'Mia Chen', email: 'mia@example.com' },
}

const project = (id, name, color, icon) => ({
  id, name, color, icon, workspaceId: 'ws_preview', description: null, status: 'active', priority: 'medium',
  health: 'on_track', derivedStatus: 'active', progress: 22, derivedProgress: 22, startDate: null, endDate: null,
  createdAt: daysAgo(40), updatedAt: daysAgo(1), canWrite: true, isAdmin: true, clientName: null,
})

const projects = [
  project('prj_onboarding', 'Customer Onboarding', 'bg-green-500', 'Layers'),
  project(PROJECT, 'Website Relaunch', 'bg-blue-500', 'Target'),
  project('prj_marketing', 'Marketing Campaign', 'bg-orange-500', 'Zap'),
]

function task(number, title, { status = 'todo', priority = 'medium', due = null, who = null, parentTaskId = null, created = daysAgo(12) } = {}) {
  const assignees = who ? [PEOPLE[who]] : []
  return {
    id: `tsk_${number}`,
    workspaceId: 'ws_preview',
    projectId: PROJECT,
    parentTaskId,
    stageId: `stg_${status}`,
    number,
    title,
    description: null,
    status,
    priority,
    progress: 0,
    labels: [],
    tags: [],
    dependsOn: [],
    blocks: [],
    attachments: [],
    assigneeId: assignees[0]?.id ?? null,
    assigneeIds: assignees.map((p) => p.id),
    assignee: assignees[0] ?? null,
    assignees,
    dueDate: due === null ? undefined : daysFromNow(due),
    position: number,
    isBillable: false,
    project: { id: PROJECT, name: 'Website Relaunch' },
    createdAt: created,
    updatedAt: created,
  }
}

const seedTasks = () => [
  task(118, 'Review homepage copy', { status: 'in_progress', priority: 'high', due: 1, who: 'alex' }),
  task(119, 'Design product page', { status: 'in_progress', priority: 'high', due: 4, who: 'mia' }),
  task(122, 'Set up redirects for old URLs', { due: 8, who: 'daniel' }),
  task(123, 'Write FAQ section', { priority: 'low', due: 10, who: 'priya' }),
  task(125, 'Test the contact form', { due: 12, who: 'daniel' }),
  task(114, 'Pick the photo set', { status: 'done', due: -6, who: 'mia' }),
]

const stages = [
  ['todo', 'To Do', '#94a3b8'],
  ['in_progress', 'In Progress', '#3b82f6'],
  ['review', 'Review', '#f59e0b'],
  ['done', 'Done', '#10b981'],
].map(([systemStatus, name, color], position) => ({ id: `stg_${systemStatus}`, projectId: PROJECT, name, color, position, systemStatus }))

const members = Object.values(PEOPLE).map((user, i) => ({
  id: `pm_${i}`, projectId: PROJECT, userId: user.id, role: i === 0 ? 'admin' : 'member', isActive: true, joinedAt: daysAgo(40), user,
}))

async function mockRoutes(page, env) {
  const tasks = seedTasks()
  const add = ({ json }) => {
    const created = task(130 + tasks.length, json.title, {
      status: json.status ?? 'todo',
      priority: json.priority ?? 'medium',
      parentTaskId: json.parentTaskId ?? null,
      created: minutesAgo(0),
    })
    tasks.push(created)
    return { data: created }
  }
  const subtasksOf = (id) => tasks.filter((t) => t.parentTaskId === id)

  // The project's chat has nothing to do with this and would take half the screen.
  await page.addInitScript(() => localStorage.setItem('project-chat-panel-open', 'false'))
  await mockApi(page, new URL(env.platformBase).origin, [
    ['GET /api/projects', () => list(projects)],
    [/^GET \/api\/projects\/[^/]+$/, () => ({ data: projects.find((p) => p.id === PROJECT) })],
    [/^GET \/api\/projects\/[^/]+\/permissions$/, () => ({ data: { role: 'admin', canRead: true, canWrite: true, isAdmin: true } })],
    [
      'GET /api/tasks',
      ({ url }) => {
        const parent = url.searchParams.get('parentTaskId')
        return list(parent ? subtasksOf(parent) : tasks)
      },
    ],
    ['POST /api/tasks', add],
    [`POST /api/tasks/projects/${PROJECT}`, add],
    [/^GET \/api\/tasks\/[^/]+$/, ({ url }) => ({ data: tasks.find((t) => url.pathname.endsWith(`/${t.id}`)) })],
    [/^GET \/api\/tasks\/[^/]+\/subtasks$/, ({ url }) => ({ data: subtasksOf(url.pathname.split('/')[3]) })],
    ['GET /api/task-comments', () => list([])],
    ['GET /api/project-pipeline-stages', () => ({ data: stages })],
    ['GET /api/project-labels', () => list([])],
    ['GET /api/project-members', () => list(members)],
    ['GET /api/team-members', () => list(Object.values(PEOPLE).map((p) => ({ ...p, id: p.id.replace('usr', 'mem'), userId: p.id, role: 'member', status: 'active', picture: null })))],
  ])
}

async function run(d, page) {
  await d.caption('In your project, click **Add Task**')
  await d.click(page.getByRole('button', { name: 'Add Task' }).first())

  const dialog = page.getByRole('dialog').first()
  await d.caption('Type the name of the task')
  await d.type(dialog.getByPlaceholder('Task name...'), NEW_TASK)

  await d.caption('Click **Create task**')
  await d.click(dialog.getByRole('button', { name: 'Create task' }))

  await d.caption('Click the task to open it')
  await d.click(page.getByText(NEW_TASK, { exact: true }).first())

  d.keepVisible(page.getByPlaceholder('Subtask title, press Enter to add'), page.getByRole('button', { name: 'Add subtask' }))
  await d.caption('Under **Subtasks**, click **Add subtask**')
  await d.click(page.getByRole('button', { name: 'Add subtask' }))

  await d.caption('Type a step and press **Enter**, then type the next one')
  const field = page.getByPlaceholder('Subtask title, press Enter to add')
  for (const title of SUBTASKS) {
    await field.scrollIntoViewIfNeeded()
    await d.write(title)
    await page.keyboard.press('Enter')
    await d.pause(500)
  }
  await page.getByText(SUBTASKS.at(-1), { exact: true }).last().waitFor({ state: 'visible' })

  await d.caption('Your task is now split into small steps to tick off')
  await d.moveTo(page.getByText(SUBTASKS[0], { exact: true }).last())
}

export default {
  name: 'weldflow-tasks',
  app: 'weldflow',
  url: (env) => `${env.platformBase}/preview/weldflow/project/${PROJECT}/tasks`,
  readySelector: 'text=Design product page',
  intro: { title: 'How to break a task into subtasks', subtitle: 'Add a task to a project and split it into steps' },
  outro: { title: "That's it", subtitle: 'More guides at help.weldsuite.eu' },
  mockRoutes,
  run,
}
