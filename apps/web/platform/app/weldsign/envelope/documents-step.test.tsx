import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { I18nProvider } from '@weldsuite/i18n/provider';
import { en } from '@weldsuite/i18n/locales/en';
import { ApiError } from '@weldsuite/api-client';
import { SIGN_LIMITS, type SignDocumentDto, type SignEnvelopeDetail } from '@weldsuite/app-api-client/schemas/weldsign';

/** A PDF from elsewhere, and one written here: it says it carries its document. */
const PDF = '%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>';
const WRITTEN_PDF = '%PDF-1.7\n1 0 obj\n<< /Type /Catalog /PieceInfo << /WeldDocs << /LastModified (D:20261230120000Z) /Private 9 0 R >> >> >>';
const pdfResponse = (text: string) => ({ ok: true, status: 200, arrayBuffer: async () => new TextEncoder().encode(text).buffer });

const sharedCalls = () => ({
  uploadDocument: vi.fn(),
  addDocumentFromDrive: vi.fn(),
  reorderDocuments: vi.fn(),
  removeDocument: vi.fn(),
  documentContent: vi.fn(async () => pdfResponse(PDF)),
});
const api = vi.hoisted(() => ({ weldsign: {} as Record<string, unknown> }));
const calls = vi.hoisted(() => ({ envelope: {} as ReturnType<typeof sharedCalls>, template: {} as ReturnType<typeof sharedCalls> }));
const state = vi.hoisted(() => ({ permissions: new Set<string>(), files: [] as unknown[] }));
const navigate = vi.hoisted(() => vi.fn());
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }));
vi.mock('@/lib/api/use-app-api', () => ({ useAppApi: () => api }));
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => navigate }));
vi.mock('@weldsuite/permissions/react', () => ({ useCan: (permission: string) => state.permissions.has(permission) }));
vi.mock('@/hooks/queries/use-drive-queries', () => ({
  useDriveFiles: () => ({ data: { success: true, data: state.files, pagination: { hasMore: false } }, isLoading: false, isError: false }),
  useDriveFolders: () => ({ data: undefined, isLoading: false, isError: false }),
  useSharedWithMe: () => ({ data: undefined, isLoading: false, isError: false }),
}));
vi.mock('sonner', () => ({ toast }));

import { AddDocumentMenu, DocumentDialogs, DocumentList, DocumentsStep, useDocuments } from './documents-step';

const td = en.weldsign.editor.documents;

function driveFile(id: string, name: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    name,
    fileType: 'pdf',
    mimeType: 'application/pdf',
    fileSize: 1024 * 1024,
    source: 'drive',
    createdAt: '2026-10-20T10:00:00.000Z',
    updatedAt: '2026-10-21T10:00:00.000Z',
    ...overrides,
  };
}

function pdfDocument(index: number): SignDocumentDto {
  return { id: `sgd_${index}`, name: `Doc ${index}.pdf`, position: index, sizeBytes: 1024, pageCount: 1, pageSizes: [], sha256: 'x', createdAt: '2026-10-20T10:00:00.000Z' };
}

function draft(overrides: Partial<SignEnvelopeDetail> = {}): SignEnvelopeDetail {
  return { id: 'sgn_1', kind: 'envelope', title: 'Agreement', status: 'draft', documents: [], recipientList: [], fields: [], canEdit: true, ...overrides } as unknown as SignEnvelopeDetail;
}

function renderStep(envelope: SignEnvelopeDetail, editable = true) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <I18nProvider initialLanguage="en">
        <DocumentsStep envelope={envelope} editable={editable} />
      </I18nProvider>
    </QueryClientProvider>,
  );
}

/** A request's side panel: the add button beside the title, the list, and the dialogs it opens. */
function PanelDocuments({ envelope, ...options }: Readonly<{ envelope: SignEnvelopeDetail } & Parameters<typeof useDocuments>[2]>) {
  const docs = useDocuments(envelope, true, options);
  return (
    <>
      {docs.canAdd && <AddDocumentMenu docs={docs} />}
      <DocumentList docs={docs} onOpen={() => undefined} />
      <DocumentDialogs docs={docs} />
    </>
  );
}

