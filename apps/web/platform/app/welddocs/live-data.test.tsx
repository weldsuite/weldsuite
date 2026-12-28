import { useRef, type ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { BODY, MetricsMeasurer, liveReferences, type DocModel } from '@weldsuite/docs-engine';
import { I18nProvider } from '@/lib/i18n/provider';

const mocks = vi.hoisted(() => ({
  records: vi.fn(),
  search: vi.fn(),
  refreshOn: vi.fn(),
  snapshot: vi.fn(),
  preview: false,
  toastError: vi.fn(),
}));

vi.mock('sonner', () => ({ toast: { error: mocks.toastError, success: vi.fn() } }));
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => vi.fn() }));
vi.mock('@/lib/api/use-app-api', () => {
  const api = { docs: { records: mocks.records }, search: { search: mocks.search } };
  return { useAppApi: () => api };
});
vi.mock('@/contexts/preview-mode-context', () => ({ usePreviewMode: () => mocks.preview }));
vi.mock('@/lib/workspace-url-rewrite', () => ({ useWorkspaceHref: () => (path: string) => `/acme${path}`, publicLink: (path: string) => `https://weld.test${path}` }));
vi.mock('@/components/live-blocks/use-live-source', () => {
  const api = {};
  return { useLiveSourceApi: () => api, useRefreshOnEvents: (topics: string[], refresh: () => void) => mocks.refreshOn(topics, refresh) };
});
vi.mock('@/components/live-blocks/use-live-block-types', () => ({ useLiveBlockTypes: () => ['crmList', 'panelChart'] }));
vi.mock('@/components/live-blocks/snapshot', () => ({ takeLiveSnapshot: mocks.snapshot }));
vi.mock('@/components/live-blocks/live-data-block', () => ({
  LiveDataBlock: ({ source, onSourceChange, hideActions }: { source: string; onSourceChange?: (source: string) => void; hideActions?: boolean }) => (
    <fieldset data-testid="live" data-actions={!hideActions}>
      <output>{source || 'no source'}</output>
      {onSourceChange && <button onClick={() => onSourceChange('{"v":1}')}>Pick</button>}
    </fieldset>
  ),
}));
vi.mock('./use-doc-files', () => ({ useDocDownload: () => vi.fn() }));

import { DocRecords } from './doc/doc-records';
import { DocDialogs } from './editor/dialogs';
import { Menubar } from './editor/menubar';
import { DocController } from './editor/model/doc-controller';
import { deleteObject, patchObject, selectedLive } from './editor/model/image-actions';
import { PrintView } from './editor/print-view';
import { PageView } from './editor/view/page-view';
import { useFileCopy } from './use-file-copy';

const deal = { kind: 'opportunity', id: 'opp_1' } as const;
const task = { kind: 'task', id: 'tsk_1' } as const;

function Wrapper({ children }: Readonly<{ children: ReactNode }>) {
  const queries = useRef(new QueryClient({ defaultOptions: { queries: { retry: false } } }));
  return (
    <I18nProvider>
      <QueryClientProvider client={queries.current}>{children}</QueryClientProvider>
    </I18nProvider>
  );
}

function Editor({ controller }: Readonly<{ controller: DocController }>) {
  const scroll = useRef<HTMLDivElement>(null);
  return (
    <>
      <Menubar controller={controller} name="Plan" />
      <DocDialogs controller={controller} />
      <DocRecords controller={controller} />
      <div ref={scroll}>
        <PageView controller={controller} scrollRef={scroll} />
      </div>
    </>
  );
}

const makeController = (live = true) => {
  const c = new DocController(null, { onOp: vi.fn(), measurer: new MetricsMeasurer(), title: 'Plan' });
  c.liveAvailable = live;
  return c;
};
const show = (controller: DocController) => render(<Editor controller={controller} />, { wrapper: Wrapper });
const block = (doc: DocModel) => liveReferences(doc).blocks[0]!;
/** Every word of a document's body. */
const words = (doc: DocModel) => doc.stories.get(BODY)!.text();
/** jsdom's pointer events have no position. */
const pointer = (target: Element | Window, type: string, clientY: number) => fireEvent(target, new MouseEvent(type, { clientY, bubbles: true, cancelable: true }));

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});

