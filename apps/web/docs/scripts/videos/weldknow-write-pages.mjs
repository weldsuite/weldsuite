/**
 * Support video: "How to write a page" (WeldKnow).
 * Embedded in src/content/weldknow/write-pages.md.
 */
import { mockApi } from '../mock-api.mjs'
import { fakeRoom, favorites, page as storedPage, spaces, tree as seedTree } from '../screenshots/weldknow.mjs'

const NEW_ID = 'kpg_first_day'
const TITLE = 'Your first day'
const HEADING = 'What to do first'
const STEPS = ['Pick up your laptop and key card', 'Have coffee with your buddy', 'Read “How we work”']

async function mockRoutes(page, env) {
  // A new page is open in this browser only, so nobody else is on it.
  await fakeRoom(page, [])

  const tree = [...seedTree]
  const saved = {}
  const pageOf = (id) => {
    const node = tree.find((n) => n.id === id)
    if (!node || seedTree.includes(node)) return storedPage(id)
    return {
      ...storedPage(seedTree[0].id),
      ...node,
      contentJson: [{ type: 'paragraph', content: [] }],
      createdAt: node.updatedAt,
      ...saved,
    }
  }
  const change = (id, data) => {
    const node = tree.find((n) => n.id === id)
    if (data?.title !== undefined) node.title = data.title
    node.updatedAt = new Date().toISOString()
    if (data?.contentJson && id === NEW_ID) saved.contentJson = data.contentJson
    return { data: pageOf(id) }
  }

  return mockApi(page, new URL(env.platformBase).origin, [
    ['GET /api/knowledge/spaces', () => ({ data: spaces })],
    ['GET /api/knowledge/pages/tree', () => ({ data: tree })],
    ['GET /api/knowledge/favorites', () => ({ data: favorites })],
    [
      'POST /api/knowledge/pages',
      ({ json }) => {
        tree.push({
          id: NEW_ID,
          spaceId: json.spaceId,
          parentId: json.parentId ?? null,
          position: tree.length,
          title: 'Untitled',
          icon: null,
          updatedAt: new Date().toISOString(),
        })
        return { data: pageOf(NEW_ID) }
      },
    ],
    [/^POST \/api\/knowledge\/pages\/[^/]+\/session$/, () => ({ data: { ticket: 'tkt_help', canEdit: true, color: '#8b5cf6' } })],
    [/^GET \/api\/knowledge\/pages\/[^/]+$/, ({ url }) => ({ data: pageOf(url.pathname.split('/')[4]) })],
    [/^(PATCH|PUT) \/api\/knowledge\/pages\/[^/]+/, ({ url, json }) => change(url.pathname.split('/')[4], json)],
  ])
}

async function run(d, page) {
  const space = page.getByRole('button', { name: 'Studio handbook', exact: true })

  await d.caption('Point at a teamspace and click **+**')
  await d.moveTo(space)
  await d.click(space.locator('..').getByRole('button', { name: 'New page', exact: true }))
  const title = page.getByPlaceholder('Untitled')
  await title.waitFor({ state: 'visible' })
  const body = page.locator('.weldknow-editor [contenteditable="true"]')
  await body.waitFor({ state: 'visible' })

  await d.caption('Type a title and press Enter')
  await d.type(title, TITLE)
  await page.keyboard.press('Enter')
  await d.pause(500)

  await d.caption('Type **/** and pick **Heading 2**')
  await d.write('/')
  await d.click(page.getByRole('option', { name: 'Heading 2' }).first())
  await d.write(HEADING)
  await page.keyboard.press('Enter')

  await d.caption('Type **/** again and pick **Bullet List**')
  await d.write('/bul')
  await d.click(page.getByRole('option', { name: 'Bullet List' }).first())

  await d.glide({ x: 860, y: 470 })
  await d.caption('Write the list. Enter starts the next line')
  for (const [n, step] of STEPS.entries()) {
    if (n) await page.keyboard.press('Enter')
    await d.write(step)
  }
  await d.pause(500)

  await d.caption('WeldKnow saves as you type, so your page is ready')
  await d.moveTo(page.getByRole('link', { name: TITLE }).first())
  await d.pause(800)
}

export default {
  name: 'weldknow-write-pages',
  app: 'weldknow',
  url: (env) => `${env.platformBase}/preview/weldknow/page/kpg_howwework`,
  readySelector: 'text=Writing things down',
  intro: { title: 'How to write a page', subtitle: 'Create a page in WeldKnow and fill it with blocks' },
  outro: { title: "That's it", subtitle: 'More guides at help.weldsuite.eu' },
  mockRoutes,
  run,
}
