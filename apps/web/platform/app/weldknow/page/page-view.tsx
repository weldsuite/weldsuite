import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { toast } from 'sonner';
import { FileDown, FileText, FileX, History, Lock, MoreHorizontal } from 'lucide-react';
import { Button } from '@weldsuite/ui/components/button';
import { Badge } from '@weldsuite/ui/components/badge';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@weldsuite/ui/components/dropdown-menu';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { useCan } from '@weldsuite/permissions/react';
import { getLocale, getTranslations } from '@/lib/i18n';
import { interpolate } from '@/lib/i18n/provider';
import { Link } from '@/lib/router';
import { useUser } from '@/lib/auth';
import { CollabPresence } from '@/components/collab-peer-avatar';
import { useBreadcrumbs } from '@/contexts/breadcrumb-context';
import { useMobileNavActionsOptional } from '@/contexts/mobile-nav-context';
import {
  BlockEditor,
  type BlockEditorHandle,
  type BlockNoteEditorInstance,
} from '@/components/block-editor/block-editor';
import type { PageLinkSource } from '@/components/block-editor/slash-menu';
import { useLiveBlockTypes } from '@/components/live-blocks/use-live-block-types';
import { useLiveSourceApi } from '@/components/live-blocks/use-live-source';
import { HeadingOutline } from '@/components/block-editor/heading-outline';
import type { Block, PartialBlock } from '@blocknote/core';
import {
  useCreateKnowledgePage,
  useJoinKnowledgeSpace,
  useKnowledgePage,
  useKnowledgePageTree,
  useKnowledgeSpaces,
  useSaveKnowledgePageContent,
  useUpdateKnowledgePageMeta,
  type KnowledgePage,
} from '@/hooks/queries/use-knowledge-queries';
import { isGoneError } from '@/lib/api/is-gone-error';
import { DEFAULT_PAGE_TITLE } from './default-title';
import { useLivePage, type LivePageState } from './use-live-page';
import { PageByline, PageIcon, PageQuestion, PageStar, SubPages } from './page-extras';
import { VersionHistorySheet } from '../components/version-history-sheet';
import { WeldKnowPageSkeleton } from '../skeletons';

const AUTOSAVE_DELAY_MS = 1500;
/**
 * Live editing saves the stored page once typing pauses, and at the latest
 * this long after the first unsaved change: the others see each edit at once
 * anyway; this is for search, versions and the public API.
 */
const LIVE_SAVE_MAX_WAIT_MS = 10_000;
/** How long the live editor may take to open before the page says it is still connecting. */
const SLOW_CONNECT_MS = 2000;
/** How many of this editor's own saves to remember when recognising their echo. */
const SENT_CONTENT_HISTORY = 10;

/** Stringify with sorted object keys, so equal content matches whatever key order the server returns. */
function contentFingerprint(content: unknown): string {
  return JSON.stringify(content ?? [], (_key, value) =>
    value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)))
      : value,
  );
}

/** Recursively concatenate every `text`-ish string found in a BlockNote block tree. */
function extractText(blocks: unknown): string {
  const parts: string[] = [];
  const walk = (node: unknown) => {
    if (!node) return;
    if (Array.isArray(node)) {
      node.forEach(walk);
      return;
    }
    if (typeof node === 'object') {
      const obj = node as Record<string, unknown>;
      if (typeof obj.text === 'string') parts.push(obj.text);
      if (obj.content) walk(obj.content);
      // A table's text is in its rows, and theirs in their cells.
      if (obj.rows) walk(obj.rows);
      if (obj.cells) walk(obj.cells);
      if (obj.children) walk(obj.children);
    }
  };
  walk(blocks);
  return parts.join(' ').trim();
}

/**
 * What the page shows of live editing: the room's document to edit, whether
 * the body is read-only, and the status line.
 */
