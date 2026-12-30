/**
 * WeldDocs, WeldSheets and WeldBoard keep their files in the browser on their
 * preview routes (IndexedDB `<app>:preview`), where the real apps sync them
 * through a live room. This puts files there before the app opens, so its home
 * page has a list to show, and hides the note that only a preview has.
 */
export function localFiles(page, { app, idPrefix, rows, note }) {
  // It runs in the page the video is filmed in first, before the app's frame
  // loads, and `onupgradeneeded` fires only once per browser.
  return page.addInitScript(
    ({ app, idPrefix, rows, note }) => {
      const request = indexedDB.open(`${app}:preview`, 1)
      request.onupgradeneeded = () => {
        const meta = request.result.createObjectStore('meta', { keyPath: 'id' })
        request.result.createObjectStore('snapshots')
        rows.forEach(([name, updated, created], n) =>
          meta.put({
            id: `${idPrefix}help${String(n).padStart(2, '0')}`,
            name,
            createdAt: Date.parse(created),
            updatedAt: Date.parse(updated),
            canEdit: true,
          }),
        )
      }
      request.onsuccess = () => request.result.close()

      new MutationObserver(() => {
        const found = document.evaluate(`//*[text()="${note}"]`, document, null, XPathResult.FIRST_ORDERED_NODE_TYPE).singleNodeValue
        if (found) found.style.visibility = 'hidden'
      }).observe(document, { childList: true, subtree: true })
    },
    { app, idPrefix, rows, note },
  )
}

/**
 * Loads an editor's code while the home page is still on screen, so the video
 * goes from the one to the other without a placeholder in between. The app
 * does the same for a link the cursor points at.
 */
export async function preloadEditor(page, app) {
  await page.waitForFunction(() => Boolean(window.__TSR_ROUTER__))
  await page.evaluate((to) => window.__TSR_ROUTER__.preloadRoute({ to }).then(() => undefined), `/preview/${app}/preload`)
}
