/**
 * Support video: "How to add a person" (WeldCRM).
 * Embedded in src/content/weldcrm/manage-contacts.md.
 */
import { mockApi } from '../mock-api.mjs'
import { list } from '../screenshots/shot.mjs'
import { people as seedPeople, person, sharedRoutes } from './weldcrm-fixtures.mjs'

const NEW_PERSON = {
  firstName: 'Taylor',
  lastName: 'Brooks',
  email: 'taylor.brooks@example.com',
  title: 'Head of Operations',
  directPhone: '+31 20 794 1420',
}

function mockRoutes(page, env) {
  const people = [...seedPeople]
  const byPath = (url) => people.find((p) => p.id === url.pathname.split('/')[3]) ?? people[0]

  return mockApi(page, new URL(env.platformBase).origin, [
    ['GET /api/people', () => list(people)],
    [
      'POST /api/people',
      ({ json }) => {
        const created = person(
          people.length + 1,
          json.firstName ?? '',
          json.lastName ?? '',
          json.email ?? null,
          json.title ?? null,
          json.directPhone ?? null,
          'active',
          0,
        )
        people.unshift(created)
        return { data: created }
      },
    ],
    [/^GET \/api\/people\/[^/]+$/, ({ url }) => ({ data: byPath(url) })],
    [/^GET \/api\/people\/[^/]+\/companies$/, () => ({ data: [] })],
    ...sharedRoutes,
  ])
}

async function run(d, page) {
  await d.caption('Click **People** in the sidebar')
  await d.click(page.getByRole('link', { name: 'People', exact: true }).first())

  await d.caption('Click **New person** at the top right')
  await d.click(page.getByTestId('entity-grid-create-btn'))

  const dialog = page.getByRole('dialog')
  await d.caption('Enter the details. Only a name or an email address is required')
  await d.type(dialog.getByLabel('First Name'), NEW_PERSON.firstName)
  await d.type(dialog.getByLabel('Last Name'), NEW_PERSON.lastName)
  await d.type(dialog.getByLabel('Email'), NEW_PERSON.email)
  await d.caption('WeldCRM warns you if the email address is already in use')
  await d.type(dialog.getByLabel('Direct Phone'), NEW_PERSON.directPhone)
  await d.type(dialog.getByLabel('Job Title'), NEW_PERSON.title)

  await d.caption('Click **Create person**')
  await d.click(dialog.getByRole('button', { name: 'Create person' }))
  const row = page.getByText('Taylor Brooks').first()
  await row.waitFor({ state: 'visible' })

  await d.caption('The new person is now at the top of the list', { leadMs: 200 })
  await d.moveTo(row)
  await d.caption('Click the name to open the record')
  await d.click(row, { spot: true })

  await d.caption('Add a company, a note or a task from the record')
  await d.moveTo(page.getByText('Activity', { exact: true }).last())
}

export default {
  name: 'weldcrm-manage-contacts',
  app: 'weldcrm',
  url: (env) => `${env.platformBase}/preview/weldcrm/people`,
  readySelector: 'text=Priya Shah',
  intro: { title: 'How to add a person', subtitle: 'Create a contact in WeldCRM and open the record' },
  outro: { title: "That's it", subtitle: 'More guides at help.weldsuite.eu' },
  mockRoutes,
  run,
}
