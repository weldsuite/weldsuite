import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactElement, ReactNode, Ref } from 'react';
import { en } from '@weldsuite/i18n/locales/en';
import { ApiError } from '@weldsuite/api-client';
import type { KnowPeer } from '@weldsuite/know-domain/protocol';
import PageView from './page-view';
import type { LivePageEvents, LivePageState } from './use-live-page';

type Page = {
  id: string;
  spaceId: string;
  parentId: string | null;
  title: string;
  icon: string | null;
  coverImage: string | null;
  isLocked: boolean;
  contentJson: unknown[];
};

let page: Page;
let pageError: Error | null = null;
const refetchPage = vi.fn();
const updateMetaMutate = vi.fn();
const saveContentMutate = vi.fn();
const fakeEditor = {
  document: [] as { id: string; type: string; content: unknown[] }[],
  setTextCursorPosition: vi.fn(),
  insertBlocks: vi.fn(),
  focus: vi.fn(),
};

vi.mock('@weldsuite/permissions/react', () => ({
  useCan: () => true,
}));

vi.mock('@/contexts/breadcrumb-context', () => ({
  useBreadcrumbs: () => undefined,
}));

vi.mock('@weldsuite/ui/components/page-loader', () => ({
  PageLoader: () => <div>loading</div>,
}));

// What the editor would do on a load from the server, and how it reports a local edit.
const replaceContent = vi.fn();
let editBody: ((blocks: unknown[]) => void) | undefined;
let editorProps: { editable?: boolean; collaboration?: { fragment: unknown; user: { name: string; color: string } } } = {};

vi.mock('@/components/block-editor/block-editor', () => ({
  BlockEditor: ({
    onEditorReady,
    onContentChange,
    ref,
    editable,
    collaboration,
  }: {
    onEditorReady: (editor: unknown) => void;
    onContentChange?: (blocks: unknown[]) => void;
    ref?: Ref<{ replaceContent: typeof replaceContent }>;
    editable?: boolean;
    collaboration?: typeof editorProps.collaboration;
  }) => {
    onEditorReady(fakeEditor);
    editBody = onContentChange;
    editorProps = { editable, collaboration };
    if (ref && typeof ref === 'object') ref.current = { replaceContent };
    return <div data-testid="block-editor" />;
  },
}));

// The history sheet: only whether it is open, and a restore it reports.
let restoreVersion: ((page: { contentJson: unknown[] }) => void) | undefined;
vi.mock('../components/version-history-sheet', () => ({
  VersionHistorySheet: ({
    open,
    canEdit,
    onRestored,
  }: {
    open: boolean;
    canEdit: boolean;
    onRestored: (page: { contentJson: unknown[] }) => void;
  }) => {
    restoreVersion = onRestored;
    return open ? <div data-testid="version-history" data-can-edit={String(canEdit)} /> : null;
  },
}));

// The page's live room: off (edited over REST) unless a test opens it.
let live: LivePageState | null = null;
let liveEvents: LivePageEvents | undefined;
vi.mock('./use-live-page', () => ({
  useLivePage: (_pageId: string, _enabled: boolean, events: LivePageEvents) => {
    liveEvents = events;
    return live;
  },
}));

vi.mock('@/lib/auth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/auth')>()),
  useUser: () => ({ isLoaded: true, isSignedIn: true, user: { id: 'user_me', fullName: 'Me Myself' } }),
}));

vi.mock('@/components/collab-peer-avatar', () => ({
  CollabPresence: ({ peers, label, viewingLabel }: { peers: KnowPeer[]; label: string; viewingLabel: (name: string) => string }) => (
    <ul aria-label={label}>
      {peers.map((peer) => (
        <li key={peer.clientId}>{peer.canEdit ? peer.name : viewingLabel(peer.name)}</li>
      ))}
    </ul>
  ),
}));

