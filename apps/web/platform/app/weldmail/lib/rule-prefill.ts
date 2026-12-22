/**
 * "Filter messages like this" hands the sender to the rule editor in
 * Settings → Apps → WeldMail. It goes through session storage, not the URL:
 * an address is personal data and URLs end up in history and logs.
 */

export const MAIL_RULES_SETTINGS_HREF = '/settings/apps/weldmail?tab=rules';

const KEY = 'weldmail.rulePrefill';

export interface RulePrefill {
  accountId: string;
  from: string;
}

export function writeRulePrefill(prefill: RulePrefill): void {
  window.sessionStorage.setItem(KEY, JSON.stringify(prefill));
}

export function readRulePrefill(): RulePrefill | null {
  try {
    const value: unknown = JSON.parse(window.sessionStorage.getItem(KEY) ?? 'null');
    if (!value || typeof value !== 'object') return null;
    const { accountId, from } = value as Partial<RulePrefill>;
    return typeof accountId === 'string' && typeof from === 'string' ? { accountId, from } : null;
  } catch {
    return null;
  }
}

export function clearRulePrefill(): void {
  window.sessionStorage.removeItem(KEY);
}
