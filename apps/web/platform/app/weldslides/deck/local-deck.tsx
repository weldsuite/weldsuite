import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { useCan } from '@weldsuite/permissions/react';
import { newPresentation } from '@weldsuite/slides-engine';
import { useBreadcrumbs } from '@/contexts/breadcrumb-context';
import { useAuth } from '@/lib/auth';
import { useI18n } from '@/lib/i18n/provider';
import type { EditorEnv } from '../editor/editor-env';
import { SlidesController } from '../editor/model/slides-controller';
import { SlidesEditor } from '../editor/slides-editor';
import { SourceResolver } from '../files';
import { useDeckMutations, useLocalSlideStore } from '../store/use-slide-store';
import { useDeckDownload } from '../use-slide-files';
import { MissingDeck, type DeckStatus } from './deck-chrome';
import { DeckSkeleton } from './deck-skeleton';

const SAVE_DELAY_MS = 800;

/** A deck kept in the browser (the signed-out preview): loaded from IndexedDB, autosaved after every change. */
export function LocalDeck({ deckId }: { deckId: string }) {
  const store = useLocalSlideStore();
  const canUpdate = useCan('presentations:update');
  const { t } = useI18n();
  const tw = t.weldslides;
  const { getToken } = useAuth();
  const { rename } = useDeckMutations();
  const download = useDeckDownload();
  const [controller, setController] = useState<SlidesController | 'missing' | null>(null);
  const [saving, setSaving] = useState<'idle' | 'pending' | 'saving' | 'failed'>('idle');
  const [name, setName] = useState('');
  const saveTimer = useRef<number | null>(null);
  /** Changes made since the last successful save. */
  const dirty = useRef(false);
  const scheduleRef = useRef(() => {});

  const [resolver] = useState(() => new SourceResolver(() => getToken()));
  useEffect(() => () => resolver.dispose(), [resolver]);
  // The preview has no WeldDrive: pictures cannot be uploaded.
  const env = useMemo<EditorEnv>(() => ({ resolver, uploadMedia: null, deckId: null, preview: true }), [resolver]);

  useEffect(() => {
    if (!store) return;
    let cancelled = false;
    void store.load(deckId).then((result) => {
      if (cancelled) return;
      if (!result) {
        setController('missing');
        return;
      }
      const ctl = new SlidesController(result.snapshot ?? newPresentation().toSnapshot(), { onOp: () => scheduleRef.current() });
      setName(result.meta.name);
      setController(ctl);
    });
    return () => {
      cancelled = true;
    };
  }, [store, deckId]);

  const loaded = controller && controller !== 'missing' ? controller : null;

  useEffect(() => {
    loaded?.setReadOnly(!canUpdate);
  }, [loaded, canUpdate]);

  /** Writes the deck if it changed since the last save; a failure keeps it dirty and says so. */
  const flush = async () => {
    if (saveTimer.current !== null) window.clearTimeout(saveTimer.current);
    saveTimer.current = null;
    if (!store || !loaded || !dirty.current) return;
    dirty.current = false;
    setSaving('saving');
    try {
      await store.save(deckId, loaded.snapshot());
      setSaving(dirty.current ? 'pending' : 'idle');
    } catch {
      dirty.current = true;
      setSaving('failed');
      toast.error(tw.editor.saveFailed);
    }
  };
  const flushRef = useRef(flush);
  flushRef.current = flush;

  scheduleRef.current = () => {
    dirty.current = true;
    setSaving('pending');
    if (saveTimer.current !== null) window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => void flushRef.current(), SAVE_DELAY_MS);
  };

  // Save unsaved changes on leaving the page, and when the tab is hidden or
  // closed (no unmount happens then); a deck only looked at is not written.
  useEffect(() => {
    const onHide = () => void flushRef.current();
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') onHide();
    };
    window.addEventListener('pagehide', onHide);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('pagehide', onHide);
      document.removeEventListener('visibilitychange', onVisibility);
      void flushRef.current();
    };
  }, []);

  useBreadcrumbs([{ label: tw.breadcrumb.home, href: '/preview/weldslides' }, { label: name || tw.home.untitled }], { enabled: !!loaded });

  const onRename = useCallback(
    (next: string) => {
      const previous = name;
      setName(next);
      rename.mutate(
        { id: deckId, name: next },
        {
          onError: () => {
            setName(previous);
            toast.error(tw.editor.renameFailed);
          },
        },
      );
    },
    [name, rename, deckId, tw.editor.renameFailed],
  );

  if (controller === 'missing') return <MissingDeck message={tw.home.notFound} />;
  if (!loaded) return <DeckSkeleton />;

  let status: DeckStatus = 'saved';
  if (!canUpdate) status = 'view-only';
  else if (saving === 'failed') status = 'failed';
  else if (saving !== 'idle') status = 'saving';

  const label = name || tw.home.untitled;
  return (
    <SlidesEditor
      controller={loaded}
      name={label}
      status={status}
      canRename={canUpdate}
      onRename={onRename}
      env={env}
      canEdit={canUpdate}
      onPresent={null}
      onDownload={() => void download(loaded.p, label)}
    />
  );
}
