/**
 * Support video: "How to create a workflow" (WeldConnect).
 * Embedded in src/content/weldconnect/create-workflow.md.
 */
import { readFileSync } from 'node:fs'
import { mockApi } from '../mock-api.mjs'
import { list } from '../screenshots/shot.mjs'
import { members, workflows as seedWorkflows } from '../screenshots/weldconnect.mjs'

// The editor's pickers, as the backend serves them.
const catalog = JSON.parse(readFileSync(new URL('../../../../../rust/catalogs/weldconnect.json', import.meta.url), 'utf8'))

const ID = 'wf_new'
const NAME = 'New ticket alert'

async function mockRoutes(page, env) {
  // Only workflows that start with something the editor offers today, and not the
  // unfinished one the guide's screenshots open.
  const offered = new Set(catalog.entityEvents.map((e) => e.entityType))
  const workflows = seedWorkflows.filter((w) => w.triggers.length > 0 && w.triggers.every((t) => !t.entityType || offered.has(t.entityType)))
  const find = (url) => workflows.find((w) => w.id === url.pathname.split('/')[3])
  const change = (url, patch) => {
    const workflow = find(url)
    Object.assign(workflow, patch, { updatedAt: new Date().toISOString() })
    return { data: { ...workflow } }
  }

  await mockApi(page, new URL(env.platformBase).origin, [
    ['GET /api/workflows', () => list(workflows)],
    [
      'POST /api/workflows',
      ({ json }) => {
        const now = new Date().toISOString()
        workflows.unshift({
          id: ID, name: json.name, description: null, status: 'draft', triggers: [], steps: [], settings: {}, tags: [], folderId: null,
          createdBy: 'user_alex', version: 1, executionCount: 0, successCount: 0, failureCount: 0, averageExecutionTime: null,
          lastExecutedAt: null, templateId: null, createdAt: now, updatedAt: now,
        })
        return { data: workflows[0] }
      },
    ],
    ['GET /api/workflows/for-chaining', () => ({ data: workflows.map(({ id, name, status }) => ({ id, name, status })) })],
    [/^PATCH \/api\/workflows\/[^/]+(\/status)?$/, ({ url, json }) => change(url, json)],
    [/^GET \/api\/workflows\/[^/]+$/, ({ url }) => ({ data: find(url) })],
    ['GET /api/workflow-dashboard/action-types', () => ({ data: catalog.actionTypes })],
    ['GET /api/workflow-dashboard/trigger-types', () => ({ data: catalog.triggerTypes })],
    ['GET /api/workflow-dashboard/entity-events', () => ({ data: catalog.entityEvents })],
    [/^GET \/api\/workflow-variables\/workflow\/[^/]+$/, () => ({ data: [] })],
    [/^GET \/api\/workflow-webhooks/, () => ({ data: null })],
    ['GET /api/workflow-triggers/feeds', () => ({ data: [] })],
    ['GET /api/mail-accounts', () => list([])],
    ['GET /api/team-members', () => list(members)],
  ])
}

async function run(d, page) {
  await d.caption('Click **New workflow** and give it a name')
  await d.click(page.getByRole('button', { name: 'New workflow' }).first())
  await d.type(page.locator('#workflow-name'), NAME)
  await d.click(page.getByRole('button', { name: 'Create workflow' }))

  await d.caption('Choose **Entity Event** to start when something changes in WeldSuite')
  await d.click(page.getByRole('button', { name: /^Entity Event/ }).first())

  await d.caption('Pick the record and what happens to it')
  await d.click(page.getByRole('combobox').first())
  await d.click(page.getByRole('option', { name: 'Ticket', exact: true }))
  await d.click(page.getByRole('combobox').nth(1))
  await d.click(page.getByRole('option', { name: 'Ticket: created' }))
  await d.pause(600)

  await d.caption('Click **Add step** and choose what should happen')
  await d.click(page.getByRole('button', { name: 'Add step' }).last())
  await d.click(page.getByRole('button', { name: /^Send Notification/ }))

  await d.caption('Fill in the step: what to say and who gets it')
  // Not `type`: that clicks at the end of the field, on its Insert button.
  await d.click(page.getByPlaceholder('New Order Received'))
  await d.write('There is a new support ticket')
  await d.click(page.getByText('Select users').last())
  await d.click(page.getByRole('option', { name: /Priya Shah/ }))
  await page.keyboard.press('Escape')

  await d.caption('Click **Publish** to turn the workflow on')
  await d.click(page.getByRole('button', { name: 'Publish', exact: true }))

  await d.caption('It is **Active** and runs for every new ticket')
  await d.pause(1500)
}

export default {
  name: 'weldconnect-create-workflow',
  app: 'weldconnect',
  url: (env) => `${env.platformBase}/preview/weldconnect/workflows`,
  readySelector: 'text=Escalate urgent tickets',
  intro: { title: 'How to create a workflow', subtitle: 'Let WeldConnect do a repeating task for you' },
  outro: { title: "That's it", subtitle: 'More guides at help.weldsuite.eu' },
  mockRoutes,
  run,
}
