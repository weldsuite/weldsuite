import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';

const mocks = vi.hoisted(() => ({
  navigate: vi.fn(),
  mutateAsync: vi.fn(),
  savedHtml: vi.fn(),
  fileBytes: vi.fn(),
  toast: { loading: vi.fn(() => 't1'), dismiss: vi.fn(), success: vi.fn(), warning: vi.fn(), error: vi.fn() },
}));

vi.mock('sonner', () => ({ toast: mocks.toast }));
vi.mock('@/lib/auth', () => ({ useAuth: () => ({ getToken: async () => 'tok' }) }));
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => mocks.navigate }));
vi.mock('@weldsuite/permissions/react', () => ({ useCan: () => true }));
vi.mock('@/contexts/preview-mode-context', () => ({ usePreviewMode: () => false }));
vi.mock('@/hooks/use-file-upload', () => ({ useFileUpload: () => ({ uploadFile: vi.fn() }) }));
vi.mock('@/hooks/use-is-app-installed', () => ({ useIsAppInstalled: () => true }));
vi.mock('@/lib/i18n/provider', async () => {
  const { en: english } = await import('@weldsuite/i18n/locales/en');
  const { interpolate } = await import('@weldsuite/i18n/provider');
  return { useI18n: () => ({ t: english, language: 'en', format: interpolate }) };
});
vi.mock('@/lib/documents/api', () => ({ fetchSavedDocumentHtml: mocks.savedHtml }));
vi.mock('./editor/download', () => ({ downloadDocument: vi.fn() }));
vi.mock('./store/use-doc-store', () => ({ useDocMutations: () => ({ importFile: { mutateAsync: mocks.mutateAsync } }) }));
vi.mock('./files', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./files')>()),
  fileBytes: mocks.fileBytes,
}));

import { useOpenInWeldDocs } from './use-doc-files';

const DRIVE_DOCUMENT = {
  id: 'fil_1',
  name: 'Untitled document.docx',
  url: 'https://app.example.test/api/storage/private/workspaces/o/seed.docx',
  fileType: 'document',
};

beforeEach(() => {
  mocks.mutateAsync.mockResolvedValue({ meta: { id: 'doc_1', name: 'Untitled document' }, warnings: [] });
});

afterEach(() => vi.clearAllMocks());

function open() {
  const { result } = renderHook(() => useOpenInWeldDocs());
  const openFile = result.current;
  if (!openFile) throw new Error('expected WeldDocs to be offered');
  return openFile;
}

describe('useOpenInWeldDocs', () => {
  it('makes the new document from what was typed in Drive and opens it', async () => {
    mocks.savedHtml.mockResolvedValue('<p>Typed in Drive</p>');
    const openFile = open();
    await act(() => openFile(DRIVE_DOCUMENT));

    expect(mocks.fileBytes).not.toHaveBeenCalled();
    const input = mocks.mutateAsync.mock.calls[0]?.[0] as { fileName: string; bytes: Uint8Array };
    expect(input.fileName).toBe('Untitled document.html');
    expect(new TextDecoder().decode(input.bytes)).toBe('<p>Typed in Drive</p>');
    expect(mocks.navigate).toHaveBeenCalledWith({ to: '/welddocs/$docId', params: { docId: 'doc_1' } });
    expect(mocks.toast.success).toHaveBeenCalled();
  });

  it('reads the stored file when nothing was typed', async () => {
    mocks.savedHtml.mockResolvedValue(null);
    mocks.fileBytes.mockResolvedValue(new Uint8Array([1, 2, 3]));
    const openFile = open();
    await act(() => openFile(DRIVE_DOCUMENT));

    expect(mocks.fileBytes).toHaveBeenCalledWith(DRIVE_DOCUMENT.url, expect.any(Function));
    expect(mocks.mutateAsync.mock.calls[0]?.[0]).toMatchObject({ fileName: 'Untitled document.docx' });
  });

  it('says it failed when there is nothing to read', async () => {
    mocks.savedHtml.mockResolvedValue(null);
    const openFile = open();
    await act(() => openFile({ ...DRIVE_DOCUMENT, url: null }));

    expect(mocks.mutateAsync).not.toHaveBeenCalled();
    expect(mocks.navigate).not.toHaveBeenCalled();
    expect(mocks.toast.error).toHaveBeenCalled();
  });
});
