/**
 * Support video: "How to make a list of people" (WeldCRM).
 * Embedded in src/content/weldcrm/lists-and-views.md.
 */
import { mockApi } from '../mock-api.mjs'
import { hoursAgo, list } from '../screenshots/shot.mjs'
import { lists as seedLists, people, sharedRoutes } from './weldcrm-fixtures.mjs'

const NEW_LIST = 'Trade fair guests'
const GUESTS = ['Mia Chen', 'Sofia Marino', 'Pieter Bakker']

function mockRoutes(page, env) {
  const lists = [...seedLists]
  // Who is in the new list, by person.
  const members = new Set()
  const listOf = (url) => lists.find((l) => l.id === url.pathname.split('/')[3])

  return mockApi(page, new URL(env.platformBase).origin, [
    [
      'GET /api/people',
      ({ url }) => {
        const search = (url.searchParams.get('search') ?? '').toLowerCase()
        return list(
          people
            .filter((p) => !url.searchParams.get('listId') || members.has(p.id))
            .filter((p) => `${p.displayName} ${p.email}`.toLowerCase().includes(search)),
        )
      },
    ],
    [
      'GET /api/lists',
      ({ url }) => list(lists.filter((l) => [null, l.kind].includes(url.searchParams.get('kind')))),
    ],
    [
      'POST /api/lists',
      ({ json }) => {
        const created = { description: null, memberCount: 0, ...json, id: 'lst_fair', createdAt: hoursAgo(0), updatedAt: hoursAgo(0) }
        lists.push(created)
        return { data: created }
      },
    ],
    [/^GET \/api\/lists\/[^/]+$/, ({ url }) => ({ data: listOf(url) })],
    [
      /^GET \/api\/lists\/[^/]+\/members$/,
      () => ({
        data: people
          .filter((p) => members.has(p.id))
          .map((entity) => ({ memberId: `lsm_${entity.id}`, entityId: entity.id, addedAt: hoursAgo(0), entity })),
      }),
    ],
    [
      /^POST \/api\/lists\/[^/]+\/members$/,
      ({ url, json }) => {
        for (const id of json.entityIds) members.add(id)
        const target = listOf(url)
        target.memberCount = members.size
        return { data: { id: target.id, added: json.entityIds.length } }
      },
    ],
    // The list only shows once it knows the columns.
    ['GET /api/custom-fields', () => ({ data: [] })],
    ['GET /api/grid-views/person', () => ({ data: null })],
    ['GET /api/companies', () => list([])],
    ...sharedRoutes,
  ])
}

async function run(d, page) {
  await d.caption('Point at **Lists** in the sidebar and click the **+**')
  await d.click(page.getByRole('button', { name: 'Add list', exact: true }))

  const create = page.getByRole('dialog', { name: 'Create new list' })
  await d.caption('Choose **People** or **Companies**')
  await d.click(create.getByRole('button', { name: 'People', exact: true }))

  await d.caption('Give the list a **Name** and pick a color')
  await d.type(create.getByLabel('Name'), NEW_LIST)
  await d.click(create.getByTitle('Change color'))
  await d.click(page.getByTitle('Orange', { exact: true }))

  await d.caption('Click **Create list**')
  await d.click(create.getByRole('button', { name: 'Create list' }))

  await d.caption('The list opens. Click **Add person**')
  await d.click(page.getByRole('button', { name: 'Add person', exact: true }).first())

  const picker = page.getByRole('dialog', { name: 'Add people' })
  await d.caption('Click the people you want in the list')
  for (const name of GUESTS) await d.click(picker.getByRole('button', { name: new RegExp(`${name}.*@`) }))

  await d.caption(`Click **Add ${GUESTS.length}**`)
  await d.click(picker.getByRole('button', { name: `Add ${GUESTS.length}`, exact: true }))
  await picker.waitFor({ state: 'hidden' })

  await d.caption('Your list is ready. Open it from the sidebar')
  await d.moveTo(page.getByText(GUESTS[0]).first())
  await d.moveTo(page.getByRole('link', { name: NEW_LIST }).first())
}

export default {
  name: 'weldcrm-lists-and-views',
  app: 'weldcrm',
  url: (env) => `${env.platformBase}/preview/weldcrm/people`,
  readySelector: 'body:has-text("Newsletter"):has-text("Priya Shah")',
  intro: { title: 'How to make a list of people', subtitle: 'Create a list in WeldCRM and add people to it' },
  outro: { title: "That's it", subtitle: 'More guides at help.weldsuite.eu' },
  mockRoutes,
  run,
}
