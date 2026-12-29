import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { useCan } from '@weldsuite/permissions/react';
import { isApiError } from '@weldsuite/api-client';
import { PRESENTATION_CONNECT_PATH, type PresentationSessionMode } from '@weldsuite/app-api-client/schemas/presentations';
import type { SlidesPeer } from '@weldsuite/slides-engine';
import { Button } from '@weldsuite/ui/components/button';
import { CollabPresence } from '@/components/collab-peer-avatar';
import { ShareDialog, type DriveShareTarget } from '@/app/welddrive/components/share-dialog';
import { useWorkspaceMemberDirectory } from '@/hooks/queries/use-settings-queries';
import { slidesKeys, usePresentationRecord } from '@/hooks/queries/use-presentation-queries';
import { useFileUpload } from '@/hooks/use-file-upload';
import { useBreadcrumbs } from '@/contexts/breadcrumb-context';
import { getAppApiUrl } from '@/lib/api/public-env';
import { useAppApi } from '@/lib/api/use-app-api';
import { useAuth, useUser } from '@/lib/auth';
import { isFeatureAvailable } from '@/lib/edition';
import { useI18n } from '@/lib/i18n/provider';
import { PresentationConnection } from '../collab/presentation-connection';
import type { EditorEnv } from '../editor/editor-env';
import { SlidesController } from '../editor/model/slides-controller';
import type { EditorPanelChrome } from '@/components/weldagent/work/panel-chrome';
import { openDecks } from '../editor/open-decks';
import { SlidesEditor } from '../editor/slides-editor';
import { SourceResolver, driveSource } from '../files';
import { openDeckWindow, openSlideshow, presenterPath } from '../present/open-windows';
import { useDeckMutations } from '../store/use-slide-store';
import { useDeckDownload } from '../use-slide-files';
import { MissingDeck, type DeckStatus } from './deck-chrome';
import { DeckSkeleton } from './deck-skeleton';
import { publicLink } from '@/lib/workspace-url-rewrite';

/** How often, at most, this person's selection goes out to the others. */
const PRESENCE_MS = 120;
const MAX_MEDIA_BYTES = 100 * 1024 * 1024;

/** The room socket for a session ticket, on the API's host. */
function roomUrl(ticket: string): string {
  const origin = getAppApiUrl().replace(/^http/, 'ws');
  return `${origin}${PRESENTATION_CONNECT_PATH}?ticket=${encodeURIComponent(ticket)}`;
}

/**
 * A deck in a workspace, co-edited live: its content comes from and goes to
 * the deck's room over a socket (PresentationConnection); the name and the
 * other record fields come from the slides module.
 */