function renderPanel(envelope: SignEnvelopeDetail, options: Parameters<typeof useDocuments>[2] = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <I18nProvider initialLanguage="en">
        <PanelDocuments envelope={envelope} {...options} />
      </I18nProvider>
    </QueryClientProvider>,
  );
}

const importButton = () => screen.queryByRole('button', { name: en.common.actions.import });
/** Import, then WeldDrive in its menu. */
async function importFromDrive(user: ReturnType<typeof userEvent.setup>) {
  await user.click(importButton()!);
  await user.click(screen.getByRole('menuitem', { name: td.source.drive }));
}

beforeAll(() => {
  const proto = window.HTMLElement.prototype as unknown as Record<string, unknown>;
  proto.hasPointerCapture ??= () => false;
  proto.setPointerCapture ??= () => undefined;
  proto.releasePointerCapture ??= () => undefined;
  proto.scrollIntoView ??= () => undefined;
});

beforeEach(() => {
  calls.envelope = sharedCalls();
  calls.template = sharedCalls();
  api.weldsign = { ...calls.envelope, templates: { ...calls.template } };
  state.permissions = new Set(['files:read']);
  state.files = [driveFile('fil_1', 'Service agreement.pdf'), driveFile('fil_2', 'NDA.pdf'), driveFile('fil_3', 'Notes.docx', { fileType: 'document', mimeType: 'text/plain' })];
  for (const fn of Object.values(toast)) fn.mockReset();
  navigate.mockReset().mockResolvedValue(undefined);
  calls.envelope.addDocumentFromDrive.mockResolvedValue({ data: pdfDocument(1) });
  calls.template.addDocumentFromDrive.mockResolvedValue({ data: pdfDocument(1) });
  calls.envelope.uploadDocument.mockResolvedValue({ data: pdfDocument(1) });
});

afterEach(() => cleanup());

