import { moduleShots } from './screenshots/index.mjs'

/**
 * Registry of help doc screenshots.
 *
 * Each entry maps a committed PNG under public/images/help/ to a live URL.
 * Platform scenes render real WeldHost components via /preview/help-docs.
 */
export const screenshotManifest = [
  {
    file: 'onboarding-workspace.png',
    url: (env) => `${env.platformBase}/preview/help-docs?scene=onboarding`,
    selector: '[data-screenshot-frame]',
    readySelector: '[data-screenshot-ready="true"]',
  },
  {
    file: 'weldhost-domains.png',
    url: (env) => `${env.platformBase}/preview/help-docs?scene=domains`,
    selector: '[data-screenshot-frame]',
    readySelector: '[data-screenshot-ready="true"]',
  },
  {
    file: 'dns-navigation.png',
    url: (env) => `${env.platformBase}/preview/help-docs?scene=dns-list`,
    selector: '[data-screenshot-frame]',
    readySelector: '[data-screenshot-ready="true"]',
  },
  {
    file: 'dns-add-record.png',
    url: (env) => `${env.platformBase}/preview/help-docs?scene=dns-add`,
    selector: '[data-screenshot-frame]',
    readySelector: '[data-screenshot-ready="true"]',
  },
  {
    file: 'dns-record-types.png',
    url: (env) => `${env.platformBase}/preview/help-docs?scene=dns-list`,
    selector: '[data-screenshot-frame]',
    readySelector: '[data-screenshot-ready="true"]',
  },
  {
    file: 'dns-locked.png',
    url: (env) => `${env.platformBase}/preview/help-docs?scene=dns-locked`,
    selector: '[data-screenshot-frame]',
    readySelector: '[data-screenshot-ready="true"]',
  },
  {
    file: 'domain-forwarding.png',
    url: (env) => `${env.platformBase}/preview/help-docs?scene=forwarding`,
    selector: '[data-screenshot-frame]',
    readySelector: '[data-screenshot-ready="true"]',
  },
  {
    // The dialog itself: it is portaled out of the scene's frame.
    file: 'domain-forwarding-add.png',
    url: (env) => `${env.platformBase}/preview/help-docs?scene=forwarding-add`,
    selector: '[role="dialog"]',
    readySelector: '[data-screenshot-ready="true"]',
    steps: async (page) => {
      await page.getByRole('button', { name: 'Add forward' }).click()
      await page.getByLabel('Forward to').fill('https://www.example.com')
      await page.evaluate(() => document.activeElement?.blur())
    },
  },
  {
    // The dialog itself: it is portaled out of the scene's frame.
    file: 'weldmail-signature-editor.png',
    url: (env) => `${env.platformBase}/preview/help-docs?scene=weldmail-signature`,
    selector: '[role="dialog"]',
    readySelector: '[data-screenshot-ready="true"]',
    // The dialog focuses and selects the name; show it at rest.
    steps: (page) => page.evaluate(() => document.activeElement?.blur()),
  },
]

/**
 * WeldForms guides. The scenes are the real module under /preview/weldforms,
 * answered in the browser by apps/web/platform/app/preview/weldforms
 * (no backend, no Clerk session). Capture only these with
 * `pnpm --filter docs capture-screenshots weldforms`.
 */
const weldformsShot = (file, route, readySelector) => ({
  file,
  url: (env) => `${env.platformBase}/preview/weldforms${route}`,
  selector: '[data-screenshot-frame]',
  readySelector,
})

