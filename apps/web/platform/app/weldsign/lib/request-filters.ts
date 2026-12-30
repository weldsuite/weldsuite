/**
 * The Filter and "Group by" of the signature request lists. The server filters
 * on a folder and a search only, so the rest narrows the rows loaded so far;
 * the page keeps loading until it has enough of them.
 */

import {
  SIGN_ENVELOPE_STATUSES,
  SIGN_FOLDER_STATUSES,
  type SignEnvelopeFolder,
  type SignEnvelopeStatus,
  type SignEnvelopeSummary,
} from '@weldsuite/app-api-client/schemas/weldsign';
import type { ActiveFilter } from '@/components/entity-list';
import { parseCalendarDay, toCalendarDay } from '@/lib/calendar-day';

/** The statuses a request on this page can have. */
export function statusesOf(folder: SignEnvelopeFolder): readonly SignEnvelopeStatus[] {
  return folder === 'all' ? SIGN_ENVELOPE_STATUSES : SIGN_FOLDER_STATUSES[folder];
}

const isFinished = (filter: ActiveFilter) => filter.operator !== '' && filter.value !== '';

/**
 * The folder to ask the server for. A status picked on "All requests" is in one
 * folder, so only that one is loaded.
 */
export function folderToLoad(folder: SignEnvelopeFolder, filters: readonly ActiveFilter[]): SignEnvelopeFolder {
  if (folder !== 'all') return folder;
  const status = filters.find((filter) => filter.field === 'status' && filter.operator === 'is' && filter.value !== '')?.value;
  if (!status) return folder;
  const folders = ['drafts', 'in_progress', 'completed', 'closed'] as const;
  return folders.find((candidate) => (SIGN_FOLDER_STATUSES[candidate] as readonly string[]).includes(status)) ?? folder;
}

/** Whether a day (`YYYY-MM-DD`) is on, before or after the picked one. */
function matchesDay(day: string, { operator, value }: ActiveFilter): boolean {
  if (operator === 'before') return day < value;
  if (operator === 'after') return day > value;
  return day === value;
}

function matches(request: SignEnvelopeSummary, filter: ActiveFilter): boolean {
  if (filter.field === 'updated') {
    const day = parseCalendarDay(request.updatedAt);
    return day !== undefined && matchesDay(toCalendarDay(day), filter);
  }
  const value = filter.field === 'sender' ? request.senderUserId : request.status;
  return (value === filter.value) === (filter.operator !== 'is not');
}

/** The requests every finished filter matches; one still being set up is skipped. */
export function applyRequestFilters(requests: SignEnvelopeSummary[], filters: readonly ActiveFilter[]): SignEnvelopeSummary[] {
  const finished = filters.filter(isFinished);
  return finished.length === 0 ? requests : requests.filter((request) => finished.every((filter) => matches(request, filter)));
}

/** True while a filter narrows the list. */
export const hasFinishedFilter = (filters: readonly ActiveFilter[]): boolean => filters.some(isFinished);
