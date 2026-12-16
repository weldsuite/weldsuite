/**
 * Shared helpers for WeldChat sidebar and conversation list interactions.
 *
 * Why these exist: the structural WeldChat specs open dialogs from the
 * conversation list's New menu and follow links in the module sidebar. Two things make `page.goto('/weldchat')` fragile
 * when the suite runs in parallel against the shared test workspace:
 *
 *   1. The /weldchat INDEX redirects to a channel whenever ANY channel exists
 *      (page.tsx picks `find(isDefault) || data.data[0]`). A parallel
 *      messaging spec seeds channels, so the index redirects — and that late
 *      navigation (plus the sidebar re-rendering as channels come and go)
 *      races whatever the test is doing on the page.
 *   2. A click issued before React attaches the onClick (slow hydration
 *      under parallel CPU load) is silently dropped, so the menu or the
 *      dialog never opens.
 *
 * Both are avoided by (a) navigating to a STABLE leaf route that never
 * redirects and (b) retrying the click until the dialog actually appears.
 */

import { expect, type Locator, type Page } from '@playwright/test';

/** A weldchat leaf route that always renders the sidebar and never redirects. */
export const WELDCHAT_STABLE_ROUTE = '/weldchat/activity';

/** Navigate to a stable weldchat route and wait for the sidebar to render. */
export async function gotoWeldchatSidebar(
  page: Page,
  route: string = WELDCHAT_STABLE_ROUTE,
): Promise<void> {
  await page.goto(route);
  await expect(page.getByTestId('app-sidebar')).toBeVisible({ timeout: 15_000 });
}

/**
 * A page with the conversation list beside it that never redirects: the DM
 * index (`/weldchat` itself redirects to a channel whenever one exists).
 */
export const WELDCHAT_LIST_ROUTE = '/weldchat/dm';

/**
 * Open a dialog from the conversation list's New menu (New channel, New
 * message, New group, New section) and return the dialog locator. Retries
 * opening the menu and picking the item until the dialog is visible, for the
 * hydration race described above.
 */
export async function openNewMenuDialog(page: Page, item: RegExp): Promise<Locator> {
  await gotoWeldchatSidebar(page, WELDCHAT_LIST_ROUTE);
  const list = page.getByRole('navigation', { name: /^Conversations$/i });
  const newButton = list.getByRole('button', { name: /^New$/i });
  await expect(newButton).toBeVisible({ timeout: 15_000 });

  const dialog = page.getByRole('dialog');
  await expect(async () => {
    if (!(await page.getByRole('menu').isVisible())) await newButton.click();
    await page.getByRole('menuitem', { name: item }).click({ timeout: 2_000 });
    await expect(dialog).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 25_000 });

  return dialog;
}
