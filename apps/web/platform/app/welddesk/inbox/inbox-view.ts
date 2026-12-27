/**
 * How the inbox list is filtered, sorted and searched, as it stands in the
 * address (`?state=closed&sort=sla_due&q=…`). What is at its default is left out.
 */

import {
  DESK_PRIORITIES,
  type DeskConversationSort,
  type DeskConversationState,
} from '@/hooks/queries/use-desk-queries';
import { readInboxAssignee } from '@/app/welddesk/hooks/use-welddesk-sidebar-items';
import type { InboxAssigneeFilter, InboxTicketFilters } from './conversation-list';

export interface InboxView {
  assignee: InboxAssigneeFilter;
  state: DeskConversationState;
  sort: DeskConversationSort;
  ticket: InboxTicketFilters;
  search: string;
}

const SORTS: DeskConversationSort[] = ['newest', 'oldest', 'waiting_longest', 'sla_due'];
const PRIORITIES: NonNullable<InboxTicketFilters['priority']>[] = [...DESK_PRIORITIES, 'none'];

/** The address's name for each view setting. */
const PARAM = {
  assignee: 'assignee',
  state: 'state',
  sort: 'sort',
  search: 'q',
  priority: 'priority',
  ticketTypeId: 'type',
  departmentId: 'team',
  tag: 'tag',
} as const;

export function readInboxView(params: Pick<URLSearchParams, 'get'>): InboxView {
  const text = (name: string) => params.get(name) || undefined;
  return {
    assignee: readInboxAssignee(params.get(PARAM.assignee)),
    state: params.get(PARAM.state) === 'closed' ? 'closed' : 'open',
    sort: SORTS.find((sort) => sort === params.get(PARAM.sort)) ?? 'newest',
    search: params.get(PARAM.search) ?? '',
    ticket: {
      priority: PRIORITIES.find((priority) => priority === params.get(PARAM.priority)),
      ticketTypeId: text(PARAM.ticketTypeId),
      departmentId: text(PARAM.departmentId),
      tag: text(PARAM.tag),
    },
  };
}

/** Writes the changed settings into `params` and returns it. */
export function applyInboxView(params: URLSearchParams, change: Partial<InboxView>): URLSearchParams {
  const set = (name: string, value: string | undefined, standard?: string) => {
    if (value && value !== standard) params.set(name, value);
    else params.delete(name);
  };
  if (change.assignee !== undefined) set(PARAM.assignee, change.assignee, 'all');
  if (change.state !== undefined) set(PARAM.state, change.state, 'open');
  if (change.sort !== undefined) set(PARAM.sort, change.sort, 'newest');
  if (change.search !== undefined) set(PARAM.search, change.search);
  if (change.ticket) {
    set(PARAM.priority, change.ticket.priority);
    set(PARAM.ticketTypeId, change.ticket.ticketTypeId);
    set(PARAM.departmentId, change.ticket.departmentId);
    set(PARAM.tag, change.ticket.tag);
  }
  return params;
}