// Live blocks: which ones this person may insert, and what an export reads them with.
vi.mock('@/components/live-blocks/use-live-block-types', () => ({ useLiveBlockTypes: () => ['crmList'] }));
vi.mock('@/components/live-blocks/use-live-source', () => ({ useLiveSourceApi: () => ({}) }));
const exportAsMarkdown = vi.fn();
const exportAsPdf = vi.fn();
vi.mock('@/lib/router', () => ({ Link: ({ href, children }: { href: string; children: ReactNode }) => <a href={href}>{children}</a> }));
vi.mock('./page-extras', () => ({
  PageIcon: () => null,
  PageByline: () => null,
  PageQuestion: () => null,
  PageStar: () => null,
  SubPages: () => null,
}));
vi.mock('./export-page', () => ({
  exportPageAsMarkdown: (...args: unknown[]) => exportAsMarkdown(...args),
  exportPageAsPdf: (...args: unknown[]) => exportAsPdf(...args),
}));

vi.mock('@/components/block-editor/heading-outline', () => ({
  HeadingOutline: () => null,
}));

vi.mock('@/hooks/queries/use-knowledge-queries', () => ({
  useKnowledgePage: () => ({ data: pageError ? undefined : { data: page }, isLoading: false, error: pageError, refetch: refetchPage }),
  useKnowledgePageTree: () => ({ data: { data: [] } }),
  useKnowledgeSpaces: () => ({
    data: { data: [{ id: 'ks_1', canWrite: true, isMember: true, kind: 'team', visibility: 'open' }] },
  }),
  useUpdateKnowledgePageMeta: () => ({ mutate: updateMetaMutate }),
  useJoinKnowledgeSpace: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useSaveKnowledgePageContent: () => ({ mutate: saveContentMutate }),
  useCreateKnowledgePage: () => ({ mutateAsync: vi.fn() }),
}));

function titleField() {
  return screen.getByPlaceholderText(en.weldknow.page.titlePlaceholder) as HTMLTextAreaElement;
}

