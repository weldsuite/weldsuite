import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createRef, type ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { I18nProvider } from '@weldsuite/i18n/provider';
import { en } from '@weldsuite/i18n/locales/en';
import type { SignEnvelopeDetail } from '@weldsuite/app-api-client/schemas/weldsign';
import type { DocController } from '@/app/welddocs/editor/model/doc-controller';

const api = vi.hoisted(() => ({ weldsign: { uploadDocument: vi.fn(), templates: {} } }));
const block = vi.hoisted(() => ({ shouldBlockFn: (() => false) as () => boolean }));
const editor = vi.hoisted(() => ({ controller: null as unknown }));
const toast = vi.hoisted(() => ({ error: vi.fn(), info: vi.fn(), warning: vi.fn() }));
vi.mock('@/lib/api/use-app-api', () => ({ useAppApi: () => api }));
vi.mock('@/lib/auth', () => ({ useAuth: () => ({ getToken: async () => 'token' }) }));
vi.mock('sonner', () => ({ toast }));
vi.mock('@tanstack/react-router', () => ({
  useBlocker: (options: { shouldBlockFn: () => boolean }) => {
    block.shouldBlockFn = options.shouldBlockFn;
    return { status: 'idle' };
  },
}));
// jsdom has no canvas to measure text with.
HTMLCanvasElement.prototype.getContext = (() => null) as typeof HTMLCanvasElement.prototype.getContext;
vi.mock('@weldsuite/docs-engine', async (importOriginal) => {
  const engine = await importOriginal<typeof import('@weldsuite/docs-engine')>();
  return { ...engine, CanvasMeasurer: engine.MetricsMeasurer };
});
vi.mock('@/app/welddocs/use-file-copy', () => ({ useFileCopy: () => async (doc: unknown) => doc }));
vi.mock('@/app/welddocs/editor/download', () => ({
  exportFile: async (_doc: unknown, name: string) => ({ blob: new Blob(['%PDF']), filename: `${name}.pdf`, missingImages: 0 }),
}));
vi.mock('@/app/welddocs/editor/doc-editor', () => ({
  DocEditor: ({ controller, share }: { controller: DocController; share: ReactNode }) => {
    editor.controller = controller;
    return <div>{share}</div>;
  },
}));
vi.mock('../envelope/documents-step', () => ({ AddDocumentButtons: () => <button type="button">{en.common.actions.import}</button> }));

import type { DocumentsState } from '../envelope/documents-step';
import RequestWriter, { type RequestWriterHandle } from './request-writer';

const onStateChange = vi.fn();

function renderWriter(title: string) {
  const ref = createRef<RequestWriterHandle>();
  const envelope = { id: 'sgn_1', kind: 'envelope', title, documents: [], fields: [] } as unknown as SignEnvelopeDetail;
  render(
    <QueryClientProvider client={new QueryClient()}>
      <I18nProvider initialLanguage="en">
        <RequestWriter ref={ref} envelope={envelope} docs={{ canAdd: true } as DocumentsState} onStateChange={onStateChange} into={{ menus: null, toolbar: null }} />
      </I18nProvider>
    </QueryClientProvider>,
  );
  const type = (text: string) => act(() => (editor.controller as DocController).type(text));
  return { ref, type };
}

const uploaded = () => (api.weldsign.uploadDocument.mock.calls.at(-1) as [string, File])[1].name;

beforeEach(() => {
  onStateChange.mockReset();
  toast.error.mockReset();
  api.weldsign.uploadDocument.mockReset().mockResolvedValue({ data: { id: 'sgd_1' } });
});

afterEach(() => cleanup());

describe('the page a request starts with', () => {
  it('offers the other ways to add a document beside it', async () => {
    const user = userEvent.setup();
    renderWriter('Lease');
    await user.click(screen.getByRole('button', { name: en.common.actions.import }));
    expect(onStateChange).toHaveBeenLastCalledWith({ dirty: false, saving: false });
    expect(block.shouldBlockFn()).toBe(false);
  });

  it('saves what is written under the name of the request', async () => {
    const { ref, type } = renderWriter('Lease');
    type('We agree.');
    expect(onStateChange).toHaveBeenLastCalledWith({ dirty: true, saving: false });
    expect(block.shouldBlockFn()).toBe(true);

    let ok: boolean | undefined;
    await act(async () => {
      ok = await ref.current!.save();
    });
    expect(ok).toBe(true);
    expect(uploaded()).toBe('Lease.pdf');
    await waitFor(() => expect(onStateChange).toHaveBeenLastCalledWith({ dirty: false, saving: false }));
    expect(block.shouldBlockFn()).toBe(false);
  });

  it('is named after its first line while the request has no name', async () => {
    const { ref, type } = renderWriter(en.weldsign.home.untitled);
    type('Rent of a studio');
    await act(async () => void (await ref.current!.save()));
    expect(uploaded()).toBe('Rent of a studio.pdf');
  });

  it('keeps what is written when saving fails', async () => {
    api.weldsign.uploadDocument.mockRejectedValue(new Error('offline'));
    const { ref, type } = renderWriter('Lease');
    type('We agree.');
    let ok: boolean | undefined;
    await act(async () => {
      ok = await ref.current!.save();
    });
    expect(ok).toBe(false);
    expect(toast.error).toHaveBeenCalledTimes(1);
    expect(block.shouldBlockFn()).toBe(true);
  });
});
