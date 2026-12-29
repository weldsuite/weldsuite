/** What the Inbox can be narrowed down to. */

import { CRM_SIGNAL_KINDS, type CrmSignalKind, type CrmSignalRule } from '@weldsuite/app-api-client/schemas/crm-signals';
import type { SignalCopy } from './signal-text';

/** Marks a rule among the kinds in the filter. */
const RULE_PREFIX = 'rule:';

export interface InboxFilterValue {
  /** A kind of signal, or one of the workspace's own rules. */
  found?: string;
  /** Only the companies and people the member owns. */
  mine: boolean;
}

export const NO_INBOX_FILTER: InboxFilterValue = { mine: false };

export function countInboxFilters({ found, mine }: InboxFilterValue): number {
  return (found ? 1 : 0) + (mine ? 1 : 0);
}

export interface FoundOption {
  value: string;
  label: string;
}

/** What the filter offers: every kind of signal, then the workspace's own rules by name. */
export function foundOptions(copy: SignalCopy, rules: readonly CrmSignalRule[]): FoundOption[] {
  return [
    ...CRM_SIGNAL_KINDS.map((kind) => ({ value: kind, label: copy.kinds[kind] })),
    ...rules.map((rule) => ({ value: `${RULE_PREFIX}${rule.id}`, label: rule.name })),
  ];
}

/** The chosen option as the API takes it. */
export function foundQuery(found: string | undefined): { kind?: CrmSignalKind; rule?: string } {
  return {
    kind: CRM_SIGNAL_KINDS.find((kind) => kind === found),
    rule: found?.startsWith(RULE_PREFIX) ? found.slice(RULE_PREFIX.length) : undefined,
  };
}