describe('WeldKnow page title', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    page = {
      id: 'kpag_1',
      spaceId: 'ks_1',
      parentId: null,
      title: 'Untitled',
      icon: null,
      coverImage: null,
      isLocked: false,
      contentJson: [],
    };
    fakeEditor.document = [{ id: 'blk_1', type: 'paragraph', content: [] }];
    fakeEditor.insertBlocks.mockReturnValue([{ id: 'blk_new', type: 'paragraph', content: [] }]);
  });

  it('shows the default title as an empty, focused field', () => {
    render(<PageView pageId="kpag_1" />);

    expect(titleField().value).toBe('');
    expect(document.activeElement).toBe(titleField());
  });

  it('saves a title still waiting when the page is closed', () => {
    const { unmount } = render(<PageView pageId="kpag_1" />);
    fireEvent.change(titleField(), { target: { value: 'Day One' } });
    unmount();

    expect(updateMetaMutate).toHaveBeenCalledExactlyOnceWith({ id: 'kpag_1', data: { title: 'Day One' } }, expect.anything());
  });

  it('treats the translated placeholder saved by older clients as no title', () => {
    page.title = en.weldknow.page.untitled;
    render(<PageView pageId="kpag_1" />);

    expect(titleField().value).toBe('');
  });

  it('keeps a real title and does not steal focus', () => {
    page.title = 'Onboarding Guide';
    render(<PageView pageId="kpag_1" />);

    expect(titleField().value).toBe('Onboarding Guide');
    expect(document.activeElement).not.toBe(titleField());
  });

  it('typed text replaces the default instead of landing inside it', () => {
    render(<PageView pageId="kpag_1" />);
    fireEvent.change(titleField(), { target: { value: 'Day One' } });
    fireEvent.blur(titleField());

    expect(updateMetaMutate).toHaveBeenCalledWith(
      { id: 'kpag_1', data: { title: 'Day One' } },
      expect.anything(),
    );
  });

  it('clearing a title saves the untranslated default, not the locale placeholder', () => {
    page.title = 'Onboarding Guide';
    render(<PageView pageId="kpag_1" />);
    fireEvent.change(titleField(), { target: { value: '   ' } });
    fireEvent.blur(titleField());

    expect(updateMetaMutate).toHaveBeenCalledWith(
      { id: 'kpag_1', data: { title: 'Untitled' } },
      expect.anything(),
    );
  });

  it('saves nothing when the title is left unchanged', () => {
    render(<PageView pageId="kpag_1" />);
    fireEvent.blur(titleField());

    expect(updateMetaMutate).not.toHaveBeenCalled();
  });

  it('turns a pasted line break into a space', () => {
    render(<PageView pageId="kpag_1" />);
    fireEvent.change(titleField(), { target: { value: 'Line one\nline two' } });

    expect(titleField().value).toBe('Line one line two');
  });

  it('Enter saves the title and moves the caret into an empty first block', () => {
    render(<PageView pageId="kpag_1" />);
    fireEvent.change(titleField(), { target: { value: 'Onboarding Guide' } });
    fireEvent.keyDown(titleField(), { key: 'Enter' });

    expect(updateMetaMutate).toHaveBeenCalledWith(
      { id: 'kpag_1', data: { title: 'Onboarding Guide' } },
      expect.anything(),
    );
    expect(fakeEditor.setTextCursorPosition).toHaveBeenCalledWith(fakeEditor.document[0], 'start');
    expect(fakeEditor.insertBlocks).not.toHaveBeenCalled();
    expect(fakeEditor.focus).toHaveBeenCalled();
    expect(titleField().value).toBe('Onboarding Guide');
  });

  it('Enter opens a new paragraph above existing body content', () => {
    fakeEditor.document = [{ id: 'blk_1', type: 'paragraph', content: [{ type: 'text', text: 'Hi' }] }];
    page.title = 'Onboarding Guide';
    render(<PageView pageId="kpag_1" />);
    fireEvent.keyDown(titleField(), { key: 'Enter' });

    expect(fakeEditor.insertBlocks).toHaveBeenCalledWith([{ type: 'paragraph' }], fakeEditor.document[0], 'before');
    expect(fakeEditor.setTextCursorPosition).toHaveBeenCalledWith({ id: 'blk_new', type: 'paragraph', content: [] }, 'start');
    expect(fakeEditor.focus).toHaveBeenCalled();
  });

  it('shows a rename made from the sidebar without a reload', () => {
    page.title = 'Onboarding Guide';
    const { rerender } = render(<PageView pageId="kpag_1" />);
    page = { ...page, title: 'Day One' };
    rerender(<PageView pageId="kpag_1" />);

    expect(titleField().value).toBe('Day One');
    // The rename is now the saved title: leaving the field saves nothing over it.
    fireEvent.blur(titleField());
    expect(updateMetaMutate).not.toHaveBeenCalled();
  });

  it('shows a teammate naming a new page while its empty title has the caret', () => {
    const { rerender } = render(<PageView pageId="kpag_1" />);
    expect(document.activeElement).toBe(titleField());
    page = { ...page, title: 'Day One' };
    rerender(<PageView pageId="kpag_1" />);

    expect(titleField().value).toBe('Day One');
    fireEvent.blur(titleField());
    expect(updateMetaMutate).not.toHaveBeenCalled();
  });

  it('keeps a title being typed when the stored title changes underneath it', () => {
    page.title = 'Onboarding Guide';
    const { rerender } = render(<PageView pageId="kpag_1" />);
    titleField().focus();
    fireEvent.change(titleField(), { target: { value: 'Onboarding Guide v2' } });
    page = { ...page, title: 'Day One' };
    rerender(<PageView pageId="kpag_1" />);

    expect(titleField().value).toBe('Onboarding Guide v2');
  });

  it('a locked page neither focuses nor edits the title', () => {
    page.isLocked = true;
    render(<PageView pageId="kpag_1" />);

    // Read-only rather than disabled: no "not allowed" cursor over a title you can read.
    expect(titleField().readOnly).toBe(true);
    expect(titleField().disabled).toBe(false);
    expect(document.activeElement).not.toBe(titleField());
  });
});

