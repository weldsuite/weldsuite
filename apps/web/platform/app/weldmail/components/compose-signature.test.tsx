import { useRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, waitFor } from '@testing-library/react';
import { dehydrate, hydrate, IsRestoringProvider, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { MailSignatureRow } from '@weldsuite/app-api-client/domains/mail-signatures';
import { mailKeys } from '@/hooks/queries/mail-keys';
import type { MailSignature, SignatureMode } from '@/app/weldmail/lib/signature';

const api = vi.hoisted(() => ({ list: vi.fn() }));
vi.mock('@/lib/api/use-app-api', () => ({ useAppApi: () => ({ mailSignatures: { list: api.list } }) }));

import { useComposeSignature } from './compose-signature';

function row(over: Partial<MailSignatureRow> = {}): MailSignatureRow {
  return {
    id: 'msig_1',
    name: 'Work',
    content: '<p>Old signature</p>',
    isDefault: true,
    accountIds: null,
    userIds: null,
    type: 'personal',
    includeInReplies: true,
    includeInForwards: true,
    position: 'above',
    tags: null,
    metadata: null,
    createdAt: '2026-12-01T10:00:00.000Z',
    updatedAt: '2026-12-01T10:00:00.000Z',
    deletedAt: null,
    ...over,
  };
}

const OLD = row();
const NEW = row({ content: '<p>New signature</p>', updatedAt: '2026-12-02T10:00:00.000Z' });

let client: QueryClient;
let select: (signature: MailSignature | null) => void;
/** Answers the pending list request. */
let respond: (rows: MailSignatureRow[]) => Promise<void>;
let fail: () => Promise<void>;
const onChange = vi.fn();

interface ComposeProps {
  autoInsert?: SignatureMode | null;
  session?: string | null;
}

function Compose({ autoInsert = 'new', session }: Readonly<ComposeProps>) {
  const editorRef = useRef<HTMLDivElement>(null);
  const signature = useComposeSignature({ editorRef, accountId: 'macc_1', autoInsert, session, onChange });
  select = signature.select;
  return <div ref={editorRef} data-testid="editor" aria-label="Body" contentEditable suppressContentEditableWarning />;
}

function openCompose(props: ComposeProps = {}) {
  const ui = (next: ComposeProps) => (
    <QueryClientProvider client={client}>
      <Compose {...next} />
    </QueryClientProvider>
  );
  const view = render(ui(props));
  return { editor: view.getByTestId('editor'), rerender: (next: ComposeProps) => view.rerender(ui(next)) };
}

/** What a page load restores, or an earlier screen left behind. */
function cacheSignatures(rows: MailSignatureRow[], updatedAt = Date.now()) {
  client.setQueryData(mailKeys.usableSignatures(), { data: rows }, { updatedAt });
}

const pause = () => act(() => new Promise<void>((resolve) => { setTimeout(resolve, 10); }));
/** Twice: React renders the answer when the first `act` ends, and the insertion waits a tick after that. */
const tick = async () => {
  await pause();
  await pause();
};

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  onChange.mockReset();
  api.list.mockReset();
  api.list.mockImplementation(
    () =>
      new Promise((resolve, reject) => {
        respond = async (rows) => {
          resolve({ data: rows });
          await tick();
        };
        fail = async () => {
          reject(new Error('offline'));
          await tick();
        };
      }),
  );
});

afterEach(() => client.clear());