beforeEach(() => {
  mocks.preview = false;
  mocks.records.mockResolvedValue({ data: { views: { 'opportunity:opp_1': { title: 'Acme renewal', subtitle: null, status: 'negotiation' }, 'task:tsk_1': null } } });
  mocks.snapshot.mockResolvedValue({ title: 'Customers', href: 'https://weld.test/crm', details: 'Taken today', table: { header: ['Name'], rows: [['Acme']] } });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('a record in the text', () => {
  it('is found from the Insert menu and shows its name and status', async () => {
    const user = userEvent.setup();
    mocks.search.mockResolvedValue({ data: [{ type: 'opportunity', items: [{ id: 'opp_1', title: 'Acme renewal', subtitle: 'Acme' }] }] });
    const c = makeController();
    show(c);

    await user.click(screen.getByRole('button', { name: 'Insert' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Person, company, deal or task…' }));
    await user.type(await screen.findByRole('textbox', { name: 'Search' }), 'Acme');
    await user.click(await screen.findByRole('button', { name: 'Insert: Acme renewal' }));

    expect(liveReferences(c.doc).chips).toMatchObject([{ type: 'opportunity', ref: 'opp_1', label: '' }]);
    expect(await screen.findByText('Acme renewal · negotiation')).toBeInTheDocument();
    expect(c.dialog).toBeNull();
  });

  it('says so when this person may not see it, and is read again when it changes', async () => {
    const c = makeController();
    c.insertRecord(task);
    show(c);
    expect(await screen.findByText('Task: Not available')).toBeInTheDocument();

    const [topics, refresh] = mocks.refreshOn.mock.lastCall! as [string[], () => void];
    expect(topics).toContain('task');
    mocks.records.mockResolvedValue({ data: { views: { 'task:tsk_1': { title: 'Call Acme', subtitle: null, status: 'in_progress' } } } });
    act(() => refresh());
    expect(await screen.findByText('Call Acme · in progress')).toBeInTheDocument();
  });

  it('is selected as one and offers a link that opens it', async () => {
    const user = userEvent.setup();
    const c = makeController();
    c.insertRecord(deal);
    show(c);
    act(() => c.setSelection({ story: BODY, anchor: 0, head: 1 }));
    const link = await screen.findByRole('link', { name: 'Open' });
    expect(link.getAttribute('href')).toMatch(/^\/acme\/.*opp_1/);
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('link', { name: 'Open' })).toBeNull());
  });
});

describe('a live block in the document', () => {
  it('is inserted from the menu, asks for its source, and is deleted with its button', async () => {
    const user = userEvent.setup();
    const c = makeController();
    show(c);
    await user.click(screen.getByRole('button', { name: 'Insert' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Live data' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'CRM list' }));
    expect(block(c.doc)).toMatchObject({ type: 'crmList', source: '' });

    await user.click(await screen.findByRole('button', { name: 'Pick' }));
    expect(block(c.doc).source).toBe('{"v":1}');
    expect(screen.getByTestId('live')).toHaveTextContent('{"v":1}');

    await user.click(screen.getByRole('button', { name: 'Delete block' }));
    expect(liveReferences(c.doc).blocks).toHaveLength(0);
    act(() => c.undo());
    expect(block(c.doc).source).toBe('{"v":1}');
  });

  it('is in use only while it is selected, and Escape leaves it', () => {
    const c = makeController();
    c.insertLive('crmList');
    patchObject(c, selectedLive(c)!, { source: 'x' });
    show(c);
    const box = screen.getByRole('group', { name: 'CRM list', hidden: true });
    expect(box).not.toHaveAttribute('inert');
    expect(screen.getByTestId('live').dataset.actions).toBe('true');
    const before = c.selection;
    fireEvent.mouseDown(screen.getByTestId('live'));
    fireEvent.contextMenu(screen.getByTestId('live'));
    fireEvent.mouseUp(screen.getByTestId('live'));
    expect(c.selection).toEqual(before);
    expect(c.contextMenu).toBeNull();

    // In the choice of another source, Escape is the choice's own.
    fireEvent.keyDown(screen.getByTestId('live'), { key: 'Escape' });
    expect(selectedLive(c)).not.toBeNull();
    fireEvent.keyDown(box, { key: 'Escape' });
    expect(selectedLive(c)).toBeNull();
    expect(box).toHaveAttribute('inert');
    expect(screen.queryByRole('slider', { name: 'Change height' })).toBeNull();
  });

  it('is made taller by dragging or with the arrow keys, within its limits', () => {
    const c = makeController();
    c.insertLive('panelChart');
    show(c);
    const start = block(c.doc).height;
    const handle = screen.getByRole('slider', { name: 'Change height' });
    fireEvent.keyDown(handle, { key: 'ArrowDown' });
    expect(block(c.doc).height).toBe(start + 12);
    fireEvent.keyDown(handle, { key: 'a' });
    expect(block(c.doc).height).toBe(start + 12);

    pointer(handle, 'pointerdown', 100);
    pointer(window, 'pointermove', 50);
    pointer(window, 'pointerup', -5000);
    expect(block(c.doc).height).toBe(Number(handle.getAttribute('aria-valuemin')));
    pointer(handle, 'pointerdown', 0);
    pointer(window, 'pointerup', 9000);
    expect(block(c.doc).height).toBe(Number(handle.getAttribute('aria-valuemax')));
  });

  it('is only named, and not offered, where nothing can be read', async () => {
    const user = userEvent.setup();
    const c = makeController(false);
    c.insertLive('crmList');
    show(c);
    expect(screen.queryByTestId('live')).toBeNull();
    expect(screen.getByText('CRM list')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Insert' }));
    expect(await screen.findByRole('menuitem', { name: 'Image' })).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: 'Live data' })).toBeNull();
  });
});

describe('a file of a document with live data', () => {
  const copyOf = async (c: DocController) => {
    const { result } = renderHook(() => useFileCopy(), { wrapper: Wrapper });
    return result.current(c.doc);
  };
  const withLive = () => {
    const c = makeController();
    c.insertRecord(deal);
    c.insertRecord(task);
    for (let i = 0; i < 2; i++) {
      c.insertLive('crmList');
      const at = selectedLive(c)!;
      patchObject(c, at, { source: 'x' });
      c.setSelection({ story: BODY, anchor: at.pos + 1, head: at.pos + 1 });
    }
    return c;
  };

  it('is the document itself when nothing in it is live', async () => {
    const c = makeController();
    c.type('Hello');
    expect(await copyOf(c)).toBe(c.doc);
    expect(mocks.records).not.toHaveBeenCalled();
  });

  it('holds what its maker sees now, and leaves the document as it is', async () => {
    const c = withLive();
    const copy = await copyOf(c);
    expect(liveReferences(copy).blocks).toHaveLength(0);
    expect(words(copy)).toContain('Customers');
    expect(words(copy)).toContain('Taken today');
    // One source, read once for its two blocks.
    expect(mocks.snapshot).toHaveBeenCalledTimes(1);
    expect(liveReferences(c.doc).blocks).toHaveLength(2);
    expect(JSON.stringify(copy.toSnapshot())).toContain('Acme renewal · negotiation');
    expect(JSON.stringify(copy.toSnapshot())).toContain('Task: Not available');
    expect(JSON.stringify(c.doc.toSnapshot())).not.toContain('Acme renewal');
  });

  it('is still made when the names could not be read, and reads nothing in the preview', async () => {
    mocks.records.mockRejectedValue(new Error('offline'));
    expect(JSON.stringify((await copyOf(withLive())).toSnapshot())).toContain('Opportunity: Not available');
    vi.clearAllMocks();
    mocks.preview = true;
    const copy = await copyOf(withLive());
    expect(liveReferences(copy).blocks).toHaveLength(0);
    expect(mocks.records).not.toHaveBeenCalled();
    expect(mocks.snapshot).not.toHaveBeenCalled();
  });

  it('is what the browser prints', async () => {
    const print = vi.spyOn(window, 'print').mockImplementation(() => {});
    const c = withLive();
    c.setPrinting(true);
    render(<PrintView controller={c} />, { wrapper: Wrapper });
    expect(await screen.findAllByText(/Customers/)).not.toHaveLength(0);
    await waitFor(() => expect(print).toHaveBeenCalled());
    fireEvent(window, new Event('afterprint'));
    expect(c.printing).toBe(false);
  });

  it('is not printed when it could not be made', async () => {
    mocks.snapshot.mockRejectedValue(new Error('broken'));
    const c = withLive();
    c.setPrinting(true);
    render(<PrintView controller={c} />, { wrapper: Wrapper });
    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith('Plan could not be made.'));
    expect(c.printing).toBe(false);
  });
});

it('a deleted block takes its line with it', () => {
  const c = makeController();
  c.type('Above');
  c.insertLive('crmList');
  deleteObject(c, selectedLive(c)!);
  expect(words(c.doc)).toContain('Above');
  expect(liveReferences(c.doc).blocks).toHaveLength(0);
});