describe('WeldKnow page that does not open', () => {
  afterEach(() => {
    pageError = null;
  });

  it('offers to try again when it could not be loaded', () => {
    pageError = new ApiError('Service unavailable', 503);
    render(<PageView pageId="kpag_1" />);

    expect(screen.queryByText(en.weldknow.page.notFound)).toBeNull();
    fireEvent.click(screen.getByRole('button'));
    expect(refetchPage).toHaveBeenCalledOnce();
  });

  it('says a page that is gone is not there', () => {
    pageError = new ApiError('Not found', 404);
    render(<PageView pageId="kpag_1" />);

    expect(screen.getByText(en.weldknow.page.notFound)).toBeTruthy();
  });
});

describe('WeldKnow page body sync', () => {
  const body = (text: string) => [{ id: 'blk_1', type: 'paragraph', content: [{ type: 'text', text }] }];

  /** A local edit, saved once the autosave delay has passed. */
  function editAndSave(text: string) {
    act(() => {
      editBody?.(body(text));
      vi.advanceTimersByTime(1500);
    });
  }

  /** The page as the server now has it, as a realtime refetch delivers it. */
  function serverHas(text: string, rerender: (ui: ReactElement) => void) {
    page = { ...page, contentJson: body(text) };
    rerender(<PageView pageId="kpag_1" />);
  }

  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    page = {
      id: 'kpag_1',
      spaceId: 'ks_1',
      parentId: null,
      title: 'Onboarding Guide',
      icon: null,
      coverImage: null,
      isLocked: false,
      contentJson: body('Hello'),
    };
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('does not reload its own save when it echoes back', () => {
    const { rerender } = render(<PageView pageId="kpag_1" />);
    editAndSave('Hello mine');
    serverHas('Hello mine', rerender);

    expect(replaceContent).not.toHaveBeenCalled();
  });

  it('loads an edit made elsewhere', () => {
    const { rerender } = render(<PageView pageId="kpag_1" />);
    serverHas('Hello theirs', rerender);

    expect(replaceContent).toHaveBeenCalledWith(body('Hello theirs'));
  });

  it('loads its own earlier save when that reaches the server after an edit made elsewhere', () => {
    const { rerender } = render(<PageView pageId="kpag_1" />);
    editAndSave('Mine');
    serverHas('Theirs', rerender);
    expect(replaceContent).toHaveBeenLastCalledWith(body('Theirs'));

    // Our save landed last, so the server holds it: the editor must show it, not stay on theirs.
    serverHas('Mine', rerender);
    expect(replaceContent).toHaveBeenLastCalledWith(body('Mine'));
    expect(replaceContent).toHaveBeenCalledTimes(2);
  });
});

