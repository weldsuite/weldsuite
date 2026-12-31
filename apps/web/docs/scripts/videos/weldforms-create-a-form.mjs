/**
 * Support video: "How to create a form" (WeldForms).
 * Embedded in src/content/weldforms/create-a-form.md.
 *
 * The preview answers the forms API itself (`app/preview/weldforms/mock-api.ts`
 * in the platform), so there is nothing to mock here but the clipboard.
 */
import { mockApi } from '../mock-api.mjs'

const TITLE = 'Open day sign-up'

async function mockRoutes(page, env) {
  // The recording browser has no clipboard permission.
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async () => {} } })
  })
  await mockApi(page, new URL(env.platformBase).origin, [])
}

async function run(d, page) {
  const questionTitle = page.getByRole('textbox', { name: 'Title', exact: true })
  const typeButton = (name) => page.getByRole('dialog').getByRole('button', { name, exact: true })

  await d.caption('Click **New form**')
  await d.click(page.getByRole('button', { name: 'New form' }).first())

  await d.caption('Enter a **Name** and click **Create**')
  await d.type(page.getByRole('dialog').getByRole('textbox').first(), TITLE)
  await d.click(page.getByRole('dialog').getByRole('button', { name: 'Create', exact: true }))

  await d.caption('Click **Add question** and choose what you want to ask for')
  await d.click(page.getByRole('button', { name: 'Add question' }).last())
  await d.click(typeButton('Email'))

  await d.caption('Write your question under **Title**')
  await d.type(questionTitle, 'What is your email address?')
  await d.pause(700)

  await d.caption('Add your next question in the same way')
  await d.click(page.getByRole('button', { name: 'Add question' }).first())
  await d.click(typeButton('Yes / No'))
  await d.type(questionTitle, 'Will you join us for lunch?')
  await d.pause(900)

  await d.caption('Click **Publish** when the form is ready')
  await d.click(page.getByRole('button', { name: 'Publish', exact: true }))
  await d.pause(900)

  await d.caption('Open **Share** and click **Copy link**')
  await d.click(page.getByRole('link', { name: 'Share', exact: true }))
  await d.click(page.getByRole('button', { name: 'Copy link' }))

  await d.caption('Your form is live. Send the link to your guests')
  await d.pause(1500)
}

export default {
  name: 'weldforms-create-a-form',
  app: 'weldforms',
  url: (env) => `${env.platformBase}/preview/weldforms`,
  readySelector: 'text=Website contact form',
  intro: { title: 'How to create a form', subtitle: 'Add your questions, publish and share the link in WeldForms' },
  outro: { title: "That's it", subtitle: 'More guides at help.weldsuite.eu' },
  mockRoutes,
  run,
}
