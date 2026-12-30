/**
 * Support video: "How to save a login" (WeldPass).
 * Embedded in src/content/weldpass/passwords.md.
 */
import { mockApi } from '../mock-api.mjs'
import { item, items as seedItems, vaults as seedVaults } from '../screenshots/weldpass.mjs'

const LOGIN = {
  title: 'Backup service',
  url: 'backup.example.org',
  username: 'it@example.com',
  // Masked in the video; clearly nobody's password should it ever show.
  password: 'not-a-real-password-just-an-example',
}

function mockRoutes(page, env) {
  const items = [...seedItems]
  const vaults = seedVaults.map((vault) => ({ ...vault }))

  return mockApi(page, new URL(env.platformBase).origin, [
    ['GET /api/weldpass/vaults', () => ({ data: vaults })],
    ['GET /api/weldpass/items', () => ({ data: items })],
    ['GET /api/weldpass/templates', () => ({ data: [] })],
    [
      /^POST \/api\/weldpass\/vaults\/[^/]+\/items$/,
      ({ url, json }) => {
        const vault = vaults.find((v) => v.id === url.pathname.split('/')[4])
        const now = new Date().toISOString()
        // As the server answers: the title, the username and the site, nothing secret.
        const created = item('pw_new', vault.id, json.type, [json.title, json.fields.username], json.url, 0, {
          passwordChangedAt: now,
          version: 1,
          createdAt: now,
          updatedAt: now,
        })
        items.push(created)
        vault.itemCount++
        return { data: created }
      },
    ],
  ])
}

async function run(d, page) {
  await d.caption('Click **Add item** at the top right')
  await d.click(page.getByRole('button', { name: 'Add item' }).first())

  const dialog = page.getByRole('dialog')
  await d.caption('Choose the **Vault**. Everyone in a shared vault can use the login')
  await d.click(dialog.getByRole('combobox', { name: 'Vault' }))
  await d.click(page.getByRole('option', { name: 'Engineering' }))

  await d.caption('Enter the **Title**, **Website** and **Username**')
  await d.type(dialog.getByLabel('Title'), LOGIN.title)
  await d.type(dialog.getByLabel('Website'), LOGIN.url)
  await d.type(dialog.getByLabel('Username'), LOGIN.username)

  await d.caption('Enter the **Password**. It stays hidden')
  await d.type(dialog.getByLabel('Password', { exact: true }), LOGIN.password)

  await d.caption('Click **Save**')
  await d.click(dialog.getByRole('button', { name: 'Save', exact: true }))
  await dialog.waitFor({ state: 'hidden' })

  const row = page.getByText(LOGIN.title).first()
  await d.caption('The login is now in the Engineering vault')
  await d.moveTo(row)
  await d.pause(1200)
}

export default {
  name: 'weldpass-passwords',
  app: 'weldpass',
  url: (env) => `${env.platformBase}/preview/weldpass`,
  readySelector: 'text=Production database',
  intro: { title: 'How to save a login', subtitle: 'Keep a username and password safe in WeldPass' },
  outro: { title: "That's it", subtitle: 'More guides at help.weldsuite.eu' },
  mockRoutes,
  run,
}