function useLiveView(live: LivePageState | null, readOnly: boolean) {
  const t = getTranslations('weldknow');
  // The body is edited in the room's document once it is in sync, and only
  // when the room agrees (its ticket says so). Until then, or when live
  // editing fails, the stored page shows read-only: editing it over REST
  // beside the others would overwrite what they type.
  const liveDoc = live?.synced && !live.failed ? live.connection : null;
  const bodyReadOnly = readOnly || (!!live && (!liveDoc || !live.canEdit));

  // "Connecting…" only when opening takes long; a quick open says nothing.
  // A reader in a room nobody has opened yet waits for an editor to (only an
  // editor can turn the stored page into the room's document), which on a
  // locked page lasts as long as it is open. Meanwhile the stored page they
  // see is the current one, so there is nothing to wait for on screen.
  const waitingForEditor = live?.status === 'waiting' && !live.canEdit;
  const connecting = !!live && !live.synced && !live.failed && !waitingForEditor;
  const [slowConnect, setSlowConnect] = useState(false);
  useEffect(() => {
    setSlowConnect(false);
    if (!connecting) return;
    const timer = setTimeout(() => setSlowConnect(true), SLOW_CONNECT_MS);
    return () => clearTimeout(timer);
  }, [connecting]);

  let liveNotice = '';
  if (live?.failed) liveNotice = t.page.liveUnavailable;
  else if (live?.status === 'reconnecting') liveNotice = t.page.liveReconnecting;
  else if (connecting && slowConnect) liveNotice = t.page.liveConnecting;

  return { liveDoc, bodyReadOnly, liveNotice };
}

interface PageViewProps {
  pageId: string;
}

