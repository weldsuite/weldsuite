import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { DocModel } from '@weldsuite/docs-engine';
import { I18nProvider } from '@weldsuite/i18n/provider';
import { en } from '@weldsuite/i18n/locales/en';
import { SIGN_LIMITS, type SignDocumentDto, type SignEnvelopeDetail, type SignFieldDto } from '@weldsuite/app-api-client/schemas/weldsign';
import type { DocController } from '@/app/welddocs/editor/model/doc-controller';

const api = vi.hoisted(() => ({
  weldsign: { get: vi.fn(), documentContent: vi.fn(), uploadDocument: vi.fn(), replaceFields: vi.fn(), removeDocument: vi.fn(), reorderDocuments: vi.fn(), templates: {} as Record<string, unknown> },
}));
const router = vi.hoisted(() => ({ navigate: vi.fn(), search: {} as { document?: string }, block: { shouldBlockFn: (() => false) as () => boolean }, status: 'idle' }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }));
const exportFile = vi.hoisted(() => vi.fn());
const readPdfSource = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/use-app-api', () => ({ useAppApi: () => api }));
vi.mock('@/lib/auth', () => ({ useAuth: () => ({ getToken: async () => 'token' }) }));
vi.mock('@/contexts/breadcrumb-context', () => ({ useBreadcrumbs: () => undefined }));
vi.mock('@weldsuite/permissions/react', () => ({ useCan: () => true }));
vi.mock('sonner', () => ({ toast }));
vi.mock('@tanstack/react-router', () => ({
  useParams: () => ({ envelopeId: 'sgn_1' }),
  useSearch: () => router.search,
  useNavigate: () => router.navigate,
  useBlocker: (options: { shouldBlockFn: () => boolean }) => {
    router.block = options;
    return { status: router.status, proceed: vi.fn(), reset: vi.fn() };
  },
  Link: ({ to, children }: { to: string; children: ReactNode }) => <a href={to}>{children}</a>,
}));
// jsdom has no canvas to measure text with.
HTMLCanvasElement.prototype.getContext = (() => null) as typeof HTMLCanvasElement.prototype.getContext;
vi.mock('@weldsuite/docs-engine', async (importOriginal) => {
  const engine = await importOriginal<typeof import('@weldsuite/docs-engine')>();
  return { ...engine, CanvasMeasurer: engine.MetricsMeasurer };
});
vi.mock('@/app/welddocs/doc/doc-skeleton', () => ({ DocSkeleton: () => <div data-testid="loading" /> }));
vi.mock('@/app/welddocs/use-file-copy', () => ({ useFileCopy: () => async (doc: unknown) => doc }));
vi.mock('@/app/welddocs/editor/download', () => ({ exportFile }));
vi.mock('@weldsuite/docs-engine/pdf-source', () => ({ readPdfSource, hasPdfSource: () => true }));
// The editor itself is WeldDocs' and tested there: here it is its name, its button and a way to type.
vi.mock('@/app/welddocs/editor/doc-editor', () => ({
  DocEditor: ({ controller, name, share }: { controller: DocController; name: string; share: ReactNode }) => (
    <>
      <h1>{name}</h1>
      <button type="button" onClick={() => controller.type('We agree.')}>
        Type
      </button>
      {share}
    </>
  ),
}));

import { WriteForRequestPage } from './page';

const te = en.weldsign.editor;
const A4 = { width: 595, height: 842 };

const pdf = (id: string, name = `${id}.pdf`) => ({ id, name, position: 1, sizeBytes: 1024, pageCount: 1, pageSizes: [A4] }) as SignDocumentDto;
const field = (id: string, documentId: string) =>
  ({ id, documentId, recipientId: 'rcp_1', type: 'signature', page: 0, x: 10, y: 10, width: 100, height: 40, required: true, label: null }) as SignFieldDto;
const request = (overrides: Partial<SignEnvelopeDetail> = {}) =>
  ({ id: 'sgn_1', kind: 'envelope', title: 'Service agreement', status: 'draft', documents: [], recipientList: [], fields: [], canEdit: true, ...overrides }) as unknown as SignEnvelopeDetail;

