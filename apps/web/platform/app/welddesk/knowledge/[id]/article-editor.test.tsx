import { act } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { I18nProvider } from '@weldsuite/i18n/provider';
import { ArticleEditor } from './article-editor';

interface SaveOptions {
  onSuccess: (result: unknown) => void;
  onError: (error: unknown) => void;
  onSettled: () => void;
}

const mocks = vi.hoisted(() => ({
  guarded: false,
  type: (_html: string) => {},
  update: vi.fn<(input: unknown, options: unknown) => void>(),
}));

vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock('@/lib/router', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@/components/shared/unsaved-changes-guard', () => ({
  UnsavedChangesGuard: ({ dirty }: { dirty: boolean }) => {
    mocks.guarded = dirty;
    return null;
  },
}));
vi.mock('@/components/document-editor-page', () => ({
  DocumentEditorPage: (props: { onContentChange: (html: string) => void; toolbarRight: React.ReactNode; sidePanel: React.ReactNode }) => {
    mocks.type = props.onContentChange;
    return (
      <div>
        {props.toolbarRight}
        {props.sidePanel}
      </div>
    );
  },
}));
vi.mock('./article-languages', () => ({ ArticleLanguages: () => null, useLanguageName: () => (locale: string) => locale }));
vi.mock('@/app/welddesk/components/company-multi-picker', () => ({ CompanyMultiPicker: () => null }));
vi.mock('@/hooks/queries/use-helpdesk-queries', () => ({
  useCreateArticle: () => ({ mutate: vi.fn() }),
  useUpdateArticle: () => ({ mutate: mocks.update }),
  useHelpdeskFolders: () => ({ data: { data: [] } }),
}));

const article = {
  id: 'art_1',
  title: 'Returns',
  content: '<p>Send it back</p>',
  excerpt: '',
  category: '',
  tags: ['returns'],
  author: 'Agent',
  status: 'draft' as const,
  visibility: 'public' as const,
  lastUpdated: new Date('2026-12-01'),
};

beforeEach(() => {
  mocks.update.mockReset();
  render(
    <I18nProvider initialLanguage="en">
      <ArticleEditor article={article} />
    </I18nProvider>,
  );
});

const save = () => {
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  return mocks.update.mock.calls[0][1] as SaveOptions;
};

it('asks before leaving with text or settings that are not saved', () => {
  expect(mocks.guarded).toBe(false);
  act(() => mocks.type('<p>Send it back within 30 days</p>'));
  expect(mocks.guarded).toBe(true);
  expect(screen.getByText('Unsaved changes')).toBeInTheDocument();
  act(() => mocks.type('<p>Send it back</p>'));
  expect(mocks.guarded).toBe(false);
  fireEvent.click(screen.getByText('returns'));
  expect(mocks.guarded).toBe(true);
});

it('has nothing to lose after saving, unless more was typed meanwhile', () => {
  act(() => mocks.type('<p>One</p>'));
  const { onSuccess, onSettled } = save();
  act(() => mocks.type('<p>One, two</p>'));
  act(() => {
    onSuccess({ data: { id: 'art_1' } });
    onSettled();
  });
  expect(mocks.guarded).toBe(true);
  act(() => mocks.type('<p>One</p>'));
  expect(mocks.guarded).toBe(false);
});

it('keeps asking when saving failed', () => {
  act(() => mocks.type('<p>One</p>'));
  const { onError, onSettled } = save();
  act(() => {
    onError(new Error('offline'));
    onSettled();
  });
  expect(mocks.guarded).toBe(true);
});