screenshotManifest.push(
  weldformsShot('weldforms-home.png', '', 'text=Customer feedback (NPS)'),
  weldformsShot('weldforms-builder.png', '/frm_preview_feedback/edit', 'text=Hidden fields and variables'),
  weldformsShot('weldforms-logic.png', '/frm_preview_feedback/logic', 'text=Form opens'),
  weldformsShot('weldforms-design.png', '/frm_preview_feedback/design', 'text=Midnight'),
  weldformsShot('weldforms-respondents.png', '/frm_preview_feedback/settings', 'text=Respondents'),
  weldformsShot('weldforms-share.png', '/frm_preview_event/share', 'text=Public link'),
  weldformsShot('weldforms-integrations.png', '/frm_preview_feedback/integrations', 'text=WeldCRM'),
  weldformsShot('weldforms-results-summary.png', '/frm_preview_feedback/results?tab=summary', 'text=How likely are you to recommend us'),
  weldformsShot('weldforms-results-responses.png', '/frm_preview_feedback/results?tab=responses', 'text="Submitted"'),
  weldformsShot('weldforms-results-insights.png', '/frm_preview_feedback/results?tab=insights', 'text=Where people drop off'),
  { ...weldformsShot('weldforms-limits.png', '/settings', 'text=Completed responses'), selector: 'section:has(h2:text-is("Usage"))' },
  { ...weldformsShot('weldforms-domains.png', '/settings', 'text=Certificate active'), selector: 'section:has(h2:text-is("Custom domains"))' },
)

/**
 * WeldSlides guides. The scenes are the real module under /preview/weldslides:
 * the editor runs without a backend and keeps decks in the browser. Each scene
 * starts at the home page and clicks its way to the screen, the way a person
 * would. Live-deck features (presenting, polls, publishing, comments,
 * versions, settings) need the backend and have no screenshot.
 * Capture only these with `pnpm --filter docs capture-screenshots weldslides`.
 */
const slidesBase = (env) => `${env.platformBase}/preview/weldslides`

/** Starts a deck from a template on the home page and waits for the editor. */
async function startDeck(page, template) {
  await page.getByRole('button', { name: new RegExp(template) }).first().click()
  await page.waitForSelector('[data-slot="slides-menubar"]', { timeout: 60_000 })
  await page.waitForSelector('[data-slot="filmstrip"] [role="option"]', { timeout: 60_000 })
  await page.waitForTimeout(1200)
}

const menu = (page, name) => page.getByRole('button', { name, exact: true }).first()
async function pickMenu(page, top, item) {
  await menu(page, top).click()
  await page.waitForTimeout(400)
  await page.getByRole('menuitem', { name: item }).first().click({ force: true })
  await page.waitForTimeout(400)
}
/** Clicks the slide's title, so the item is selected. */
async function selectTitle(page) {
  const box = await page.locator('[data-slot="slide-frame"]').first().boundingBox()
  await page.mouse.click(box.x + box.width * 0.22, box.y + box.height * 0.17)
  await page.waitForTimeout(600)
}
const slideThumb = (page, n) => page.locator('[data-slot="filmstrip"] [role="option"]').nth(n - 1)

const weldslidesShot = (file, readySelector, steps) => ({
  file,
  url: (env) => slidesBase(env),
  selector: '[data-screenshot-frame]',
  readySelector,
  // The module asks the (absent) backend for workspace data and retries, so the network never goes idle.
  waitUntil: 'load',
  steps,
})

const home = 'text=Start a new presentation'