function renderPage(envelope: SignEnvelopeDetail) {
  api.weldsign.get.mockResolvedValue({ data: envelope });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <I18nProvider initialLanguage="en">
        <WriteForRequestPage />
      </I18nProvider>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  for (const fn of [...Object.values(api.weldsign), ...Object.values(toast), router.navigate, exportFile, readPdfSource]) if (typeof fn === 'function') fn.mockReset();
  router.search = {};
  router.status = 'idle';
  router.navigate.mockResolvedValue(undefined);
  exportFile.mockImplementation(async (_doc: unknown, name: string) => ({ blob: new Blob(['%PDF']), filename: `${name}.pdf`, missingImages: 0 }));
  api.weldsign.documentContent.mockResolvedValue({ ok: true, status: 200, arrayBuffer: async () => new ArrayBuffer(8) });
  api.weldsign.uploadDocument.mockResolvedValue({ data: pdf('sgd_new') });
});

afterEach(() => cleanup());

describe('writing a document for a request', () => {
  it('adds what is written as a PDF named after the request, and goes back to it', async () => {
    const user = userEvent.setup();
    renderPage(request());
    const add = await screen.findByRole('button', { name: te.write.addToRequest });
    expect(screen.getByRole('heading', { name: 'Service agreement' })).toBeInTheDocument();
    expect(add).toBeDisabled();
    expect(router.block.shouldBlockFn()).toBe(false);

    await user.click(screen.getByRole('button', { name: 'Type' }));
    expect(router.block.shouldBlockFn()).toBe(true);
    await user.click(add);

    await waitFor(() => expect(router.navigate).toHaveBeenCalledWith({ to: '/weldsign/sgn_1' }));
    expect(exportFile).toHaveBeenCalledWith(expect.anything(), 'Service agreement', 'pdf', expect.objectContaining({ keepSource: true }));
    const [id, file] = api.weldsign.uploadDocument.mock.calls[0]! as [string, File];
    expect([id, file.name, file.type]).toEqual(['sgn_1', 'Service agreement.pdf', 'application/pdf']);
    expect(router.block.shouldBlockFn()).toBe(false);
    expect(api.weldsign.removeDocument).not.toHaveBeenCalled();
  });

  it('is an untitled document while the request has no name either', async () => {
    renderPage(request({ title: en.weldsign.home.untitled }));
    expect(await screen.findByRole('heading', { name: en.welddocs.home.untitled })).toBeInTheDocument();
  });

  it('stays open with what was written when adding fails, or when the PDF is too large', async () => {
    const user = userEvent.setup();
    renderPage(request());
    await user.click(await screen.findByRole('button', { name: 'Type' }));

    api.weldsign.uploadDocument.mockRejectedValueOnce(new Error('offline'));
    await user.click(screen.getByRole('button', { name: te.write.addToRequest }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));

    exportFile.mockResolvedValueOnce({ blob: { size: SIGN_LIMITS.maxDocumentBytes + 1 }, filename: 'x.pdf', missingImages: 0 });
    await user.click(screen.getByRole('button', { name: te.write.addToRequest }));
    await waitFor(() => expect(toast.error).toHaveBeenLastCalledWith('Service agreement is larger than 25 MB'));

    expect(api.weldsign.uploadDocument).toHaveBeenCalledTimes(1);
    expect(router.navigate).not.toHaveBeenCalled();
    expect(router.block.shouldBlockFn()).toBe(true);
  });

  it('asks before leaving with something written', async () => {
    router.status = 'blocked';
    renderPage(request());
    expect(await screen.findByRole('dialog', { name: te.write.leaveTitle })).toBeInTheDocument();
  });

  it('is not offered once the request is sent', async () => {
    renderPage(request({ canEdit: false }));
    expect(await screen.findByText(te.readOnly)).toBeInTheDocument();
  });
});

