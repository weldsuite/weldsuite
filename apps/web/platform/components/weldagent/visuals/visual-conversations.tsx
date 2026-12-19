/**
 * Rows in the shared conversation-list style that WeldMail's inbox and
 * WeldDesk's ticket list use (`ConversationListItem`), grouped under the same
 * day headers: no header for today, "Yesterday 2", "Tuesday 1", … A row
 * without a time goes last, without a header.
 */

import {
  ConversationDateHeader,
  ConversationListItem,
  groupByDate,
  todayDateLabel,
  type ConversationItem,
} from '@/components/shared/conversation-list';

export interface ConversationRow {
  /** Its `id` must be unique in the list. */
  item: ConversationItem;
  href?: string;
  onClick?: () => void;
}

export function ConversationRows({ rows }: Readonly<{ rows: ConversationRow[] }>) {
  const byId = new Map(rows.map((row) => [row.item.id, row]));
  const hasDate = (item: ConversationItem) => !Number.isNaN(item.date.getTime());
  const groups: [string, ConversationItem[]][] = Object.entries(groupByDate(rows.map((row) => row.item).filter(hasDate)));
  const undated = rows.map((row) => row.item).filter((item) => !hasDate(item));
  if (undated.length > 0) groups.push(['', undated]);

  return (
    // The last row's bottom border would double the card's; the card clips it.
    <div className="-mb-px">
      {groups.map(([day, items]) => (
        <div key={day || 'undated'}>
          {day && day !== todayDateLabel() && <ConversationDateHeader label={day} count={items.length} />}
          {items.map((item) => {
            const row = byId.get(item.id);
            return <ConversationListItem key={item.id} item={item} href={row?.href} onClick={row?.onClick} hideUnreadCount />;
          })}
        </div>
      ))}
    </div>
  );
}

/** A moment the AI passed, or an invalid date (the row then shows no time). */
export function rowDate(date: Date | null): Date {
  return date ?? new Date(Number.NaN);
}