screenshotManifest.push(
  weldslidesShot('weldslides-home.png', home, async (page) => {
    await startDeck(page, 'Pitch deck')
    await page.getByRole('link', { name: 'WeldSlides' }).first().click().catch(() => page.goBack())
    await page.waitForSelector('text=Last updated', { timeout: 30_000 })
    await page.waitForSelector('text=Pitch deck >> nth=1', { timeout: 30_000 })
    await page.mouse.move(1300, 1100)
    await page.waitForTimeout(500)
  }),
  weldslidesShot('weldslides-editor.png', home, async (page) => {
    await startDeck(page, 'Pitch deck')
    await slideThumb(page, 2).click()
    await page.waitForTimeout(800)
  }),
  weldslidesShot('weldslides-table.png', home, async (page) => {
    await startDeck(page, 'Pitch deck')
    await slideThumb(page, 5).click()
    await pickMenu(page, 'Slide', 'New slide')
    await pickMenu(page, 'Insert', 'Table…')
    await page.getByRole('dialog').waitFor()
    await page.getByRole('dialog').getByRole('button', { name: 'Insert' }).click()
    await page.waitForTimeout(1000)
  }),
  weldslidesShot('weldslides-chart.png', home, async (page) => {
    await startDeck(page, 'Quarterly review')
    await slideThumb(page, 3).click()
    await pickMenu(page, 'Slide', 'New slide')
    await pickMenu(page, 'Insert', 'Chart…')
    await page.getByRole('dialog').waitFor()
    await page.getByRole('dialog').getByRole('button', { name: 'Insert' }).click()
    await page.waitForTimeout(1200)
  }),
  weldslidesShot('weldslides-chart-data.png', home, async (page) => {
    await startDeck(page, 'Quarterly review')
    await slideThumb(page, 3).click()
    await pickMenu(page, 'Slide', 'New slide')
    await pickMenu(page, 'Insert', 'Chart…')
    await page.getByRole('dialog').getByRole('button', { name: 'Insert' }).click()
    await page.waitForTimeout(800)
    await pickMenu(page, 'Format', 'Edit data…')
    await page.getByRole('dialog').waitFor()
  }),
  weldslidesShot('weldslides-master.png', home, async (page) => {
    await startDeck(page, 'Pitch deck')
    await pickMenu(page, 'View', 'Slide master')
    await page.waitForSelector('text=Master view')
    await page.waitForTimeout(800)
  }),
  weldslidesShot('weldslides-themes.png', home, async (page) => {
    await startDeck(page, 'Pitch deck')
    await page.getByRole('button', { name: 'Themes', exact: true }).click()
    await page.waitForSelector('text=Workspace brand kit').catch(() => {})
    await page.waitForTimeout(600)
  }),
  weldslidesShot('weldslides-transitions.png', home, async (page) => {
    await startDeck(page, 'Pitch deck')
    await slideThumb(page, 2).click()
    await page.getByRole('button', { name: 'Transitions', exact: true }).click()
    await page.waitForTimeout(800)
  }),
  weldslidesShot('weldslides-animations.png', home, async (page) => {
    await startDeck(page, 'Pitch deck')
    await slideThumb(page, 2).click()
    await selectTitle(page)
    await page.getByRole('button', { name: 'Animations', exact: true }).click()
    await page.waitForTimeout(800)
  }),
  weldslidesShot('weldslides-format.png', home, async (page) => {
    await startDeck(page, 'Pitch deck')
    await slideThumb(page, 2).click()
    await selectTitle(page)
    await page.waitForSelector('text=Size and position')
  }),
  weldslidesShot('weldslides-notes.png', home, async (page) => {
    await startDeck(page, 'Pitch deck')
    await slideThumb(page, 2).click()
    await page.locator('[data-slot="notes-pane"] textarea').fill('Open with the customer story. Pause after the second point and ask who has seen this.')
    await page.waitForTimeout(600)
  }),
  weldslidesShot('weldslides-poll-dialog.png', home, async (page) => {
    await startDeck(page, 'All hands')
    await pickMenu(page, 'Insert', 'Poll…')
    await page.getByRole('dialog').waitFor()
  }),
  weldslidesShot('weldslides-export.png', home, async (page) => {
    await startDeck(page, 'Pitch deck')
    await pickMenu(page, 'File', 'Export…')
    await page.getByRole('dialog').waitFor()
  }),
  weldslidesShot('weldslides-video-dialog.png', home, async (page) => {
    await startDeck(page, 'Pitch deck')
    await pickMenu(page, 'Insert', 'Video…')
    await page.getByRole('dialog').waitFor()
  }),
)

/**
 * The other modules' guides, one file per module in ./screenshots (fixtures
 * and shots together). Each runs the real module under /preview/<module>
 * (`PreviewModuleShell`), its API answered by the shot's fixtures.
 */
screenshotManifest.push(...moduleShots)
