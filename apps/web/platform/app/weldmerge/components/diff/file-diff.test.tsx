import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { en } from '@weldsuite/i18n/locales/en';
import type { MergePullRequestFile } from '@weldsuite/app-api-client/schemas/weldmerge-review';
import { FileDiff } from './file-diff';

vi.mock('@/lib/i18n/provider', async () => {
  const { en: english } = await import('@weldsuite/i18n/locales/en');
  return { useI18n: () => ({ t: english, language: 'en' }) };
});
vi.mock('../review/thread-card', () => ({ ThreadCard: () => null }));

const tf = en.weldmerge.reviewing.files;

function show(file: Partial<MergePullRequestFile>) {
  render(
    <FileDiff
      file={{ path: 'src/new.ts', previousPath: null, status: 'modified', additions: 0, deletions: 0, patch: null, ...file } as MergePullRequestFile}
      viewed={false}
      onViewedChange={vi.fn()}
      threads={[]}
      drafts={[]}
      canReview
      onAddDraft={vi.fn()}
      onCommentNow={vi.fn()}
      onRemoveDraft={vi.fn()}
      onReply={vi.fn()}
    />,
  );
}

describe('FileDiff without a diff', () => {
  it('says that a renamed file has no changed lines', () => {
    show({ status: 'renamed', previousPath: 'src/old.ts' });
    expect(screen.getByText(tf.renamedOnly)).toBeTruthy();
    expect(screen.queryByText(tf.noPatch)).toBeNull();
  });

  it('says that a changed file cannot be shown, renamed or not', () => {
    show({ status: 'renamed', previousPath: 'src/old.ts', additions: 900, deletions: 12 });
    expect(screen.getByText(tf.noPatch)).toBeTruthy();
  });
});
