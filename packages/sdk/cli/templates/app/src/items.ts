import type { AppRecord } from '@weldsuite/app-sdk';
import type { StatusStyle } from '@weldsuite/app-sdk/ui';
import type { Messages } from './strings';

export const ITEM_STATUSES = ['open', 'done'] as const;
export type ItemStatus = (typeof ITEM_STATUSES)[number];

/** One document in the `items` collection (declared in weldapp.json). */
export interface Item extends Record<string, unknown> {
  name: string;
  status: ItemStatus;
  notes: string;
  /** The name of the member who added it. */
  owner: string;
}

export type ItemRecord = AppRecord<Item>;

/** What the item form edits; the rest is set when the item is added. */
export type ItemFields = Pick<Item, 'name' | 'status' | 'notes'>;

/** Status pills as the grid and the panel show them: Done in green. */
export function statusStyles(t: Messages): Record<ItemStatus, StatusStyle> {
  return {
    open: { label: t.status.open },
    done: { label: t.status.done, color: 'var(--wui-success-fg)', bg: 'var(--wui-success-bg)' },
  };
}

/** A storage timestamp as a date in the member's language, e.g. "20 Dec 2026". */
export function formatDate(iso: string | undefined, locale: string): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(date);
}