describe('WeldKnow page, edited live', () => {
  const body = (text: string) => [{ id: 'blk_1', type: 'paragraph', content: [{ type: 'text', text }] }];
  const connection = { doc: { guid: 'doc_1' }, awareness: { states: 'awareness' }, fragment: { name: 'document-store' } };
  const peer = (fields: Partial<KnowPeer>): KnowPeer => ({
    clientId: 'client_1',
    userId: 'user_ada',
    name: 'Ada',
    picture: null,
    color: '#2563eb',
    canEdit: true,
    ...fields,
  });
  const liveState = (fields: Partial<LivePageState> = {}): LivePageState => ({
    connection: connection as unknown as LivePageState['connection'],
    status: 'live',
    synced: true,
    canEdit: true,
    color: '#dc2626',
    peers: [],
    failed: false,
    ...fields,
  });
  const notice = () => screen.getByRole('status').textContent;

  beforeEach(() => {
    vi.clearAllMocks();
    page = {
      id: 'kpag_1',
      spaceId: 'ks_1',
      parentId: null,
      title: 'Onboarding Guide',
      icon: null,
      coverImage: null,
      isLocked: false,
      contentJson: body('Hello'),
    };
    fakeEditor.document = body('Hello') as typeof fakeEditor.document;
    live = liveState();
  });

  afterEach(() => {
    live = null;
    vi.useRealTimers();
  });

  it("edits the room's document once it is in sync, under this person's name and colour", () => {
    render(<PageView pageId="kpag_1" />);

    expect(editorProps.editable).toBe(true);
    expect(editorProps.collaboration).toMatchObject({
      fragment: connection.fragment,
      user: { name: 'Me Myself', color: '#dc2626' },
    });
  });

  it('shows the stored page read-only until the room is in sync', () => {
    live = liveState({ status: 'syncing', synced: false });
    render(<PageView pageId="kpag_1" />);

    expect(editorProps.editable).toBe(false);
    expect(editorProps.collaboration).toBeUndefined();
  });

  it('is read-only when the room lets this person only watch', () => {
    live = liveState({ canEdit: false });
    render(<PageView pageId="kpag_1" />);

    expect(editorProps.editable).toBe(false);
    expect(editorProps.collaboration).toBeDefined();
  });

  it("shows who else is on the page, without this person's own other tabs", () => {
    live = liveState({
      peers: [
        peer({}),
        peer({ clientId: 'client_2', userId: 'user_grace', name: 'Grace', canEdit: false }),
        peer({ clientId: 'client_3', userId: 'user_me', name: 'Me Myself' }),
      ],
    });
    render(<PageView pageId="kpag_1" />);

    const people = screen.getByRole('list', { name: en.weldknow.page.peopleHere });
    expect([...people.querySelectorAll('li')].map((li) => li.textContent)).toEqual(['Ada', 'Grace (viewing)']);
  });

  it('shows no one when nobody else is here', () => {
    render(<PageView pageId="kpag_1" />);

    expect(screen.queryByRole('list', { name: en.weldknow.page.peopleHere })).toBeNull();
  });

  it('saves the stored page from the editor once typing pauses, and never reloads it into the editor', () => {
    vi.useFakeTimers();
    const { rerender } = render(<PageView pageId="kpag_1" />);
    act(() => {
      liveEvents?.onChange();
      vi.advanceTimersByTime(1500);
    });

    expect(saveContentMutate).toHaveBeenCalledWith(
      { id: 'kpag_1', data: { contentJson: body('Hello'), contentText: 'Hello' } },
      expect.anything(),
    );
    // A save (anyone's) echoes back through the realtime refetch: the room already has it.
    page = { ...page, contentJson: body('Older') };
    rerender(<PageView pageId="kpag_1" />);
    expect(replaceContent).not.toHaveBeenCalled();
  });

  it('saves at least every ten seconds while typing goes on', () => {
    vi.useFakeTimers();
    render(<PageView pageId="kpag_1" />);
    act(() => {
      for (let second = 0; second < 12; second++) {
        liveEvents?.onChange();
        vi.advanceTimersByTime(1000);
      }
    });

    expect(saveContentMutate).toHaveBeenCalledTimes(1);
  });

  it('drops an unsaved change when the page is replaced, instead of saving it over the restore', () => {
    vi.useFakeTimers();
    render(<PageView pageId="kpag_1" />);
    act(() => {
      liveEvents?.onChange();
      liveEvents?.onReset();
      vi.advanceTimersByTime(5000);
    });

    expect(saveContentMutate).not.toHaveBeenCalled();
  });

  it('saves a change still waiting when the page is closed', () => {
    vi.useFakeTimers();
    const { unmount } = render(<PageView pageId="kpag_1" />);
    act(() => liveEvents?.onChange());
    unmount();

    expect(saveContentMutate).toHaveBeenCalledTimes(1);
  });

  it('says when it is reconnecting, and when live editing is unavailable', () => {
    live = liveState({ status: 'reconnecting' });
    const { rerender } = render(<PageView pageId="kpag_1" />);
    expect(notice()).toBe(en.weldknow.page.liveReconnecting);
    // Edits made meanwhile stay in the document and go out once it is back.
    expect(editorProps.editable).toBe(true);

    live = liveState({ status: 'closed', synced: false, failed: true });
    rerender(<PageView pageId="kpag_1" />);
    expect(notice()).toBe(en.weldknow.page.liveUnavailable);
    expect(editorProps.editable).toBe(false);
  });

  it('says it is connecting only when opening takes long', () => {
    vi.useFakeTimers();
    live = liveState({ status: 'connecting', synced: false });
    render(<PageView pageId="kpag_1" />);
    expect(notice()).toBe('');

    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(notice()).toBe(en.weldknow.page.liveConnecting);
  });

  it('says nothing to a reader waiting for an editor to open the page, which shows as stored', () => {
    // Only an editor can turn the stored page into the room's document; on a
    // locked page nobody can, so this lasts as long as the page is open.
    vi.useFakeTimers();
    live = liveState({ status: 'waiting', synced: false, canEdit: false });
    render(<PageView pageId="kpag_1" />);
    act(() => {
      vi.advanceTimersByTime(10_000);
    });

    expect(notice()).toBe('');
    expect(editorProps.editable).toBe(false);
  });
});

