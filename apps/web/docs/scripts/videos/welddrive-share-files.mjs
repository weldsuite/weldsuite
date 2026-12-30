/**
 * Support video: "How to share a file" (WeldDrive).
 * Embedded in src/content/welddrive/share-files.md.
 */
import { mockApi } from '../mock-api.mjs'
import { list } from '../screenshots/shot.mjs'
import { driveHandlers } from '../screenshots/welddrive.mjs'

const FILE = 'Brand guidelines 2027.pdf'
const NOTE = 'Here is the brand guide for the new website'

const member = (id, name, role = 'MEMBER') => ({
  id: `mem_${id}`,
  userId: `usr_${id}`,
  name,
  email: `${name.toLowerCase().replace(' ', '.')}@example.com`,
  picture: null,
  role,
  status: 'active',
  memberType: 'user',
})

const ME = member('alex', 'Alex Morgan', 'OWNER')
const members = [
  ME,
  member('priya', 'Priya Shah', 'ADMIN'),
  member('sam', 'Sam Okafor'),
  member('lena', 'Lena Vogel'),
  member('tom', 'Tom Jansen'),
]

const person = ({ userId, name, email, picture }) => ({ userId, name, email, picture })

function mockRoutes(page, env) {
  // Everyone at Acme Studio can open the file; only the people added can change it.
  const sharing = {
    owner: person(ME),
    generalAccess: 'workspace_view',
    effectiveGeneralAccess: 'workspace_view',
    accessRole: 'owner',
    shares: [],
    inherited: [],
  }

  return mockApi(page, new URL(env.platformBase).origin, [
    ['GET /api/team-members', () => list(members)],
    [/^GET \/api\/files\/[^/]+\/shares$/, () => ({ data: sharing })],
    [
      /^PUT \/api\/files\/[^/]+\/shares\/[^/]+$/,
      ({ url, json }) => {
        const added = members.find((m) => url.pathname.endsWith(m.userId))
        sharing.shares.push({ ...person(added), role: json.role, sharedBy: ME.userId, createdAt: new Date().toISOString() })
        return { data: sharing }
      },
    ],
    [/^GET \/api\/files\/[^/]+\/public-link$/, () => ({ data: { allowed: true, linkable: true, configured: true, link: null } })],
    ...driveHandlers,
  ])
}

async function run(d, page) {
  await d.caption('Right-click a file')
  await d.moveTo(page.getByText(FILE).first())
  await page.mouse.click(d.at.x, d.at.y, { button: 'right' })
  const share = page.getByRole('menuitem', { name: 'Share', exact: true })
  await share.waitFor({ state: 'visible' })
  d.keepVisible(share)
  await d.caption('Choose **Share**')
  await d.click(share)

  const dialog = page.getByRole('dialog')
  const people = dialog.getByLabel('Add people by name or email')
  await people.waitFor({ state: 'visible' })
  await d.caption('Type a name and pick your teammate')
  await d.type(people, 'Lena')
  await d.click(dialog.getByRole('option', { name: /Lena Vogel/ }))

  await d.caption('Choose **Viewer** or **Editor**')
  await d.click(dialog.getByRole('combobox', { name: 'Role' }))
  await d.click(page.getByRole('option', { name: /^Editor/ }))

  await d.caption('Add a note in **Message** if you like')
  await d.type(dialog.getByRole('textbox', { name: 'Message' }), NOTE)

  await d.caption('Click **Share**')
  await d.click(dialog.getByRole('button', { name: 'Share', exact: true }))
  await dialog.getByText('People with access').waitFor({ state: 'visible' })

  await d.caption('Lena now has access as **Editor**')
  // Beside the name, so the cursor hides nothing.
  const { x, y } = await dialog.getByText('Lena Vogel').boundingBox()
  await d.glide({ x: x + 200, y: y + 18 })
  await d.pause(1200)
}

export default {
  name: 'welddrive-share-files',
  app: 'welddrive',
  url: (env) => `${env.platformBase}/preview/welddrive`,
  readySelector: `text=${FILE}`,
  intro: { title: 'How to share a file', subtitle: 'Give a teammate access to a file in WeldDrive' },
  outro: { title: "That's it", subtitle: 'More guides at help.weldsuite.eu' },
  mockRoutes,
  run,
}
