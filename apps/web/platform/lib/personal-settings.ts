/**
 * Which settings pages a private person's workspace (the Free, Personal, Duo
 * and Family plans) leaves out. The Settings menu, the command palette and the
 * settings layout all read this list; a business workspace never does.
 */

import type { PersonalWorkspace } from '@/hooks/use-personal-workspace';
import { isFeatureAvailable } from '@/lib/edition';

/** Pages, with everything below them, that only a company needs. */
const BUSINESS_SETTINGS_PATHS: readonly string[] = [
  '/settings/roles',
  '/settings/sso',
  '/settings/brand-kit',
  '/settings/entities',
  '/settings/legal-entities',
  '/settings/api-keys',
  '/settings/webhooks',
  '/settings/custom-fields',
  '/settings/object-templates',
  '/settings/custom-objects',
  '/settings/integrations',
  '/settings/activity',
  '/settings/weldcrm',
  '/settings/apps/phone-numbers',
];

/**
 * Pages below those that stay open: connecting a Google or Outlook calendar
 * (reached from the WeldCalendar settings) or an Outlook mailbox (from WeldMail) and the page a connected account returns to.
 */
const KEPT_PATHS: readonly string[] = [
  '/settings/integrations/google-calendar',
  '/settings/integrations/outlook-calendar',
  '/settings/integrations/outlook-mail',
  '/settings/integrations/callback',
];

const isAtOrBelow = (pathname: string, path: string) => pathname === path || pathname.startsWith(`${path}/`);

/** Whether the settings page at `pathname` (without `/w/{workspace}`) is for companies only. */
export function isBusinessSettingsPath(pathname: string): boolean {
  if (KEPT_PATHS.some((path) => isAtOrBelow(pathname, path))) return false;
  return BUSINESS_SETTINGS_PATHS.some((path) => isAtOrBelow(pathname, path));
}

/** Whether the Settings menu and the command palette offer the page to this workspace. */
export function isSettingsPathOffered(pathname: string, personal: PersonalWorkspace | undefined): boolean {
  if (!personal?.isPersonal) return true;
  if (pathname === '/settings/team') return personal.hasMembers;
  if (pathname === '/settings/ai') return personal.hasAi;
  // Private people have no scheduled tasks: their WeldCalendar page holds only the calendar syncs.
  if (pathname === '/settings/apps/weldcalendar') {
    return isFeatureAvailable('google-calendar-sync') || isFeatureAvailable('microsoft-calendar-sync');
  }
  return !isBusinessSettingsPath(pathname);
}