export function LiveDeck({ deckId, panel }: { deckId: string; /** Shown in a panel beside a chat. */ panel?: EditorPanelChrome }) {
  const appApi = useAppApi();
  const presentationsApi = useRef(appApi.presentations);
  presentationsApi.current = appApi.presentations;
  const canUpdate = useCan('presentations:update');
  const { t, format } = useI18n();
  const tw = t.weldslides;
  const queryClient = useQueryClient();
  const { getToken } = useAuth();
  const { user } = useUser();
  const { rename } = useDeckMutations();
  const download = useDeckDownload();
  const [controller, setController] = useState<SlidesController | null>(null);
  const [gone, setGone] = useState(false);
  const [roomCanEdit, setRoomCanEdit] = useState(false);
  const [mode, setMode] = useState<PresentationSessionMode>('view');
  const [peers, setPeers] = useState<SlidesPeer[]>([]);
  const [shareTarget, setShareTarget] = useState<DriveShareTarget | null>(null);
  const [, statusChanged] = useReducer((n: number) => n + 1, 0);
  const connection = useRef<PresentationConnection | null>(null);
  const strings = useRef(tw);
  strings.current = tw;
  const me = useRef({ id: '', name: '' });
  me.current = { id: user?.id ?? '', name: user?.fullName || user?.username || user?.primaryEmailAddress?.emailAddress || '' };
  const members = useWorkspaceMemberDirectory();
  const people = useMemo(() => (members.data?.data ?? []).map((m) => ({ id: m.userId, name: m.name || m.email || m.userId })), [members.data]);
  const aiAvailable = isFeatureAvailable('assistant-ai');

  const record = usePresentationRecord(deckId);
  const name = record.data?.name ?? '';

  // Pictures and clips come from WeldDrive with the member's token.
  const [resolver] = useState(() => new SourceResolver(() => getToken()));
  useEffect(() => () => resolver.dispose(), [resolver]);
  const { uploadFile } = useFileUpload({ folder: 'weldslides', maxFileSize: MAX_MEDIA_BYTES });
  const uploadMedia = useCallback(
    async (file: File) => {
      const uploaded = await uploadFile(file);
      if (!uploaded) return null;
      resolver.prime(uploaded.id, file);
      return driveSource(uploaded.id);
    },
    [uploadFile, resolver],
  );
  const env = useMemo<EditorEnv>(() => ({ resolver, uploadMedia, deckId, preview: false }), [resolver, uploadMedia, deckId]);

  useEffect(() => {
    let current: SlidesController | null = null;
    // The first peer list arrives just before the deck.
    let latestPeers: SlidesPeer[] = [];
    const conn = new PresentationConnection({
      openSession: async () => {
        const { data } = await presentationsApi.current.session(deckId);
        setMode(data.mode);
        return roomUrl(data.ticket);
      },
      events: {
        onReset: (p, { canEdit, lostEdits }) => {
          setRoomCanEdit(canEdit);
          if (current) {
            current.replacePresentation(p);
            if (lostEdits) toast.warning(strings.current.editor.resynced);
            return;
          }
          current = new SlidesController(p, { applyOp: (op) => conn.apply(op), userId: me.current.id, userName: me.current.name });
          current.setPeers(latestPeers);
          current.versionsAvailable = true;
          current.commentsAvailable = true;
          setController(current);
        },
        onRemoteOp: (op) => current?.remoteOp(op),
        onPeers: (next) => {
          latestPeers = next;
          setPeers(next);
          current?.setPeers(next);
        },
        onStatus: statusChanged,
        onGone: () => setGone(true),
        onRestored: () => {
          toast.info(strings.current.versions.restored);
          void queryClient.invalidateQueries({ queryKey: slidesKeys.versions(deckId) });
        },
      },
    });
    connection.current = conn;
    conn.start();
    return () => {
      conn.stop();
      connection.current = null;
    };
  }, [deckId, queryClient]);

  // Where this person is, for everyone else: sent when it changes, at most every PRESENCE_MS.
  useEffect(() => {
    if (!controller) return;
    let sent = '';
    let timer: number | null = null;
    const send = () => {
      timer = null;
      const presence = controller.presence();
      const key = JSON.stringify(presence);
      if (key === sent) return;
      sent = key;
      connection.current?.setPresence(presence);
    };
    const unsubscribe = controller.subscribe(() => {
      timer ??= window.setTimeout(send, PRESENCE_MS);
    });
    send();
    // The typing flag wears off without a change to trigger a send.
    const idle = window.setInterval(send, 2000);
    return () => {
      unsubscribe();
      window.clearInterval(idle);
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [controller]);

  const canEdit = canUpdate && roomCanEdit;
  useEffect(() => {
    if (!controller) return;
    controller.canComment = mode !== 'view';
    controller.aiAvailable = aiAvailable && canEdit;
    controller.setReadOnly(!canEdit);
  }, [controller, canEdit, mode, aiAvailable]);

  // Edits the room has not confirmed yet would be lost with the page.
  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (connection.current?.pending) event.preventDefault();
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, []);

  useBreadcrumbs([{ label: tw.breadcrumb.home, href: '/weldslides' }, { label: name || tw.home.untitled }], { enabled: !!controller && !panel });

  useEffect(() => (controller ? openDecks.add(deckId, controller) : undefined), [controller, deckId]);

  const present = useCallback(
    (fromStart: boolean) => {
      const slide = fromStart ? undefined : (controller?.slideId ?? undefined);
      void openSlideshow(deckId, slide ? { slide } : {}, false).then((result) => {
        if (!result.ok) toast.error(strings.current.editor.popupBlocked);
      });
    },
    [deckId, controller],
  );
  const presenter = useCallback(() => {
    const slide = controller?.slideId ?? undefined;
    const opened = openDeckWindow(presenterPath(deckId, slide ? { slide } : {}), `weldslides-presenter-${deckId}`);
    if (!opened.ok) toast.error(strings.current.editor.popupBlocked);
  }, [deckId, controller]);

  const missing = gone || (isApiError(record.error) && (record.error.status === 404 || record.error.status === 403));
  if (missing) return <MissingDeck message={controller ? tw.editor.removed : tw.home.notFound} />;
  if (!controller) return <DeckSkeleton />;

  const conn = connection.current;
  let status: DeckStatus = 'saved';
  if (!canEdit) status = 'view-only';
  else if (conn?.status === 'reconnecting') status = conn.pending ? 'offline-pending' : 'reconnecting';
  else if (conn?.pending) status = 'saving';

  const label = name || tw.home.untitled;
  const onRename = (next: string) => {
    queryClient.setQueryData(slidesKeys.deck(deckId), (old: typeof record.data) => (old ? { ...old, name: next } : old));
    rename.mutate(
      { id: deckId, name: next },
      {
        onError: () => {
          void queryClient.invalidateQueries({ queryKey: slidesKeys.deck(deckId) });
          toast.error(tw.editor.renameFailed);
        },
      },
    );
  };

  return (
    <SlidesEditor
      controller={controller}
      name={label}
      status={status}
      canRename={canEdit && !!record.data?.canEdit}
      onRename={onRename}
      env={env}
      people={people}
      canEdit={canEdit}
      onPresent={present}
      onPresenter={presenter}
      onDownload={() => void download(controller.p, label)}
      chrome={panel}
      headerExtra={
        <CollabPresence
          peers={peers}
          label={tw.editor.collaborators}
          viewingLabel={(peerName) => format(tw.editor.viewing, { name: peerName })}
          onSelect={(peer) => controller.goToPeer(peer)}
        />
      }
      share={
        <>
          {record.data && (
            <Button
              size="sm"
              className="h-8"
              onClick={() => setShareTarget({ kind: 'item', fileId: record.data.fileId, name: label, link: publicLink(`/weldslides/${encodeURIComponent(deckId)}`) })}
            >
              {tw.editor.share}
            </Button>
          )}
          <ShareDialog target={shareTarget} onOpenChange={(open) => !open && setShareTarget(null)} />
        </>
      }
    />
  );
}
