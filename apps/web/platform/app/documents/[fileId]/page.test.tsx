import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { en } from '@weldsuite/i18n/locales/en';

const doc = vi.hoisted(() => ({ html: null as string | null, loadFailed: false, retry: vi.fn(), save: vi.fn(), saveNow: vi.fn(), status: 'idle' }));
vi.mock('@/lib/documents/use-html-doc', () => ({ useHtmlDoc: () => doc }));
vi.mock('@/components/paginated-doc-editor/paginated-doc-editor', () => ({
  PaginatedDocEditor: ({ initialHtml, toolbarExtra }: { initialHtml: string; toolbarExtra?: React.ReactNode }) => (
    <div data-testid="editor">
      {toolbarExtra}
      {initialHtml}
    </div>
  ),
}));
const back = vi.hoisted(() => vi.fn());
vi.mock('@/lib/router', () => ({ useParams: () => ({ fileId: 'fil_1' }), usePathname: () => '/documents/fil_1' }));
vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  useRouter: () => ({ history: { back } }),
}));

vi.mock('@/hooks/queries/use-drive-queries', () => ({ useDriveFile: () => ({ data: { data: { fileName: 'Meeting notes' } } }) }));
const guard = vi.hoisted(() => vi.fn());
vi.mock('@/components/shared/unsaved-changes-guard', () => ({ UnsavedChangesGuard: (props: { dirty: boolean }) => void guard(props) }));

import Page from './page';

beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(doc, { html: null, loadFailed: false, status: 'idle' });
});

describe('the full-screen document', () => {
  it('shows no editor when the document could not be loaded, and can try again', () => {
    doc.loadFailed = true;
    render(<Page />);
    expect(screen.getByRole('alert')).toHaveTextContent(en.welddrive.documentLoadFailed);
    expect(screen.queryByTestId('editor')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('alert').querySelector('button')!);
    expect(doc.retry).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: /back/i }));
    expect(back).toHaveBeenCalledTimes(1);
  });

  it('opens the document once it is loaded', () => {
    const { rerender } = render(<Page />);
    expect(screen.queryByTestId('editor')).not.toBeInTheDocument();
    doc.html = 'All of it';
    rerender(<Page />);
    expect(screen.getByTestId('editor')).toHaveTextContent('All of it');
    expect(screen.getByRole('heading', { name: 'Meeting notes' })).toBeInTheDocument();
  });

  it('says when it is not saved, asks before leaving, and saves again', () => {
    Object.assign(doc, { html: 'All of it', status: 'saved' });
    const { rerender } = render(<Page />);
    expect(screen.getByRole('status')).toHaveTextContent(en.welddrive.documentStatus.saved);
    expect(guard).toHaveBeenLastCalledWith({ dirty: false });
    doc.status = 'error';
    rerender(<Page />);
    expect(screen.getByRole('status')).toHaveTextContent(en.welddrive.documentStatus.notSaved);
    expect(guard).toHaveBeenLastCalledWith({ dirty: true });
    fireEvent.click(screen.getByRole('button', { name: en.welddrive.documentStatus.saveAgain }));
    expect(doc.saveNow).toHaveBeenCalledTimes(1);
  });
});