describe('PageView version history', () => {
  beforeEach(() => {
    live = null;
    page = {
      id: 'kpag_1',
      spaceId: 'kspc_1',
      parentId: null,
      title: 'Handbook',
      icon: null,
      coverImage: null,
      isLocked: false,
      contentJson: [],
    };
    replaceContent.mockClear();
    exportAsMarkdown.mockClear();
    exportAsPdf.mockClear();
  });

  function openHistory() {
    fireEvent.keyDown(screen.getByRole('button', { name: en.weldknow.sidebar.pageActions }), { key: 'Enter' });
    fireEvent.click(screen.getByRole('menuitem', { name: en.weldknow.page.versionHistory }));
  }

  it('opens the version history from the page menu', () => {
    render(<PageView pageId="kpag_1" />);
    expect(screen.queryByTestId('version-history')).toBeNull();

    openHistory();

    expect(screen.getByTestId('version-history')).toBeTruthy();
  });

  it.each([
    [en.weldknow.page.exportMarkdown, exportAsMarkdown],
    [en.weldknow.page.exportPdf, exportAsPdf],
  ])('"%s" exports the blocks on screen under the page title', async (label, exported) => {
    render(<PageView pageId="kpag_1" />);
    fireEvent.keyDown(screen.getByRole('button', { name: en.weldknow.sidebar.pageActions }), { key: 'Enter' });
    fireEvent.click(screen.getByRole('menuitem', { name: label }));

    await waitFor(() => expect(exported).toHaveBeenCalledTimes(1));
    expect(exported).toHaveBeenCalledWith(page.title, fakeEditor.document, expect.objectContaining({ language: 'en' }));
  });

  it('shows the restored content when the page is edited without live editing', () => {
    render(<PageView pageId="kpag_1" />);
    const restored = [{ id: 'b1', type: 'paragraph', content: [] }];

    act(() => restoreVersion?.({ contentJson: restored }));

    expect(replaceContent).toHaveBeenCalledWith(restored);
  });

  it('leaves a live page to its room, which reloads it after a restore', () => {
    live = { synced: false, failed: false, peers: [], status: 'connecting', canEdit: false } as unknown as LivePageState;
    render(<PageView pageId="kpag_1" />);

    act(() => restoreVersion?.({ contentJson: [] }));

    expect(replaceContent).not.toHaveBeenCalled();
  });
});
