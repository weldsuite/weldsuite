/**
 * What the WeldMail sidebar reads from the path: which mailbox it is scoped
 * to, and its links to pages that belong to no mailbox.
 */

import { BarChart3 } from 'lucide-react';
import type { MenuGroupProps } from '@/components/app-sidebar-layout';
import type { MailAccountRow } from '@weldsuite/app-api-client/domains/mail-accounts';

/** Pages under `/weldmail/` whose first segment is not a mailbox id. */
export const STATIC_MAIL_ROUTES: ReadonlySet<string> = new Set([
  'inbox',
  'search',
  'scheduled',
  'snoozed',
  'settings',
  'setup',
  'domains',
  'ai',
  'unified',
  'stats',
  'subscriptions',
  'analytics',
]);

/**
 * Resolve the account the sidebar is scoped to: the accountId in the pathname
 * (absent in unified mode or on static routes), else the default/first account.
 */
export function resolveMailAccountId(
  pathname: string | null | undefined,
  isUnified: boolean,
  accounts: readonly Pick<MailAccountRow, 'id' | 'isDefault'>[],
): string | undefined {
  const accountIdMatch = isUnified ? null : pathname?.match(/^\/weldmail\/([^/]+)/);
  const rawAccountId = accountIdMatch?.[1];
  const accountId = rawAccountId && !STATIC_MAIL_ROUTES.has(rawAccountId) ? rawAccountId : undefined;
  if (accountId) return accountId;
  if (accounts.length === 0) return undefined;
  return accounts.find((a) => a.isDefault)?.id || accounts[0]?.id;
}

/**
 * The Analytics overview's link (ADR EVT-023): behind its own permission, and
 * its numbers count only the mailboxes the member may open.
 */
export function mailAnalyticsGroup(title: string): MenuGroupProps {
  return {
    group: '',
    items: [{ title, href: '/weldmail/analytics', icon: BarChart3, permission: 'weldmail:analytics:read' }],
  };
}
