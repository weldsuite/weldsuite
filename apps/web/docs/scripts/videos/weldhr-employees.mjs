/**
 * Support video: "How to add an employee" (WeldHR).
 * Embedded in src/content/weldhr/employees.md.
 */
import { mockApi } from '../mock-api.mjs'
import { list } from '../screenshots/shot.mjs'
import { departments, employees as seedEmployees, entity, me, myAccess } from '../screenshots/weldhr.mjs'

// Workspace members who are not an employee yet.
const MEMBERS = [
  ['user_sofie', 'Sofie Kramer', 'sofie@acme.example'],
  ['user_tom', 'Tom Jansen', 'tom@acme.example'],
  ['user_priya', 'Priya Shah', 'priya@acme.example'],
].map(([userId, name, email]) => ({ userId, name, email, picture: null, title: null, phone: null, memberType: 'INTERNAL' }))
const JOB_TITLE = 'Marketing Specialist'

async function mockRoutes(page, env) {
  // The list without the custom fields and the open account link the guide's screenshot is about.
  const employees = seedEmployees.map((e) => ({ ...e, userId: e.userId ?? `user_${e.id}`, customFields: null }))
  const nameOf = (id) => employees.find((e) => e.id === id)?.displayName ?? null
  const detail = (e) => ({
    ...e,
    directReports: employees
      .filter((r) => r.managerId === e.id)
      .map(({ id, displayName, jobTitle, avatarUrl, status }) => ({ id, displayName, jobTitle, avatarUrl, status })),
  })

  return mockApi(page, new URL(env.platformBase).origin, [
    [/^GET \/api\/legal-entities$/, () => ({ data: [entity] })],
    [/^GET \/api\/legal-entities\/[^/]+\/my-access$/, () => ({ data: myAccess })],
    ['GET /api/weldhr/me', () => ({ data: me })],
    // The sidebar's My HR items. Saving waits until these have loaded again too.
    [
      'GET /api/weldhr/me/overview',
      () => ({
        data: {
          profile: me.employee,
          clock: { clockedIn: false, since: null, shiftId: null },
          upcomingShifts: [],
          leaveBalances: [],
          openTasks: 0,
          toAcknowledge: { coaching: 0, evaluations: 0 },
          latestEvaluation: null,
          milestones: { achieved: 0, open: 0 },
        },
      }),
    ],
    ['GET /api/weldhr/me/payslips', () => ({ data: [] })],
    ['GET /api/weldhr/me/payroll-details', () => ({ data: null })],
    ['GET /api/weldhr/departments', () => ({ data: departments })],
    ['GET /api/weldhr/custom-fields', () => ({ data: [] })],
    ['GET /api/weldhr/work-locations', () => ({ data: [] })],
    [
      'GET /api/weldhr/employees/available-members',
      ({ url }) => {
        const q = (url.searchParams.get('search') ?? '').toLowerCase()
        const taken = new Set(employees.map((e) => e.userId))
        return list(MEMBERS.filter((m) => !taken.has(m.userId) && `${m.name} ${m.email}`.toLowerCase().includes(q)))
      },
    ],
    [
      'POST /api/weldhr/employees/from-member',
      ({ json }) => {
        const created = {
          ...employees[0],
          ...json,
          id: 'emp_13',
          employeeNumber: 'E013',
          displayName: `${json.firstName} ${json.lastName}`,
          departmentName: departments.find((d) => d.id === json.departmentId)?.name ?? null,
          managerName: nameOf(json.managerId),
          location: null,
          timezone: null,
          weeklyHours: null,
          hasSensitive: false,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        }
        employees.push(created)
        return { data: created }
      },
    ],
    [
      'GET /api/weldhr/employees',
      ({ url }) => {
        const q = (url.searchParams.get('search') ?? '').toLowerCase()
        return list(employees.filter((e) => e.displayName.toLowerCase().includes(q)))
      },
    ],
    [/^GET \/api\/weldhr\/employees\/[^/]+$/, ({ url }) => ({ data: detail(employees.find((e) => e.id === url.pathname.split('/')[4])) })],
  ])
}

async function run(d, page) {
  await d.caption('Click **New employee**')
  await d.click(page.getByRole('button', { name: 'New employee' }).first())

  const dialog = page.getByRole('dialog')
  await d.caption('Choose the person under **Workspace member**')
  await d.click(dialog.getByLabel('Workspace member'))
  await d.click(page.getByRole('option', { name: /Sofie Kramer/ }))
  await dialog.getByLabel('Job title').waitFor({ state: 'visible' })

  await d.caption('The name and email are filled in. Add the **Job title**')
  await d.type(dialog.getByLabel('Job title'), JOB_TITLE)
  await d.caption('Choose the **Department** and the **Manager**')
  await d.click(dialog.getByLabel('Department'))
  await d.click(page.getByRole('option', { name: 'Marketing', exact: true }))
  await d.click(dialog.getByText('Select an employee'))
  await d.click(page.getByRole('option', { name: /Chloé Martin/ }))

  await d.caption('Click **Create employee**')
  await d.click(dialog.getByRole('button', { name: 'Create employee' }))

  const phone = page.getByRole('button', { name: 'Phone', exact: true })
  await phone.waitFor({ state: 'visible' })

  await d.caption('The new employee has a record. Click a field to change it')
  await d.moveTo(phone)
  await d.pause(800)
}

export default {
  name: 'weldhr-employees',
  app: 'weldhr',
  url: (env) => `${env.platformBase}/preview/weldhr/employees`,
  readySelector: 'text=Sanne de Vries',
  intro: { title: 'How to add an employee', subtitle: 'Create an employee record in WeldHR' },
  outro: { title: "That's it", subtitle: 'More guides at help.weldsuite.eu' },
  mockRoutes,
  run,
}