describe('changing a document written before', () => {
  const written = () => request({ documents: [pdf('sgd_a'), pdf('sgd_old', 'Terms.pdf'), pdf('sgd_b')], fields: [field('f1', 'sgd_old'), field('f2', 'sgd_a')] });

  async function change(user: ReturnType<typeof userEvent.setup>) {
    router.search = { document: 'sgd_old' };
    readPdfSource.mockResolvedValue(DocModel.create().toSnapshot());
    renderPage(written());
    await user.click(await screen.findByRole('button', { name: 'Type' }));
    // The request as it is once the new PDF is in.
    api.weldsign.get.mockResolvedValue({ data: { ...written(), documents: [...written().documents, pdf('sgd_new')] } });
  }

  it('takes the place of the old PDF, with its fields', async () => {
    const user = userEvent.setup();
    await change(user);
    expect(screen.getByRole('heading', { name: 'Terms' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: te.save }));

    await waitFor(() => expect(router.navigate).toHaveBeenCalledWith({ to: '/weldsign/sgn_1' }));
    expect(api.weldsign.replaceFields).toHaveBeenCalledWith('sgn_1', { fields: [field('f1', 'sgd_new'), field('f2', 'sgd_a')] });
    expect(api.weldsign.removeDocument.mock.calls).toEqual([['sgn_1', 'sgd_old']]);
    expect(api.weldsign.reorderDocuments).toHaveBeenCalledWith('sgn_1', { documentIds: ['sgd_a', 'sgd_new', 'sgd_b'] });
    expect(toast.info).toHaveBeenCalledWith(te.write.checkFields);
  });

  it('leaves the old PDF as it was when its fields can not be moved', async () => {
    const user = userEvent.setup();
    await change(user);
    api.weldsign.replaceFields.mockRejectedValue(new Error('offline'));
    await user.click(screen.getByRole('button', { name: te.save }));

    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(api.weldsign.removeDocument.mock.calls).toEqual([['sgn_1', 'sgd_new']]);
    expect(router.navigate).not.toHaveBeenCalled();
  });

  it('says how many fields went with a page that is gone', async () => {
    const user = userEvent.setup();
    await change(user);
    const fields = [field('f1', 'sgd_old'), { ...field('f2', 'sgd_old'), page: 1 }, { ...field('f3', 'sgd_old'), page: 2 }];
    api.weldsign.get.mockResolvedValue({ data: { ...written(), fields, documents: [...written().documents, pdf('sgd_new')] } });
    await user.click(screen.getByRole('button', { name: te.save }));

    await waitFor(() => expect(router.navigate).toHaveBeenCalled());
    expect(toast.warning).toHaveBeenCalledWith('2 fields were removed, because their page is gone or smaller now.', { description: te.write.checkFields });
    expect(toast.info).not.toHaveBeenCalled();
  });

  it('says so too when no field could move', async () => {
    const user = userEvent.setup();
    await change(user);
    api.weldsign.get.mockResolvedValue({ data: { ...written(), fields: [{ ...field('f1', 'sgd_old'), page: 1 }], documents: [...written().documents, pdf('sgd_new')] } });
    await user.click(screen.getByRole('button', { name: te.save }));

    await waitFor(() => expect(router.navigate).toHaveBeenCalled());
    expect(api.weldsign.replaceFields).not.toHaveBeenCalled();
    expect(toast.warning).toHaveBeenCalledWith('1 field was removed, because its page is gone or smaller now.', undefined);
  });

  it('tries once more to remove the old PDF', async () => {
    const user = userEvent.setup();
    await change(user);
    api.weldsign.removeDocument.mockRejectedValueOnce(new Error('offline'));
    await user.click(screen.getByRole('button', { name: te.save }));

    await waitFor(() => expect(router.navigate).toHaveBeenCalled());
    expect(api.weldsign.removeDocument.mock.calls).toEqual([['sgn_1', 'sgd_old'], ['sgn_1', 'sgd_old']]);
    expect(api.weldsign.reorderDocuments).toHaveBeenCalledTimes(1);
    expect(toast.warning).not.toHaveBeenCalled();
  });

  it('is saved, once, when the old PDF can not be removed', async () => {
    const user = userEvent.setup();
    await change(user);
    api.weldsign.removeDocument.mockRejectedValue(new Error('offline'));
    await user.click(screen.getByRole('button', { name: te.save }));

    await waitFor(() => expect(router.navigate).toHaveBeenCalledWith({ to: '/weldsign/sgn_1' }));
    expect(toast.warning).toHaveBeenCalledWith(te.write.checkDocuments);
    expect(toast.error).not.toHaveBeenCalled();
    expect(api.weldsign.uploadDocument).toHaveBeenCalledTimes(1);
    expect(api.weldsign.reorderDocuments).not.toHaveBeenCalled();
    expect(router.block.shouldBlockFn()).toBe(false);
  });

  it('says so when the PDF carries no document', async () => {
    router.search = { document: 'sgd_old' };
    readPdfSource.mockResolvedValue(null);
    renderPage(written());
    expect(await screen.findByText(te.write.cannotEdit)).toBeInTheDocument();
  });
});