describe('useComposeSignature', () => {
  it('inserts the current version after an edit in Settings left an old copy in the cache', async () => {
    cacheSignatures([OLD]);
    await client.invalidateQueries({ queryKey: mailKeys.signatures() });
    const { editor } = openCompose();
    await tick();
    await respond([NEW]);
    expect(editor).toHaveTextContent('New signature');
    expect(editor).not.toHaveTextContent('Old signature');
    expect(editor.querySelectorAll('[data-weld-signature]')).toHaveLength(1);
  });

  it('replaces an old copy that the page load restores while the request is under way', async () => {
    cacheSignatures([OLD]);
    const persisted = dehydrate(client);
    client.clear();
    const ui = (isRestoring: boolean) => (
      <QueryClientProvider client={client}>
        <IsRestoringProvider value={isRestoring}>
          <Compose />
        </IsRestoringProvider>
      </QueryClientProvider>
    );
    const view = render(ui(true));
    const editor = view.getByTestId('editor');
    await tick();
    act(() => hydrate(client, persisted));
    view.rerender(ui(false));
    await tick();
    expect(editor).toHaveTextContent('Old signature');
    await respond([NEW]);
    expect(editor).toHaveTextContent(/^New signature$/);
    expect(api.list).toHaveBeenCalledTimes(1);
  });

  it('checks a copy that still counts as fresh, for an edit made on another device', async () => {
    cacheSignatures([OLD]);
    const { editor } = openCompose();
    await tick();
    expect(api.list).toHaveBeenCalledTimes(1);
    await respond([NEW]);
    expect(editor).toHaveTextContent('New signature');
  });

  it('shows the cached signature without waiting for the request, and keeps it when that fails', async () => {
    cacheSignatures([OLD]);
    const { editor } = openCompose();
    await waitFor(() => expect(editor).toHaveTextContent('Old signature'));
    await fail();
    expect(editor).toHaveTextContent('Old signature');
  });

  it('leaves the editor alone when the cached signature was current', async () => {
    cacheSignatures([OLD]);
    const { editor } = openCompose();
    await tick();
    const block = editor.querySelector('[data-weld-signature]');
    await respond([OLD]);
    expect(editor.querySelector('[data-weld-signature]')).toBe(block);
  });

  it('inserts the signature once it arrives when nothing is cached', async () => {
    const { editor } = openCompose();
    await tick();
    expect(editor).toBeEmptyDOMElement();
    await respond([NEW]);
    expect(editor).toHaveTextContent('New signature');
    expect(api.list).toHaveBeenCalledTimes(1);
  });

  it('follows a changed default, and takes out one that is gone', async () => {
    cacheSignatures([OLD]);
    const first = openCompose({ session: 'a' });
    await tick();
    await respond([row({ isDefault: false }), row({ id: 'msig_2', content: '<p>Other</p>' })]);
    expect(first.editor).toHaveTextContent(/^Other$/);
    first.editor.innerHTML = '';
    first.rerender({ session: 'b' });
    await tick();
    expect(first.editor).toHaveTextContent('Other');
    await respond([]);
    expect(first.editor).toBeEmptyDOMElement();
  });

  it('keeps what was typed while the signature is brought up to date, and reports the change', async () => {
    cacheSignatures([OLD]);
    const { editor } = openCompose();
    await tick();
    editor.firstElementChild!.textContent = 'Hello there';
    await respond([NEW]);
    expect(editor.firstElementChild).toHaveTextContent('Hello there');
    expect(editor).toHaveTextContent('New signature');
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith(editor.innerHTML, editor.textContent);
  });

  it('does not report a refresh of a body nobody wrote in', async () => {
    cacheSignatures([OLD]);
    openCompose();
    await tick();
    await respond([NEW]);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('does not add a signature under a body typed before it arrived', async () => {
    cacheSignatures([]);
    const { editor } = openCompose();
    await tick();
    editor.innerHTML = '<div>Hello there</div>';
    await respond([NEW]);
    expect(editor.innerHTML).toBe('<div>Hello there</div>');
  });

  it('keeps a signature the user edited', async () => {
    cacheSignatures([OLD]);
    const { editor } = openCompose();
    await tick();
    editor.querySelector('p')!.textContent = 'Old signature, edited';
    await respond([NEW]);
    expect(editor).toHaveTextContent('Old signature, edited');
  });

  it('does not bring back a signature the user deleted', async () => {
    cacheSignatures([OLD]);
    const { editor } = openCompose();
    await tick();
    editor.querySelector('[data-weld-signature]')!.remove();
    await respond([NEW]);
    expect(editor.querySelector('[data-weld-signature]')).toBeNull();
  });

  it.each([
    ['another signature', row({ id: 'msig_2', content: '<p>Picked</p>' }), 'Picked'],
    ['the same signature', OLD, 'Old signature'],
    ['no signature', null, ''],
  ])('keeps the choice of %s in the picker', async (_name, picked, text) => {
    cacheSignatures([OLD]);
    const { editor } = openCompose();
    await tick();
    act(() => select(picked));
    await respond([NEW]);
    expect(editor.textContent).toBe(text);
  });

  it('keeps "no signature" when the cache had no default to insert', async () => {
    cacheSignatures([]);
    const { editor } = openCompose();
    await tick();
    act(() => select(null));
    await respond([NEW]);
    expect(editor).toBeEmptyDOMElement();
  });

  it('checks again for every mail in an editor that stays mounted, and only for a mail being written', async () => {
    cacheSignatures([OLD]);
    const { editor, rerender } = openCompose({ autoInsert: null, session: null });
    await tick();
    expect(api.list).not.toHaveBeenCalled();

    rerender({ autoInsert: 'reply', session: '1' });
    await tick();
    act(() => select(null));
    await respond([OLD]);
    expect(editor).toHaveTextContent('');

    rerender({ autoInsert: null, session: null });
    editor.innerHTML = '';
    rerender({ autoInsert: 'reply', session: '2' });
    await tick();
    expect(editor).toHaveTextContent('Old signature');
    expect(api.list).toHaveBeenCalledTimes(2);
    await respond([NEW]);
    expect(editor).toHaveTextContent('New signature');
  });

  it('ignores an answer that arrives after the reply box closed', async () => {
    cacheSignatures([OLD]);
    const { editor, rerender } = openCompose({ autoInsert: 'reply', session: '1' });
    await tick();
    rerender({ autoInsert: null, session: null });
    editor.innerHTML = '';
    await respond([NEW]);
    expect(editor).toBeEmptyDOMElement();
  });
});
