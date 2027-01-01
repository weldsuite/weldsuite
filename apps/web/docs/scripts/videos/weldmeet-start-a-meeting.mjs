/**
 * Support video: "How to start a meeting" (WeldMeet).
 * Embedded in src/content/weldmeet/index.md.
 *
 * It ends with the link ready to share: the meeting itself needs a live video
 * server.
 */
import { euRuntimeConfig } from '../eu-config.mjs'
import { mockApi } from '../mock-api.mjs'
import { list } from '../screenshots/shot.mjs'
import { meeting, people, upcoming } from '../screenshots/weldmeet.mjs'

const GUEST = people.claire

const members = Object.values(people)
  .filter((p) => p.userId)
  .map((p) => ({
    id: p.userId.replace('user_', 'mem_'),
    userId: p.userId,
    name: p.name,
    email: `${p.userId.replace('user_', '')}@example.com`,
    picture: null,
    role: 'MEMBER',
    status: 'active',
    memberType: 'user',
  }))

const WORKSPACE = { id: 'ws_acme', workspaceId: 'ws_acme', name: 'Acme Studio', slug: 'acme-studio', role: 'OWNER' }

/**
 * A meeting link names the workspace, and the previews are signed out and have
 * none. This gives the recording browser a made-up session for Alex, in the
 * place the app keeps it. The provider's host never resolves and the token is
 * plain text, so it opens nothing.
 */
async function signedIn(page, env) {
  const auth = { provider: 'oidc', issuer: 'https://id.preview.invalid', clientId: 'preview', workspaceSource: 'header' }
  await page.route(`${new URL(env.platformBase).origin}/config.json`, (route) =>
    route.fulfill({ json: { ...euRuntimeConfig, auth } }),
  )
  const user = {
    access_token: 'preview',
    token_type: 'Bearer',
    scope: 'openid profile email',
    expires_at: Math.floor(Date.now() / 1000) + 24 * 60 * 60,
    profile: { sub: people.alex.userId, name: people.alex.name, email: 'alex@example.com' },
  }
  await page.addInitScript(([key, value]) => localStorage.setItem(key, value), [
    `oidc.user:${auth.issuer}:${auth.clientId}`,
    JSON.stringify(user),
  ])
}

async function mockRoutes(page, env) {
  await signedIn(page, env)
  // The recording browser has no clipboard permission.
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async () => {} } })
  })

  const created = meeting(31, 'Meeting', people.alex, [], undefined, 0, { accessType: 'anyone_with_link' })
  await mockApi(page, new URL(env.platformBase).origin, [
    ['GET /api/workspaces', () => ({ data: [WORKSPACE] })],
    ['POST /api/meetings', () => ({ data: created })],
    [
      `POST /api/meetings/${created.id}/invitations`,
      ({ json }) => {
        const invited = json.invitees.map((i) => ({ ...i, emailSent: true }))
        created.attendees.push(...json.invitees.map((i) => ({ ...i, userId: '', role: 'attendee', status: 'pending' })))
        return { data: { invited, alreadyInvited: [], attendees: created.attendees } }
      },
    ],
    [`GET /api/meetings/${created.id}`, () => ({ data: created })],
    ['GET /api/meetings/upcoming', () => ({ data: upcoming.slice(0, 3) })],
    ['GET /api/meetings', () => list(upcoming)],
    [
      'GET /api/team-members',
      ({ url }) => {
        const search = (url.searchParams.get('search') ?? '').toLowerCase()
        return list(members.filter((m) => m.name.toLowerCase().includes(search)))
      },
    ],
    ['GET /api/people', () => list([{ id: 'per_claire', displayName: GUEST.name, email: GUEST.email }])],
  ])
}

async function run(d, page) {
  await d.caption('Click **New meeting**')
  await d.click(page.getByRole('main').getByRole('button', { name: 'New meeting', exact: true }))

  const instant = page.getByRole('menuitem', { name: 'Start an instant meeting' })
  const later = page.getByRole('menuitem', { name: 'Create a meeting for later' })
  await later.waitFor({ state: 'visible' })
  d.keepVisible(instant, later)
  await d.caption('**Start an instant meeting** opens one right away')
  await d.moveTo(instant)
  await d.pause(900)

  await d.caption('For a link to share, choose **Create a meeting for later**')
  await d.click(later)
  const ready = page.getByRole('heading', { name: "Your meeting's ready" })
  await ready.waitFor({ state: 'visible' })
  await d.pause(500)

  await d.caption('Copy the link and send it to anyone you like')
  const link = page.getByText(/^meet\.weldsuite\.eu\//)
  await d.click(link.locator('xpath=following-sibling::button'))
  await d.pause(900)

  await d.caption('Or click **Add people** to invite someone')
  await d.click(page.getByRole('button', { name: 'Add people' }))
  const dialog = page.getByRole('dialog', { name: 'Add people' })

  await d.caption('Type a name or an email address')
  await d.type(dialog.getByRole('searchbox'), 'Claire')
  await dialog.getByText(GUEST.email).waitFor({ state: 'visible' })
  await d.pause(500)

  await d.caption('Click **Invite**. They get an email with the link')
  await d.click(dialog.getByRole('button', { name: 'Invite', exact: true }))
  await dialog.getByRole('button', { name: 'Invited' }).waitFor({ state: 'visible' })
  await d.pause(900)

  await d.caption('Your meeting is ready and Claire is invited')
  await d.click(dialog.getByRole('button', { name: 'Close' }))
  await d.pause(1200)
}

export default {
  name: 'weldmeet-start-a-meeting',
  app: 'weldmeet',
  url: (env) => `${env.platformBase}/preview/weldmeet`,
  readySelector: 'text=Website redesign kickoff',
  intro: { title: 'How to start a meeting', subtitle: 'Create a meeting and share its link in WeldMeet' },
  outro: { title: "That's it", subtitle: 'More guides at help.weldsuite.eu' },
  mockRoutes,
  run,
}
