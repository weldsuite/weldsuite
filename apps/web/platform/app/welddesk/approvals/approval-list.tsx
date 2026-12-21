/**
 * The list column of WeldDesk's approvals, laid out as WeldFlow's My reviews
 * (and WeldMail's inbox): the 53px toolbar with the scope, the catalogue item
 * filter and search, then the waiting steps by the day they were asked.
 */

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AlertTriangle, Search } from 'lucide-react';
import { Button } from '@weldsuite/ui/components/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@weldsuite/ui/components/dropdown-menu';
import { FilterButton } from '@weldsuite/ui/components/filter-button';
import {
  ConversationDateHeader,
  ConversationListItem,
  getLabelColor,
  groupByDate,
  todayDateLabel,
  type ConversationItem,
} from '@/components/shared/conversation-list';
import { getTranslations } from '@/lib/i18n';
import { formatDistanceToNowLocalized } from '@/lib/i18n/date-locale';
import { useI18n } from '@/lib/i18n/provider';
import type { DeskApprovalScope, DeskPendingApproval } from '@/hooks/queries/use-desk-catalog-queries';

type Strings = ReturnType<typeof getTranslations<'deskCatalog'>>['approvals'];
type NameOf = (userId: string | null) => string | null;

export const APPROVAL_SCOPES: readonly DeskApprovalScope[] = ['mine', 'all'];

/** The catalogue item's name, or the stand-in for an item deleted since. */
export function itemName(row: Pick<DeskPendingApproval, 'catalogItemName'>, t: Strings): string {
  return row.catalogItemName ?? t.itemRemoved;
}

/** A catalogue item's label colour, the same on every row and in the filter. */
export function itemColor(row: Pick<DeskPendingApproval, 'catalogItemName'>, t: Strings): string {
  return getLabelColor(itemName(row, t));
}

/** "Step: Finance", when the approval is a step of a chain. */
export function stepLine(row: Pick<DeskPendingApproval, 'stepName'>, t: Strings): string | null {
  return row.stepName ? t.step.replace('{name}', row.stepName) : null;
}

/** Who decides it: "Approver: Anna", or that nobody is set. */
export function approverLine(approver: string | null | undefined, t: Strings): string {
  return approver ? t.approverLabel.replace('{name}', approver) : t.noApprover;
}

export interface ApprovalGroup {
  key: string;
  label: string;
  /** WeldMail leaves out the bar above today's rows. */
  hideHeader?: boolean;
  items: ConversationItem[];
}

/**
 * The rows by the day the step was asked, newest first. A step waiting on the
 * caller is unread (bold, with the dot), and the status line says how long it
 * has waited; "Everyone" names each step's approver.
 */
export function approvalGroups(
  rows: readonly DeskPendingApproval[],
  { t, me, scope, nameOf }: { t: Strings; me: string | null; scope: DeskApprovalScope; nameOf: NameOf },
): ApprovalGroup[] {
  const items = [...rows]
    .sort((a, b) => new Date(b.requestedAt).getTime() - new Date(a.requestedAt).getTime())
    .map<ConversationItem>((row) => {
      const waitingOnMe = Boolean(me && row.approverId === me);
      const approver = nameOf(row.approverId);
      const details = [
        `#${row.conversationNumber}`,
        stepLine(row, t),
        scope === 'all' ? approverLine(approver, t) : null,
      ].filter(Boolean);
      const label = itemName(row, t);
      return {
        id: row.approvalId,
        name: row.requesterName ?? t.unknownRequester,
        subject: row.title ?? label,
        preview: details.join(' · '),
        date: new Date(row.requestedAt),
        isRead: !waitingOnMe,
        isStarred: false,
        hasAttachments: false,
        messageCount: 1,
        unreadCount: waitingOnMe ? 1 : 0,
        statusLabel: t.waitingSince.replace('{time}', formatDistanceToNowLocalized(new Date(row.requestedAt))),
        labels: [label],
        labelColors: { [label]: itemColor(row, t) },
      };
    });
  const today = todayDateLabel();
  return Object.entries(groupByDate(items)).map(([label, groupItems]) => ({
    key: label,
    label,
    hideHeader: label === today,
    items: groupItems,
  }));
}

/** The catalogue items among the rows, in the order they first appear, with how many steps wait on each. */
export function itemOptions(rows: readonly DeskPendingApproval[], t: Strings) {
  const options = new Map<string, { id: string; name: string; color: string; count: number }>();
  for (const row of rows) {
    const option = options.get(row.catalogItemId);
    if (option) option.count += 1;
    else options.set(row.catalogItemId, { id: row.catalogItemId, name: itemName(row, t), color: itemColor(row, t), count: 1 });
  }
  return [...options.values()];
}

function matches(item: ConversationItem, query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  return [item.name, item.subject, item.preview, item.statusLabel, ...item.labels].some((value) => value?.toLowerCase().includes(needle));
}

interface ListState {
  isLoading: boolean;
  isError: boolean;
  refetch: () => unknown;
}

interface ApprovalListProps {
  /** Null when the caller may only see their own steps: the scope menu is left out. */
  scope: DeskApprovalScope | null;
  onScopeChange: (scope: DeskApprovalScope) => void;
  /** The catalogue item the rows are filtered to; undefined for every item. */
  item: string | undefined;
  onItemChange: (item: string | undefined) => void;
  /** Every row of the scope, before the item filter: the filter menu's options and counts. */
  rows: readonly DeskPendingApproval[];
  groups: ApprovalGroup[];
  state: ListState;
  emptyMessage: string;
  selectedId: string | null;
  onSelect: (id: string) => void;
}

