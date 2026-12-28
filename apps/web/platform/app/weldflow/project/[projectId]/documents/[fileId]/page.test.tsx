import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { en } from '@weldsuite/i18n/locales/en';

const doc = vi.hoisted(() => ({ html: null as string | null, loadFailed: false, retry: vi.fn(), save: vi.fn(), status: 'idle' }));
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
vi.mock('@/lib/router', () => ({ useParams: () => ({ projectId: 'prj_1', fileId: 'fil_1' }), useRouter: () => ({ push: back }), usePathname: () => '/' }));
vi.mock('@/app/weldflow/contexts/project-permission-context', () => ({ useProjectPermissions: () => ({ canWrite: true }) }));
vi.mock('@/app/weldflow/lib/api-client', () => ({ documentsApi: { listDocuments: async () => ({ success: false }) } }));
vi.mock('@/contexts/breadcrumb-context', () => ({ useOptionalBreadcrumbs: () => undefined }));
vi.mock('@/lib/i18n/provider', async () => {
  const { en: english } = await import('@weldsuite/i18n/locales/en');
  return { useI18n: () => ({ t: english, language: 'en' }) };
});

import Page from './page';

beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(doc, { html: null, loadFailed: false });
});

describe('a project document', () => {
  it('shows no editor when the document could not be loaded, and can try again', () => {
    doc.loadFailed = true;
    render(<Page />);
    expect(screen.getByRole('alert')).toHaveTextContent(en.welddrive.documentLoadFailed);
    expect(screen.queryByTestId('editor')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('alert').querySelector('button')!);
    expect(doc.retry).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: en.projects.documents.backToDocuments }));
    expect(back).toHaveBeenCalledTimes(1);
  });

  it('opens the document once it is loaded', () => {
    const { rerender } = render(<Page />);
    expect(screen.queryByTestId('editor')).not.toBeInTheDocument();
    doc.html = 'All of it';
    rerender(<Page />);
    expect(screen.getByTestId('editor')).toHaveTextContent('All of it');
  });
});
