import type { WebContents } from 'electron';

/**
 * The scrollbar of a website: `ScrollBar` of @weldsuite/ui (scroll-area.tsx)
 * in CSS. A grey that shows on light and dark, since a site's own colours
 * aren't known, and no track, so the page's background runs through.
 *
 * As the user's style it gives way to the site's: one that colours its
 * scrollbars or hides them keeps doing so. It stays with the ::-webkit- parts
 * for that reason. `scrollbar-color` would switch those of the site off.
 */
export const SCROLLBAR_CSS = `
::-webkit-scrollbar { width: 10px; height: 10px; }
::-webkit-scrollbar-track, ::-webkit-scrollbar-corner { background: transparent; }
::-webkit-scrollbar-thumb {
  border: 1px solid transparent;
  border-radius: 9999px;
  background: rgb(128 128 128 / 0.6) content-box;
}
::-webkit-scrollbar-thumb:vertical { min-height: 32px; border-left-width: 2px; }
::-webkit-scrollbar-thumb:horizontal { min-width: 32px; border-top-width: 2px; }
::-webkit-scrollbar-thumb:hover { background-color: rgb(128 128 128 / 0.85); }
@media (prefers-contrast: more) {
  ::-webkit-scrollbar-thumb { background-color: rgb(128 128 128); }
}
`;

/** How wide the system's own scrollbar is: 0 when it floats over the page. */
const SYSTEM_WIDTH = `(() => {
  const box = document.createElement('div');
  box.style.cssText = 'position: fixed; width: 50px; height: 50px; overflow: scroll; visibility: hidden';
  document.body.append(box);
  const width = box.offsetWidth - box.clientWidth;
  box.remove();
  return width;
})()`;

/**
 * Style the scrollbars of the page a website just went to. Not where the
 * system's float over the page, as on a Mac with a trackpad: those are thin
 * already, and styled ones would take room from the page. The title bar
 * measures it, so nothing runs in the website.
 */
export async function styleScrollbars(website: WebContents, titlebar: WebContents): Promise<void> {
  try {
    if ((await titlebar.executeJavaScript(SYSTEM_WIDTH)) === 0) return;
    if (!website.isDestroyed()) await website.insertCSS(SCROLLBAR_CSS, { cssOrigin: 'user' });
  } catch {
    // The page or the window went away: nothing left to style.
  }
}
