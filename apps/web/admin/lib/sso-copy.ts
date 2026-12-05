import { adminCopy } from './i18n';

/**
 * Labels of the `sso.*` admin audit actions (`admin.ssoActivity`). Global's
 * billing worker recorded them; they stay in the activity log after Global
 * moved into this install.
 */
export function ssoActionLabel(action: string): string | null {
  return adminCopy().ssoActivity[action] ?? null;
}
