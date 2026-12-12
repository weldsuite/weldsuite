/**
 * WeldPanel, WeldSuite's own product analytics, on the platform: how the
 * install's own WeldPanel project sees the platform being used.
 *
 * Only a deployment whose `/config.json` names a project sends anything
 * (`env.VITE_WELDPANEL_TOKEN`, `PUBLIC_ENV` on the server): the EU edition
 * does, a self-hosted install doesn't unless its operator sets one. The
 * events go to the project's collector, `VITE_WELDPANEL_HOST`, which defaults
 * to this install's own API origin (where the Rust server serves `/s.js`,
 * `/e` and the rest).
 *
 * The SDK is bundled (`@weldsuite/panel-sdk`), loaded on its own after the
 * app starts, and told never to let a workspace's data out:
 * - pages are their route templates, never the address or the tab title
 *   (`./page.ts`);
 * - clicks carry no text: the whole document is `data-panel-mask`;
 * - sessions are never recorded and no heatmap backgrounds are sent,
 *   whatever the project's settings say.
 *
 * Signed in, the person is identified (consent is granted for them: using
 * the platform is the service), with their email and name on the profile and
 * their workspace as the `workspace` group. Signed out, the SDK forgets them
 * and counts without storing anything.
 */

import type { WeldPanel } from '@weldsuite/panel-sdk';
import { getAppApiUrl } from '@/lib/api/public-env';
import { publicEnv } from '@/lib/runtime-config';
import { panelPage, trimTrailingSlashes, type RouteTemplateOf } from './page';

export interface WeldPanelSettings {
  /** The project's public token, `wpk_…`. */
  token: string;
  /** The collector's origin, no trailing slash. */
  host: string;
}

/** The project this deployment reports to, or null when it names none. */
export function weldPanelSettings(): WeldPanelSettings | null {
  const token = publicEnv('VITE_WELDPANEL_TOKEN')?.trim();
  if (!token) return null;
  const host = trimTrailingSlashes(publicEnv('VITE_WELDPANEL_HOST')?.trim() || getAppApiUrl());
  return { token, host };
}

let panel: WeldPanel | null = null;
let loading: Promise<WeldPanel | null> | null = null;
/** Calls made while the SDK loads. */
let waiting: Array<(panel: WeldPanel) => void> = [];

/**
 * Start WeldPanel when this deployment names a project; otherwise do nothing.
 * Called once, before the first render, with the router's route matching.
 */
export function startWeldPanel(routeTemplateOf: RouteTemplateOf): void {
  if (loading || typeof window === 'undefined') return;
  const settings = weldPanelSettings();
  if (!settings) return;
  // A click's text may be a customer's name or an invoice number: none is sent.
  document.documentElement.setAttribute('data-panel-mask', '');
  loading = import('@weldsuite/panel-sdk').then(
    ({ init }) => {
      panel = init({
        token: settings.token,
        host: settings.host,
        redactPage: (page) => panelPage(page.url, routeTemplateOf),
        recording: false,
      });
      for (const run of waiting.splice(0)) run(panel);
      return panel;
    },
    () => {
      waiting = [];
      return null;
    },
  );
}

function withPanel(run: (panel: WeldPanel) => void): void {
  if (panel) run(panel);
  else if (loading) waiting.push(run);
}

/** A product event. `lib/analytics.ts`' `track()` sends every one here too. */
export function trackWeldPanel(name: string, props?: Record<string, unknown>): void {
  withPanel((p) => p.track(name, props));
}

export interface WeldPanelPerson {
  userId: string;
  email?: string | null;
  name?: string | null;
}

/** The signed-in person: consent, their id, and their email and name on the profile. */
export function identifyWeldPanel(person: WeldPanelPerson): void {
  withPanel((p) => {
    p.consent.grant();
    p.identify(person.userId);
    const profile: Record<string, string> = {};
    if (person.email) profile.email = person.email;
    if (person.name) profile.name = person.name;
    if (Object.keys(profile).length) p.people.set(profile);
  });
}

/** The workspace the person works in, as the `workspace` group (`workspaces.id`), with its name. */
export function setWeldPanelWorkspace(workspace: { id: string; name?: string | null }): void {
  withPanel((p) => p.group('workspace', workspace.id, workspace.name ? { name: workspace.name } : undefined));
}

/** Signed out: forget the person and their workspace, and keep nothing in the browser. */
export function forgetWeldPanelPerson(): void {
  withPanel((p) => {
    p.reset();
    p.consent.revoke();
  });
}

/** Tests only: back to before `startWeldPanel()`. */
export function resetWeldPanelForTests(): void {
  panel = null;
  loading = null;
  waiting = [];
  document.documentElement.removeAttribute('data-panel-mask');
}