export default function PageView({ pageId }: Readonly<PageViewProps>) {
  const t = getTranslations('weldknow');
  const tAssistant = getTranslations('weldknowAssistant');
  const canUpdate = useCan('knowledge:update');

  const { data: pageData, isLoading, error: pageError, refetch: refetchPage } = useKnowledgePage(pageId);
  const { data: treeData } = useKnowledgePageTree();
  const { data: spacesData } = useKnowledgeSpaces();

  const updateMeta = useUpdateKnowledgePageMeta();
  const joinSpace = useJoinKnowledgeSpace();
  const saveContent = useSaveKnowledgePageContent();
  const { mutateAsync: createPage } = useCreateKnowledgePage();

  const page = pageData?.data;
  const allNodes = useMemo(() => treeData?.data ?? [], [treeData]);

  const [title, setTitle] = useState('');
  const [icon, setIcon] = useState('');
  const [showVersions, setShowVersions] = useState(false);

  const titleSaveTimeout = useRef<ReturnType<typeof setTimeout> | null>(null);
  const contentSaveTimeout = useRef<ReturnType<typeof setTimeout> | null>(null);
  const currentBlocksRef = useRef<Block[] | null>(null);
  const editorRef = useRef<BlockNoteEditorInstance | null>(null);
  // The same editor as state, for the heading outline (which renders from it).
  const [editor, setEditor] = useState<BlockNoteEditorInstance | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const blockEditorRef = useRef<BlockEditorHandle>(null);
  // Fingerprints of the content this editor recently saved, and the server
  // content last compared against them — see the sync effect below.
  const sentContentRef = useRef<string[]>([]);
  const seenContentRef = useRef<{ pageId: string; contentJson: unknown } | null>(null);
  const titleRef = useRef<HTMLTextAreaElement>(null);
  // The title as last loaded or saved, so a blur without changes saves nothing.
  const savedTitleRef = useRef('');
  // The title as last typed, saved at once when the page is left before the autosave.
  const typedTitleRef = useRef('');
  const autoFocusedPageRef = useRef<string | null>(null);

  // The selection toolbar's "Ask Agent" opens the agent with the
  // selected text prefilled.
  const navActions = useMobileNavActionsOptional();
  const selectionToolbar = useMemo(
    () => ({
      onAskAgent: navActions
        ? (text: string) => {
            navActions.setWeldAgentPrefill(text);
            navActions.setShowWeldAgent(true);
          }
        : undefined,
    }),
    [navActions],
  );

  // A page created without a title is stored as "Untitled" (and older clients
  // saved the translated placeholder). Show that as an empty field with the
  // placeholder, so typing replaces it instead of landing inside the word.
  const editableTitle = useCallback(
    (stored: string | null | undefined) =>
      !stored || stored === DEFAULT_PAGE_TITLE || stored === t.page.untitled ? '' : stored,
    [t],
  );

  // Sync local title/icon state whenever a different page loads.
  useEffect(() => {
    if (page) {
      const loaded = editableTitle(page.title);
      savedTitleRef.current = loaded;
      setTitle(loaded);
      setIcon(page.icon || '');
    }
  }, [page?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // A rename made elsewhere (the sidebar's Rename, another tab or person)
  // changes the stored title: show it, unless this field holds an edit of its
  // own that is being typed or still saving. Our own saves echo back equal and
  // change nothing. Focus alone is not an edit: a new page opens with the caret
  // in its empty title, and a teammate naming it meanwhile must still show.
  const storedTitle = page?.title;
  useEffect(() => {
    if (storedTitle === undefined) return;
    const loaded = editableTitle(storedTitle);
    if (loaded.trim() === savedTitleRef.current.trim()) return;
    if (titleSaveTimeout.current || updateMeta.isPending) return;
    if (document.activeElement === titleRef.current && title.trim() !== savedTitleRef.current.trim()) return;
    savedTitleRef.current = loaded;
    setTitle(loaded);
  }, [storedTitle]); // eslint-disable-line react-hooks/exhaustive-deps

  // The title wraps instead of scrolling sideways: grow the textarea with its text.
  const fitTitleHeight = useCallback(() => {
    const el = titleRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  }, []);
  useLayoutEffect(fitTitleHeight, [fitTitleHeight, title, page?.id]);
  useEffect(() => {
    window.addEventListener('resize', fitTitleHeight);
    return () => window.removeEventListener('resize', fitTitleHeight);
  }, [fitTitleHeight]);

  const breadcrumbAncestors = useMemo(() => {
    if (!page) return [];
    const byId = new Map(allNodes.map((n) => [n.id, n]));
    const chain: { id: string; title: string }[] = [];
    let current = byId.get(page.parentId ?? '');
    while (current) {
      chain.unshift({ id: current.id, title: current.title || t.sidebar.untitled });
      current = current.parentId ? byId.get(current.parentId) : undefined;
    }
    return chain;
  }, [page, allNodes, t]);

  // The editor's "Page" and "Link to page" commands: a new page becomes a
  // child of this one, and links can point at any page in the sidebar tree.
  const pageSpaceId = page?.spaceId;
  const pageLinks = useMemo<PageLinkSource>(
    () => ({
      create: async () => {
        if (!pageSpaceId) return null;
        try {
          const result = await createPage({ spaceId: pageSpaceId, parentId: pageId });
          return { id: result.data.id, title: t.sidebar.untitled, href: `/weldknow/page/${result.data.id}` };
        } catch {
          toast.error(t.page.createError);
          return null;
        }
      },
      search: (query) => {
        const needle = query.trim().toLowerCase();
        return allNodes
          .filter((node) => node.id !== pageId && (node.title || '').toLowerCase().includes(needle))
          .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime())
          .slice(0, 10)
          .map((node) => ({
            id: node.id,
            title: node.title || t.sidebar.untitled,
            icon: node.icon,
            href: `/weldknow/page/${node.id}`,
          }));
      },
    }),
    [allNodes, createPage, pageId, pageSpaceId, t],
  );

  // Exports what is on screen, live blocks as a snapshot of what this person sees now.
  const liveSourceApi = useLiveSourceApi();
  const exportPage = async (format: 'markdown' | 'pdf') => {
    const blocks = editorRef.current?.document;
    if (!blocks) return;
    try {
      const { exportPageAsMarkdown, exportPageAsPdf } = await import('./export-page');
      const run = format === 'pdf' ? exportPageAsPdf : exportPageAsMarkdown;
      await run(title.trim() || t.page.untitled, blocks, { api: liveSourceApi, language: getLocale() });
    } catch {
      toast.error(t.page.exportError);
    }
  };

  useBreadcrumbs(
    [
      { label: t.breadcrumb.home, href: '/weldknow' },
      ...breadcrumbAncestors.map((a) => ({ label: a.title, href: `/weldknow/page/${a.id}` })),
      { label: title || t.page.untitled },
    ],
    { enabled: !!page },
  );

  const flushTitleSave = useCallback(
    (nextTitle: string) => {
      if (titleSaveTimeout.current) clearTimeout(titleSaveTimeout.current);
      titleSaveTimeout.current = null;
      if (nextTitle.trim() === savedTitleRef.current.trim()) return;
      savedTitleRef.current = nextTitle;
      updateMeta.mutate(
        { id: pageId, data: { title: nextTitle.trim() || DEFAULT_PAGE_TITLE } },
        { onError: () => toast.error(t.page.updateError) },
      );
    },
    [pageId, updateMeta, t],
  );

  const handleTitleChange = useCallback(
    (raw: string) => {
      // One-line title: a pasted line break becomes a space.
      const value = raw.replaceAll(/\r?\n/g, ' ');
      setTitle(value);
      typedTitleRef.current = value;
      if (titleSaveTimeout.current) clearTimeout(titleSaveTimeout.current);
      titleSaveTimeout.current = setTimeout(() => flushTitleSave(value), AUTOSAVE_DELAY_MS);
    },
    [flushTitleSave],
  );

  const handleIconChange = (next: string | null) => {
    const before = icon;
    setIcon(next ?? '');
    updateMeta.mutate(
      { id: pageId, data: { icon: next } },
      {
        onError: () => {
          setIcon(before);
          toast.error(t.page.updateError);
        },
      },
    );
  };

  // Enter leaves the title for the body, like Notion: the caret lands in the
  // first block when it is an empty paragraph, else in a new one above it.
  const handleTitleKeyDown = useCallback(
    (e: KeyboardEvent<HTMLTextAreaElement>) => {
      if (e.currentTarget.readOnly) return;
      if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return;
      e.preventDefault();
      flushTitleSave(title);
      const editor = editorRef.current;
      if (!editor) return;
      const [first] = editor.document;
      const firstIsEmpty =
        first?.type === 'paragraph' && Array.isArray(first.content) && first.content.length === 0;
      if (first && firstIsEmpty) {
        editor.setTextCursorPosition(first, 'start');
      } else if (first) {
        const [inserted] = editor.insertBlocks([{ type: 'paragraph' }], first, 'before');
        if (inserted) editor.setTextCursorPosition(inserted, 'start');
      }
      editor.focus();
    },
    [flushTitleSave, title],
  );

  // Live editing (ADR KNOW-005): the page's room relays every edit as it is
  // made, and whoever made a change saves the stored page from the editor.
  const liveSaveTimeout = useRef<ReturnType<typeof setTimeout> | null>(null);
  const liveDirtySince = useRef<number | null>(null);

  const cancelLiveSave = useCallback(() => {
    if (liveSaveTimeout.current) clearTimeout(liveSaveTimeout.current);
    liveSaveTimeout.current = null;
    liveDirtySince.current = null;
  }, []);

  const saveLivePage = useCallback(
    (id: string) => {
      cancelLiveSave();
      const blocks = editorRef.current?.document;
      if (!blocks) return;
      const contentJson = blocks as unknown as Record<string, unknown>[];
      saveContent.mutate(
        { id, data: { contentJson, contentText: extractText(contentJson) } },
        { onError: () => toast.error(t.page.saveContentError) },
      );
    },
    [cancelLiveSave, saveContent, t],
  );
  const saveLivePageRef = useRef(saveLivePage);
  saveLivePageRef.current = saveLivePage;

  const scheduleLiveSave = useCallback(() => {
    const now = Date.now();
    liveDirtySince.current ??= now;
    if (liveSaveTimeout.current) clearTimeout(liveSaveTimeout.current);
    const latest = liveDirtySince.current + LIVE_SAVE_MAX_WAIT_MS - now;
    liveSaveTimeout.current = setTimeout(() => saveLivePageRef.current(pageId), Math.max(0, Math.min(AUTOSAVE_DELAY_MS, latest)));
  }, [pageId]);

  const live = useLivePage(pageId, !!page, {
    onChange: scheduleLiveSave,
    onReset: () => {
      // The page was replaced (a version restore): saving this tab's copy would undo that.
      cancelLiveSave();
      toast.info(t.page.liveReloaded);
    },
  });

  const handleContentChange = useCallback(
    (blocks: Block[]) => {
      currentBlocksRef.current = blocks;
      if (contentSaveTimeout.current) clearTimeout(contentSaveTimeout.current);
      contentSaveTimeout.current = setTimeout(() => {
        contentSaveTimeout.current = null;
        const contentJson = currentBlocksRef.current as unknown as Record<string, unknown>[];
        sentContentRef.current = [
          ...sentContentRef.current.slice(1 - SENT_CONTENT_HISTORY),
          contentFingerprint(contentJson),
        ];
        saveContent.mutate(
          { id: pageId, data: { contentJson, contentText: extractText(contentJson) } },
          // Saving is silent; only a failure says something.
          { onError: () => toast.error(t.page.saveContentError) },
        );
      }, AUTOSAVE_DELAY_MS);
    },
    [pageId, saveContent, t],
  );

  // A restored version must win over anything this editor still holds or
  // sent. With live editing the room resets and reloads the page by itself.
  const handleVersionRestored = useCallback(
    (restored: KnowledgePage) => {
      cancelLiveSave();
      if (contentSaveTimeout.current) clearTimeout(contentSaveTimeout.current);
      contentSaveTimeout.current = null;
      sentContentRef.current = [];
      if (live && !live.failed) return;
      blockEditorRef.current?.replaceContent(
        (restored.contentJson ?? []) as unknown as Parameters<BlockEditorHandle['replaceContent']>[0],
      );
    },
    [cancelLiveSave, live],
  );

  // The editor owns the content once it is mounted, so snapshot it per page.
  // Passing page.contentJson straight through would hand BlockEditor a new
  // array after every refetch and make it rebuild the whole editor — closing
  // the slash menu and dropping the caret and undo history mid-edit.
  const initialContent = useMemo(
    () => (page?.contentJson ?? []) as unknown as PartialBlock[],
    [page?.id], // eslint-disable-line react-hooks/exhaustive-deps
  );

  // Every autosave comes back as a realtime-triggered refetch. Only load server
  // content into the open editor when it is not our own save echoing back
  // (an edit made elsewhere), and never over unsaved edits.
  // Live, the room keeps the editor in sync; reloading the stored page into
  // it would undo what the others typed since it was saved.
  useEffect(() => {
    if (!page || live) return;
    const seen = seenContentRef.current;
    seenContentRef.current = { pageId: page.id, contentJson: page.contentJson };
    if (seen?.pageId !== page.id) {
      sentContentRef.current = [];
      return;
    }
    if (seen.contentJson === page.contentJson) return;
    if (contentSaveTimeout.current) return;
    if (sentContentRef.current.includes(contentFingerprint(page.contentJson))) return;
    blockEditorRef.current?.replaceContent(
      (page.contentJson ?? []) as unknown as Parameters<BlockEditorHandle['replaceContent']>[0],
    );
    // The editor now shows someone else's content, so what this editor saved
    // before is no longer on screen. If one of those saves lands on the server
    // after theirs, its echo is the page's real state and has to load too;
    // remembering it as "ours" would leave this editor showing a version the
    // server no longer has, and its next save would overwrite the page with it.
    sentContentRef.current = [];
  }, [page?.id, page?.contentJson]); // eslint-disable-line react-hooks/exhaustive-deps

  // Flush any pending saves when navigating away from this page.
  useEffect(() => {
    return () => {
      if (titleSaveTimeout.current) flushTitleSave(typedTitleRef.current);
      if (liveSaveTimeout.current) saveLivePageRef.current(pageId);
      if (contentSaveTimeout.current) {
        clearTimeout(contentSaveTimeout.current);
        if (currentBlocksRef.current) {
          const contentJson = currentBlocksRef.current as unknown as Record<string, unknown>[];
          saveContent.mutate({ id: pageId, data: { contentJson, contentText: extractText(contentJson) } });
        }
      }
    };
  }, [pageId]); // eslint-disable-line react-hooks/exhaustive-deps

  // The workspace permission and the teamspace role must both allow writing.
  const space = spacesData?.data.find((s) => s.id === page?.spaceId);
  const canWrite = canUpdate && (space?.canWrite ?? false);
  const readOnly = !canWrite || !!page?.isLocked;
  const { liveDoc, bodyReadOnly, liveNotice } = useLiveView(live, readOnly);
  const liveBlocks = useLiveBlockTypes(!readOnly);

  // A page without a title (a new one) opens with the caret in the title, once
  // per page — and only once the teamspace says it is writable.
  useEffect(() => {
    if (!page || readOnly || autoFocusedPageRef.current === page.id) return;
    autoFocusedPageRef.current = page.id;
    if (editableTitle(page.title) === '') titleRef.current?.focus();
  }, [page?.id, readOnly]); // eslint-disable-line react-hooks/exhaustive-deps

  // Everyone else on the page, once per person (this person's other tabs left out).
  const { user } = useUser();
  const userId = user?.id;
  const livePeers = live?.peers;
  const others = useMemo(() => (livePeers ?? []).filter((peer) => peer.userId !== userId), [livePeers, userId]);
  const userName = user?.fullName || user?.username || user?.primaryEmailAddress?.emailAddress || '';

  if (isLoading) return <WeldKnowPageSkeleton />;

  // A failed load says nothing about the page; a failed refetch leaves the open one alone.
  if (!page && !isGoneError(pageError)) {
    return (
      <div className="flex h-full items-center justify-center p-6">
        <ErrorState onRetry={() => void refetchPage()} />
      </div>
    );
  }

  if (!page || isGoneError(pageError)) {
    // Same layout as WeldKnow's other empty screens: icon, title, description.
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 text-center px-6">
        <FileX className="h-10 w-10 text-muted-foreground/40" />
        <div>
          <p className="text-sm font-medium">{t.page.notFound}</p>
          <p className="text-sm text-muted-foreground">{t.page.notFoundDescription}</p>
        </div>
        <Button asChild variant="outline" size="sm">
          <Link href="/weldknow">{tAssistant.common.back}</Link>
        </Button>
      </div>
    );
  }

  const canJoinToEdit = !!space && !space.isMember && space.kind === 'team' && space.visibility === 'open';

  const handleJoin = async () => {
    if (!space) return;
    try {
      await joinSpace.mutateAsync(space.id);
      toast.success(t.teamspaces.joinSuccess);
    } catch {
      toast.error(t.teamspaces.joinError);
    }
  };

  return (
    <div className="flex h-full flex-col">
      {/* Page status (the live connection, who else is here, the Locked
          badge) — breadcrumbs live in the shared AppHeader. Autosave shows
          no "Saving…/Saved" text; a failed save still raises a toast. */}
      <div className="flex h-9 shrink-0 items-center justify-end gap-2 px-5 sm:px-6">
        {/* Always rendered, so screen readers announce a notice when it appears. */}
        <output className="mr-auto min-w-0 truncate text-xs text-muted-foreground">{liveNotice}</output>
        {others.length > 0 && (
          <CollabPresence
            peers={others}
            label={t.page.peopleHere}
            viewingLabel={(name) => interpolate(t.page.viewing, { name })}
          />
        )}
        {page.isLocked && (
          <Badge variant="secondary" className="gap-1">
            <Lock className="h-3 w-3" />
            {t.page.locked}
          </Badge>
        )}
        <PageStar pageId={page.id} />
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon" className="h-7 w-7" aria-label={t.sidebar.pageActions}>
              <MoreHorizontal className="h-4 w-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={() => setShowVersions(true)}>
              <History className="mr-2 h-4 w-4" />
              {t.page.versionHistory}
            </DropdownMenuItem>
            <DropdownMenuItem disabled={!editor} onSelect={() => void exportPage('markdown')}>
              <FileText className="mr-2 h-4 w-4" />
              {t.page.exportMarkdown}
            </DropdownMenuItem>
            <DropdownMenuItem disabled={!editor} onSelect={() => void exportPage('pdf')}>
              <FileDown className="mr-2 h-4 w-4" />
              {t.page.exportPdf}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      {/* Body — the heading outline stays put over the left edge (centred on the window) while the page scrolls */}
      <div className="relative flex-1 min-h-0">
        {editor ? (
          <HeadingOutline
            editor={editor}
            scrollRef={scrollRef}
            className="absolute left-5 z-20 hidden -translate-y-1/2 lg:flex"
          />
        ) : null}
      {/* No sideways scroll: a table's "add column" button hangs into the
          page margin, which is only 20px on phones. */}
      <div ref={scrollRef} className="h-full overflow-y-auto overflow-x-hidden">
        {page.coverImage && (
          <div className="h-40 w-full overflow-hidden">
            <img src={page.coverImage} alt="" className="h-full w-full object-cover" />
          </div>
        )}

        {/* Phones get a 20px gutter instead of 48px, and less room above the title. */}
        <div className="mx-auto max-w-[820px] px-5 pt-4 pb-24 sm:px-12 sm:pt-10">
          <div className="group/head mb-2">
            <PageIcon icon={icon} canEdit={!readOnly} onChange={handleIconChange} />
            {/* Read-only, not disabled: a page you can only read shows its
                title as text, without the "not allowed" cursor. */}
            <textarea
              ref={titleRef}
              rows={1}
              value={title}
              onChange={(e) => handleTitleChange(e.target.value)}
              onKeyDown={handleTitleKeyDown}
              onBlur={() => flushTitleSave(title)}
              placeholder={t.page.titlePlaceholder}
              readOnly={readOnly}
              className="block w-full resize-none overflow-hidden break-words bg-transparent text-3xl font-bold leading-tight outline-none placeholder:text-muted-foreground/50 sm:text-4xl"
            />
          </div>

          <PageByline page={page} space={space} />
          <PageQuestion pageId={page.id} />

          {page.isLocked && (
            <p className="mb-4 text-sm text-muted-foreground">{t.page.lockedBanner}</p>
          )}

          {canJoinToEdit ? (
            <div className="mb-4 flex items-center justify-between gap-3 rounded-md border bg-muted/40 px-3 py-2">
              <p className="text-sm text-muted-foreground">{t.page.joinBanner}</p>
              <Button size="sm" variant="outline" onClick={handleJoin} disabled={joinSpace.isPending}>
                {t.page.joinToEdit}
              </Button>
            </div>
          ) : (
            !canWrite &&
            space && <p className="mb-4 text-sm text-muted-foreground">{t.page.readOnlyBanner}</p>
          )}

          {/* Live, a new editor binds to the room's document once it is in
              sync (and again after a reset, on a new document). */}
          <BlockEditor
            ref={blockEditorRef}
            key={liveDoc ? `${page.id}:${liveDoc.doc.guid}` : page.id}
            className="weldknow-editor"
            initialContent={initialContent}
            collaboration={
              liveDoc && live
                ? {
                    provider: { awareness: liveDoc.awareness },
                    fragment: liveDoc.fragment,
                    user: { name: userName, color: live.color },
                  }
                : undefined
            }
            editable={!bodyReadOnly}
            entityId={page.id}
            onContentChange={live ? undefined : handleContentChange}
            pageLinks={bodyReadOnly ? undefined : pageLinks}
            liveBlocks={bodyReadOnly ? undefined : liveBlocks}
            selectionToolbar={selectionToolbar}
            onEditorReady={(ready) => {
              editorRef.current = ready;
              setEditor(ready);
            }}
          />
          <SubPages pageId={page.id} nodes={allNodes} />
        </div>
      </div>
      </div>

      <VersionHistorySheet
        pageId={pageId}
        open={showVersions}
        onOpenChange={setShowVersions}
        onRestored={handleVersionRestored}
        canEdit={!readOnly}
      />
    </div>
  );
}