describe('documents step: add from WeldDrive', () => {
  it('offers it under Import, after the computer, with files:read', async () => {
    const user = userEvent.setup();
    renderStep(draft());
    await user.click(importButton()!);
    expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual([td.source.computer, td.source.drive]);
  });

  it('leaves it out without files:read: Import then opens the file chooser at once', async () => {
    const choose = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(() => undefined);
    state.permissions = new Set();
    const user = userEvent.setup();
    renderStep(draft());
    await user.click(importButton()!);
    expect(screen.queryByRole('menu')).toBeNull();
    expect(choose).toHaveBeenCalledTimes(1);
    choose.mockRestore();
  });

  it('leaves it out for a request that can not be changed, and when the request is full', () => {
    renderStep(draft(), false);
    expect(importButton()).toBeNull();
    cleanup();

    renderStep(draft({ documents: Array.from({ length: SIGN_LIMITS.maxDocuments }, (_, i) => pdfDocument(i)) }));
    expect(importButton()).toBeNull();
  });

  it('lists the PDFs of WeldDrive and copies the chosen ones in, one after another', async () => {
    const user = userEvent.setup();
    renderStep(draft());

    await importFromDrive(user);
    expect(screen.getByText(td.drive.title, { selector: '[data-slot="dialog-title"]' })).toBeInTheDocument();
    // Only PDFs are offered, however the list came back.
    expect(screen.queryByRole('checkbox', { name: 'Notes.docx' })).toBeNull();

    await user.click(screen.getByRole('checkbox', { name: 'Service agreement.pdf' }));
    await user.click(screen.getByRole('checkbox', { name: 'NDA.pdf' }));
    await user.click(screen.getByRole('button', { name: td.drive.confirm }));

    await waitFor(() => expect(calls.envelope.addDocumentFromDrive).toHaveBeenCalledTimes(2));
    expect(calls.envelope.addDocumentFromDrive).toHaveBeenNthCalledWith(1, 'sgn_1', { fileId: 'fil_1' });
    expect(calls.envelope.addDocumentFromDrive).toHaveBeenNthCalledWith(2, 'sgn_1', { fileId: 'fil_2' });
    expect(calls.template.addDocumentFromDrive).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('says why a PDF was refused, and still adds the others', async () => {
    calls.envelope.addDocumentFromDrive.mockRejectedValueOnce(new ApiError('This PDF is password protected', 400));
    const user = userEvent.setup();
    renderStep(draft());

    await importFromDrive(user);
    await user.click(screen.getByRole('checkbox', { name: 'Service agreement.pdf' }));
    await user.click(screen.getByRole('checkbox', { name: 'NDA.pdf' }));
    await user.click(screen.getByRole('button', { name: td.drive.confirm }));

    await waitFor(() => expect(calls.envelope.addDocumentFromDrive).toHaveBeenCalledTimes(2));
    expect(toast.error).toHaveBeenCalledWith('Could not add Service agreement.pdf: This PDF is password protected');
    expect(toast.error).toHaveBeenCalledTimes(1);
  });

  it('offers no more PDFs than the request has room for', async () => {
    const user = userEvent.setup();
    renderStep(draft({ documents: Array.from({ length: SIGN_LIMITS.maxDocuments - 1 }, (_, i) => pdfDocument(i)) }));

    await importFromDrive(user);
    await user.click(screen.getByRole('checkbox', { name: 'Service agreement.pdf' }));

    // Room for one: the next pick takes the place of the first.
    await user.click(screen.getByRole('checkbox', { name: 'NDA.pdf' }));
    expect(screen.getByRole('checkbox', { name: 'Service agreement.pdf' })).not.toBeChecked();
    await user.click(screen.getByRole('button', { name: td.drive.confirm }));

    await waitFor(() => expect(calls.envelope.addDocumentFromDrive).toHaveBeenCalledTimes(1));
    expect(calls.envelope.addDocumentFromDrive).toHaveBeenCalledWith('sgn_1', { fileId: 'fil_2' });
  });

  it('copies into a template through the template API', async () => {
    const user = userEvent.setup();
    renderStep(draft({ id: 'sgt_1', kind: 'template' }));

    await importFromDrive(user);
    await user.click(screen.getByRole('checkbox', { name: 'NDA.pdf' }));
    await user.click(screen.getByRole('button', { name: td.drive.confirm }));

    await waitFor(() => expect(calls.template.addDocumentFromDrive).toHaveBeenCalledWith('sgt_1', { fileId: 'fil_2' }));
    expect(calls.envelope.addDocumentFromDrive).not.toHaveBeenCalled();
  });

  it('does not touch the draft when the picker is cancelled', async () => {
    const user = userEvent.setup();
    renderStep(draft());

    await importFromDrive(user);
    await user.click(screen.getByRole('button', { name: en.common.actions.close }));

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(calls.envelope.addDocumentFromDrive).not.toHaveBeenCalled();
  });
});

describe('side panel: one add button with a menu', () => {
  it('asks where the PDFs come from, and opens the WeldDrive picker from it', async () => {
    const user = userEvent.setup();
    renderPanel(draft());
    expect(importButton()).toBeNull();

    await user.click(screen.getByRole('button', { name: td.add }));
    expect(screen.getByRole('menuitem', { name: td.source.computer })).toBeInTheDocument();
    await user.click(screen.getByRole('menuitem', { name: td.source.drive }));

    expect(screen.getByText(td.drive.title, { selector: '[data-slot="dialog-title"]' })).toBeInTheDocument();
  });

  it('opens the file chooser for "From your computer"', async () => {
    const choose = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(() => undefined);
    const user = userEvent.setup();
    renderPanel(draft());

    await user.click(screen.getByRole('button', { name: td.add }));
    await user.click(screen.getByRole('menuitem', { name: td.source.computer }));

    expect(choose).toHaveBeenCalledTimes(1);
    choose.mockRestore();
  });

  it('leaves WeldDrive out of the menu without files:read', async () => {
    state.permissions = new Set();
    const user = userEvent.setup();
    renderPanel(draft());

    await user.click(screen.getByRole('button', { name: td.add }));

    expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual([td.write, td.source.computer]);
  });

  it('numbers the documents only when there is an order to show', () => {
    renderPanel(draft({ documents: [pdfDocument(1)] }));
    expect(screen.getByText('Doc 1.pdf')).toBeInTheDocument();
    expect(screen.queryByText('1')).toBeNull();
    cleanup();

    renderPanel(draft({ documents: [pdfDocument(1), pdfDocument(2)] }));
    expect(screen.getByText('1')).toBeInTheDocument();
    expect(screen.getByText('2')).toBeInTheDocument();
  });

  it('is left out when the request is full', () => {
    renderPanel(draft({ documents: Array.from({ length: SIGN_LIMITS.maxDocuments }, (_, i) => pdfDocument(i)) }));
    expect(screen.queryByRole('button', { name: td.add })).toBeNull();
  });
});

describe('writing a document here', () => {
  it('opens the writer from the buttons and from the menu', async () => {
    const user = userEvent.setup();
    renderStep(draft());
    await user.click(screen.getByRole('button', { name: td.write }));
    expect(navigate).toHaveBeenLastCalledWith({ to: '/weldsign/$envelopeId/write', params: { envelopeId: 'sgn_1' }, search: {} });
    cleanup();

    renderPanel(draft({ id: 'sgt_1', kind: 'template' }));
    await user.click(screen.getByRole('button', { name: td.add }));
    await user.click(screen.getByRole('menuitem', { name: td.write }));
    expect(navigate).toHaveBeenLastCalledWith({ to: '/weldsign/templates/$templateId/write', params: { templateId: 'sgt_1' }, search: {} });
  });

  it('does not offer it while one is written on the page itself', async () => {
    const user = userEvent.setup();
    renderPanel(draft(), { writing: true });
    await user.click(screen.getByRole('button', { name: td.add }));
    expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual([td.source.computer, td.source.drive]);
  });

  it('saves what is being written before an upload, and uploads nothing when that fails', async () => {
    const file = new File(['%PDF-1.7'], 'contract.pdf', { type: 'application/pdf' });
    const user = userEvent.setup();
    const beforeAdd = vi.fn(async () => null as number | null);
    renderPanel(draft(), { writing: true, beforeAdd });
    await user.upload(fileInput(), file);
    await waitFor(() => expect(beforeAdd).toHaveBeenCalledTimes(1));
    expect(calls.envelope.uploadDocument).not.toHaveBeenCalled();

    beforeAdd.mockResolvedValue(1);
    await user.upload(fileInput(), file);
    await waitFor(() => expect(calls.envelope.uploadDocument).toHaveBeenCalledWith('sgn_1', file));
  });

  it('offers Edit on a document that was written here only', async () => {
    calls.envelope.documentContent.mockImplementation(async (...args: unknown[]) => pdfResponse(args[1] === 'sgd_2' ? WRITTEN_PDF : PDF));
    const user = userEvent.setup();
    renderPanel(draft({ documents: [pdfDocument(1), pdfDocument(2)] }));
    await waitFor(() => expect(calls.envelope.documentContent).toHaveBeenCalledTimes(2));

    await user.click(rowMenu('Doc 1.pdf'));
    expect(await screen.findByRole('menuitem', { name: td.remove })).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: en.common.actions.edit })).toBeNull();
    await user.keyboard('{Escape}');

    await user.click(rowMenu('Doc 2.pdf'));
    await user.click(await screen.findByRole('menuitem', { name: en.common.actions.edit }));
    expect(navigate).toHaveBeenCalledWith({ to: '/weldsign/$envelopeId/write', params: { envelopeId: 'sgn_1' }, search: { document: 'sgd_2' } });
  });
});

describe('documents step: the rest still works', () => {
  it('uploads a PDF from the computer', async () => {
    const user = userEvent.setup();
    renderStep(draft());
    const file = new File(['%PDF-1.7'], 'contract.pdf', { type: 'application/pdf' });

    await user.upload(fileInput(), file);

    await waitFor(() => expect(calls.envelope.uploadDocument).toHaveBeenCalledWith('sgn_1', file));
  });

  it('lists the documents of the request, in order', () => {
    renderStep(draft({ documents: [pdfDocument(1), pdfDocument(2)] }));
    expect(screen.getAllByText(/^Doc \d\.pdf$/).map((name) => name.textContent)).toEqual(['Doc 1.pdf', 'Doc 2.pdf']);
  });
});

/** The row itself is a button with the same name; its menu's button is the one that opens a menu. */
function rowMenu(name: string): HTMLElement {
  return screen.getAllByRole('button', { name }).find((button) => button.getAttribute('aria-haspopup') === 'menu')!;
}

function fileInput(): HTMLInputElement {
  return document.querySelector('input[type="file"]') as HTMLInputElement;
}
