import { describe, expect, it } from 'vitest';
import type { ThreadSummary } from '../lib/thread-utils';
import { draftIdOf } from './message-list';

const thread = (extra: Record<string, unknown> = {}) =>
  ({ threadId: 'thr_1', subject: 'Hi', ...extra }) as unknown as ThreadSummary;

describe('draftIdOf', () => {
  it('names the draft record an account Drafts row stands for', () => {
    expect(draftIdOf(thread({ threadId: 'drf_1', isDraft: true, draftId: 'drf_1' }))).toBe('drf_1');
  });

  it('is empty for an ordinary thread, such as a row in the unified Drafts view', () => {
    expect(draftIdOf(thread())).toBeUndefined();
    expect(draftIdOf(thread({ draftId: '' }))).toBeUndefined();
  });
});