export function ApprovalList({
  scope,
  onScopeChange,
  item,
  onItemChange,
  rows,
  groups,
  state,
  emptyMessage,
  selectedId,
  onSelect,
}: Readonly<ApprovalListProps>) {
  const { t: i18n } = useI18n();
  const actions = i18n.common.actions;
  const t = getTranslations('deskCatalog').approvals;
  const [searchQuery, setSearchQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (searchOpen) searchInputRef.current?.focus();
  }, [searchOpen]);

  const visible = groups
    .map((group) => ({ ...group, items: group.items.filter((candidate) => matches(candidate, searchQuery)) }))
    .filter((group) => group.items.length > 0);
  const options = itemOptions(rows, t);
  const scopeLabel = { mine: t.scopeMine, all: t.scopeAll };

  let body: ReactNode;
  if (state.isError) {
    body = (
      <div className="flex flex-col items-center justify-center py-20">
        <div className="mb-3 flex size-12 items-center justify-center rounded-full bg-red-100 dark:bg-red-950/40">
          <AlertTriangle className="size-5 text-red-500" aria-hidden />
        </div>
        <p className="mb-3 text-sm font-medium text-red-600">{t.loadError}</p>
        <Button type="button" variant="outline" size="sm" className="h-8 shadow-none" onClick={() => void state.refetch()}>
          {actions.retry}
        </Button>
      </div>
    );
  } else if (state.isLoading) {
    body = (
      <div className="flex flex-col items-center justify-center py-20" role="status">
        <div className="size-5 animate-spin rounded-full border-2 border-muted-foreground/30 border-t-muted-foreground" aria-hidden />
        <span className="sr-only">{i18n.common.labels.loading}</span>
      </div>
    );
  } else if (visible.length === 0) {
    body = (
      <div className="flex flex-col items-center justify-center px-6 py-20 text-center">
        <p className="text-sm text-muted-foreground">{emptyMessage}</p>
      </div>
    );
  } else {
    body = (
      <div data-testid="approvals-list">
        {visible.map((group) => (
          // A group, not a section: a named section is a landmark, and a day of rows is not one.
          <div key={group.key} role="group" aria-label={group.label}>
            {group.hideHeader ? null : <ConversationDateHeader label={group.label} count={group.items.length} />}
            {group.items.map((candidate) => (
              <ConversationListItem
                key={candidate.id}
                item={candidate}
                isSelected={candidate.id === selectedId}
                onClick={() => onSelect(candidate.id)}
              />
            ))}
          </div>
        ))}
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col overflow-hidden bg-white dark:bg-background">
      <div className="flex h-[53px] flex-shrink-0 items-center justify-between gap-2 border-b border-border px-4">
        <div className="flex items-center gap-2">
          {scope ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button type="button" variant="outline" className="h-8 px-3 text-sm text-muted-foreground shadow-none">
                  {scopeLabel[scope]}
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="w-48">
                <DropdownMenuRadioGroup value={scope} onValueChange={(value) => onScopeChange(value as DeskApprovalScope)}>
                  {APPROVAL_SCOPES.map((candidate) => (
                    <DropdownMenuRadioItem key={candidate} value={candidate}>
                      {scopeLabel[candidate]}
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <FilterButton count={item ? 1 : 0}>{actions.filter}</FilterButton>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-56">
              <DropdownMenuRadioGroup value={item ?? 'all'} onValueChange={(value) => onItemChange(value === 'all' ? undefined : value)}>
                <DropdownMenuRadioItem value="all">
                  {t.allItems}
                  <span className="ml-auto text-xs tabular-nums text-muted-foreground">{rows.length}</span>
                </DropdownMenuRadioItem>
                {options.map((option) => (
                  <DropdownMenuRadioItem key={option.id} value={option.id}>
                    <span className="size-2 flex-shrink-0 rounded-full" style={{ backgroundColor: option.color }} aria-hidden />
                    <span className="truncate">{option.name}</span>
                    <span className="ml-auto text-xs tabular-nums text-muted-foreground">{option.count}</span>
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>

        <div className="flex flex-1 items-center justify-end gap-2">
          <div
            className="flex items-center overflow-hidden transition-[width] duration-200 ease-out"
            style={{ width: searchOpen ? '100%' : '32px' }}
          >
            {searchOpen ? (
              <div className="relative w-full">
                <Search className="absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
                <input
                  ref={searchInputRef}
                  type="text"
                  placeholder={actions.search}
                  aria-label={actions.search}
                  value={searchQuery}
                  onChange={(event) => setSearchQuery(event.target.value)}
                  onBlur={() => !searchQuery && setSearchOpen(false)}
                  className="h-8 w-full rounded-md border border-border bg-background pl-8 pr-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50"
                />
              </div>
            ) : (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 w-8 flex-shrink-0 p-0 shadow-none"
                onClick={() => setSearchOpen(true)}
                aria-label={actions.search}
              >
                <Search className="size-4" aria-hidden />
              </Button>
            )}
          </div>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto px-1 md:px-0">{body}</div>
    </div>
  );
}
