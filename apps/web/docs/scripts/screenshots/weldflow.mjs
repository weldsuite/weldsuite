// WeldFlow: My Tasks (weldflow/index.md), a project's Tasks tab
// (weldflow/tasks.md) and the new project dialog (weldflow/create-project.md). The fixtures come from the support video
// (`../videos/weldflow-my-tasks.mjs`); `extend` adds more tasks, people and a
// project's task list.
import myTasksVideo from '../videos/weldflow-my-tasks.mjs'
import { daysFromNow, list, moduleShot } from './shot.mjs'

/** Answers `handlers` first and hands every other call on to `base` (a video's `mockRoutes`). */
const extend = (base, handlers) => async (page, env) => {
  await base(page, env)
  const platformOrigin = new URL(env.platformBase).origin
  await page.route(
    (url) => url.pathname.startsWith('/api/') && url.origin !== platformOrigin,
    async (route) => {
      const request = route.request()
      const url = new URL(request.url())
      const signature = `${request.method()} ${url.pathname}`
      const match = handlers.find(([m]) => (typeof m === 'string' ? m === signature : m.test(signature)))
      if (!match) return route.fallback()
      const body = await match[1]({ url })
      await route.fulfill({
        status: 200,
        headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
    },
  )
}

const PEOPLE = {
  alex: { id: 'usr_alex', name: 'Alex Morgan', email: 'alex@acme.example' },
  priya: { id: 'usr_priya', name: 'Priya Shah', email: 'priya@acme.example' },
  daniel: { id: 'usr_daniel', name: 'Daniel Okafor', email: 'daniel@acme.example' },
  mia: { id: 'usr_mia', name: 'Mia Chen', email: 'mia.chen@acme.example' },
}

const PROJECTS = {
  prj_onboarding: 'Customer Onboarding',
  prj_website: 'Website Relaunch',
  prj_marketing: 'Q4 Marketing Campaign',
}

let seq = 0
function task(title, projectId, number, { status = 'todo', priority = 'medium', due = null, who = 'alex' } = {}) {
  const person = PEOPLE[who]
  seq += 1
  return {
    id: `tsk_shot_${seq}`,
    workspaceId: 'ws_preview',
    createdAt: '2026-01-12T09:00:00.000Z',
    updatedAt: '2026-01-12T09:00:00.000Z',
    projectId,
    title,
    number,
    status,
    priority,
    progress: 0,
    labels: [],
    tags: [],
    assigneeId: person.id,
    assigneeIds: [person.id],
    dueDate: due === null ? undefined : daysFromNow(due),
    position: seq,
    isBillable: false,
    project: { id: projectId, name: PROJECTS[projectId] },
    assignee: person,
    assignees: [person],
  }
}

const myTasks = [
  task('Review homepage copy', 'prj_website', 118, { status: 'in_progress', priority: 'high', due: 1 }),
  task('Approve the new navigation', 'prj_website', 126, { priority: 'urgent', due: 0 }),
  task('Send campaign brief to design', 'prj_marketing', 121, { due: 3 }),
  task('Update project plan', 'prj_onboarding', 124, { priority: 'low', due: 5 }),
  task('Prepare kickoff agenda', 'prj_onboarding', 130, { priority: 'high', due: 6 }),
  task('Collect customer logos', 'prj_marketing', 133, { priority: 'low', due: 9 }),
  task('Check budget against forecast', 'prj_marketing', 135, { status: 'in_progress', due: 2 }),
  task('Book venue for launch event', 'prj_marketing', 109, { status: 'done', due: -2 }),
  task('Write welcome email', 'prj_onboarding', 112, { status: 'done', due: -4 }),
]

const websiteTasks = [
  task('Approve the new navigation', 'prj_website', 126, { priority: 'urgent', due: 0 }),
  task('Review homepage copy', 'prj_website', 118, { status: 'in_progress', priority: 'high', due: 1 }),
  task('Design product page', 'prj_website', 119, { status: 'in_progress', priority: 'high', due: 4, who: 'mia' }),
  task('Set up redirects for old URLs', 'prj_website', 122, { due: 8, who: 'daniel' }),
  task('Write FAQ section', 'prj_website', 123, { priority: 'low', due: 10, who: 'priya' }),
  task('Test the contact form', 'prj_website', 125, { due: 12, who: 'daniel' }),
  task('Translate pages into Dutch', 'prj_website', 127, { priority: 'low', due: 15, who: 'priya' }),
  task('Pick the photo set', 'prj_website', 114, { status: 'done', due: -6, who: 'mia' }),
  task('Agree on the sitemap', 'prj_website', 111, { status: 'done', priority: 'high', due: -10 }),
]

const members = Object.values(PEOPLE).map((user, i) => ({
  id: `pm_${i}`,
  projectId: 'prj_website',
  userId: user.id,
  role: i === 0 ? 'admin' : 'member',
  isActive: true,
  joinedAt: '2026-01-10T09:00:00.000Z',
  user,
}))

const routes = extend(myTasksVideo.mockRoutes, [
  ['GET /api/my-tasks', () => list(myTasks)],
  ['GET /api/tasks', () => list(websiteTasks)],
  ['GET /api/project-members', () => list(members)],
  [
    /^GET \/api\/projects\/[^/]+$/,
    ({ url }) => {
      const id = url.pathname.split('/').pop()
      return {
        data: {
          id, workspaceId: 'ws_preview', name: PROJECTS[id] ?? 'Website Relaunch', description: null, status: 'active',
          priority: 'medium', health: 'on_track', derivedStatus: 'active', progress: 22, derivedProgress: 22,
          color: 'bg-blue-500', icon: 'Target', startDate: null, endDate: null,
          createdAt: '2026-01-10T09:00:00.000Z', updatedAt: '2026-01-10T09:00:00.000Z',
          canWrite: true, isAdmin: true, clientName: null,
        },
      }
    },
  ],
  [/^GET \/api\/projects\/[^/]+\/permissions$/, () => ({ data: { role: 'admin', canRead: true, canWrite: true, isAdmin: true } })],
])

export default [
  moduleShot('weldflow-my-tasks.png', '/weldflow', 'text=Review homepage copy', {
    selector: '[data-video-frame]',
    mockRoutes: routes,
    steps: async (page) => {
      await page.mouse.move(160, 900)
    },
  }),
  moduleShot('weldflow-project-tasks.png', '/weldflow/project/prj_website/tasks', 'text=Design product page', {
    selector: '[data-video-frame]',
    mockRoutes: routes,
    steps: async (page) => {
      // The project chat opens beside the tasks; close it so the list has the room.
      const closeChat = page.getByRole('button', { name: 'Close project chat' })
      if (await closeChat.isVisible()) await closeChat.click()
      await page.mouse.move(160, 900)
    },
  }),
]
