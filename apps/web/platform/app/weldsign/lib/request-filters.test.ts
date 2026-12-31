import { describe, expect, it } from 'vitest';
import type { SignEnvelopeSummary } from '@weldsuite/app-api-client/schemas/weldsign';
import type { ActiveFilter } from '@/components/entity-list';
import { applyRequestFilters, folderToLoad, hasFinishedFilter, statusesOf } from './request-filters';

const filter = (field: string, operator: string, value: string): ActiveFilter => ({ id: `${field}-${value}`, field, operator, value });

function request(id: string, overrides: Partial<SignEnvelopeSummary>): SignEnvelopeSummary {
  return {
    id,
    kind: 'envelope',
    title: id,
    status: 'draft',
    senderUserId: 'user_1',
    senderName: 'Gert',
    documentCount: 1,
    recipients: { signers: 1, signed: 0, cc: 0 },
    recipientPreview: [],
    sentAt: null,
    completedAt: null,
    expiresAt: null,
    createdAt: '2026-12-01T12:00:00.000Z',
    updatedAt: '2026-12-01T12:00:00.000Z',
    ...overrides,
  };
}

const requests = [
  request('a', { status: 'draft', updatedAt: '2026-12-01T12:00:00.000Z' }),
  request('b', { status: 'completed', senderUserId: 'user_2', updatedAt: '2026-12-10T12:00:00.000Z' }),
  request('c', { status: 'voided', updatedAt: '2026-12-20T12:00:00.000Z' }),
];
const ids = (...filters: ActiveFilter[]) => applyRequestFilters(requests, filters).map((row) => row.id);

describe('applyRequestFilters', () => {
  it('matches a status, and rules one out', () => {
    expect(ids(filter('status', 'is', 'completed'))).toEqual(['b']);
    expect(ids(filter('status', 'is not', 'completed'))).toEqual(['a', 'c']);
  });

  it('matches the sender', () => {
    expect(ids(filter('sender', 'is', 'user_2'))).toEqual(['b']);
  });

  it('matches the day of the last update', () => {
    expect(ids(filter('updated', 'is', '2026-12-10'))).toEqual(['b']);
    expect(ids(filter('updated', 'before', '2026-12-10'))).toEqual(['a']);
    expect(ids(filter('updated', 'after', '2026-12-10'))).toEqual(['c']);
  });

  it('needs every filter to match, and skips one that is not finished', () => {
    expect(ids(filter('sender', 'is', 'user_1'), filter('updated', 'after', '2026-12-10'))).toEqual(['c']);
    expect(ids(filter('status', '', ''))).toEqual(['a', 'b', 'c']);
    expect(hasFinishedFilter([filter('status', 'is', '')])).toBe(false);
  });
});

describe('folderToLoad', () => {
  it('loads just the folder of a status picked on "All requests"', () => {
    expect(folderToLoad('all', [])).toBe('all');
    expect(folderToLoad('all', [filter('status', 'is', 'draft')])).toBe('drafts');
    expect(folderToLoad('all', [filter('status', 'is', 'sent')])).toBe('in_progress');
    expect(folderToLoad('all', [filter('status', 'is', 'expired')])).toBe('closed');
    expect(folderToLoad('all', [filter('status', 'is not', 'draft')])).toBe('all');
  });

  it('keeps the folder of any other page', () => {
    expect(folderToLoad('action_required', [filter('status', 'is', 'sent')])).toBe('action_required');
  });
});

describe('statusesOf', () => {
  it('knows which statuses a page can show', () => {
    expect(statusesOf('drafts')).toEqual(['draft']);
    expect(statusesOf('closed')).toEqual(['declined', 'voided', 'expired']);
    expect(statusesOf('all')).toHaveLength(7);
  });
});
