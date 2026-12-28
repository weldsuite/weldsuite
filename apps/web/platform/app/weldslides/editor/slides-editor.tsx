import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@weldsuite/ui/components/button';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@weldsuite/ui/components/sheet';
import { TooltipGroup } from '@weldsuite/ui/components/tooltip';
import { ReturnFocusContext } from '@/app/welddocs/editor/ui';
import { useI18n } from '@/lib/i18n/provider';
import { DeckHeader, type DeckStatus } from '../deck/deck-chrome';
import { PublishDialog } from '../deck/publish-dialog';
import { VersionsPanel } from '../deck/versions-panel';
import { CommentsPanel, type Person } from './comments-panel';
import { EditorDialogs } from './dialogs';
import { EditorEnvContext, type EditorEnv } from './editor-env';
import { FindBar } from './find-bar';
import { Filmstrip } from './filmstrip';
import { MenuBar } from './menubar';
import { newPicture } from './model/shapes';
import type { KeyHooks } from './model/keyboard';
import type { SlidesController } from './model/slides-controller';
import { NotesPane } from './notes-pane';
import { AiPanel } from './panels/ai-panel';
import { FormatPanel } from './panels/format-panel';
import { AnimationsPanel, TransitionsPanel } from './panels/motion-panels';
import { OutlinePanel } from './panels/outline-panel';
import { InSheetContext } from './panels/panel-ui';
import { ThemesPanel } from './panels/themes-panel';
import { layoutLabel } from './model/design';
import { SlideCanvas } from './slide-canvas';
import { Toolbar } from './toolbar';

// The export dialog is written with the file formats and loads when it is first opened.
const ExportDialog = lazy(() => import('../export/export-dialog').then((m) => ({ default: m.ExportDialog })));

const IMAGE_TYPES = /^image\/(png|jpe?g|gif|webp|avif)$/i;

/** Opens the browser's file picker and gives the chosen file (null when it is dismissed). */
function chooseFile(accept: string): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.addEventListener('change', () => resolve(input.files?.[0] ?? null), { once: true });
    input.addEventListener('cancel', () => resolve(null), { once: true });
    input.click();
  });
}

/** A picture's size in pixels, for placing it at its natural proportions. */
async function naturalSize(file: File): Promise<{ w: number; h: number }> {
  try {
    const bitmap = await createImageBitmap(file);
    const size = { w: bitmap.width, h: bitmap.height };
    bitmap.close();
    return size;
  } catch {
    return { w: 640, h: 360 };
  }
}

/** True while the media query matches (and follows it as the window changes). */
function useMediaQuery(query: string): boolean {
  const subscribe = useCallback(
    (notify: () => void) => {
      const list = window.matchMedia(query);
      list.addEventListener('change', notify);
      return () => list.removeEventListener('change', notify);
    },
    [query],
  );
  return useSyncExternalStore(
    subscribe,
    () => window.matchMedia(query).matches,
    () => false,
  );
}

export interface SlidesEditorProps {
  controller: SlidesController;
  name: string;
  status: DeckStatus;
  canRename: boolean;
  onRename: (name: string) => void;
  env: EditorEnv;
  /** Who the deck's comments can mention. */
  people?: Person[];
  /** The caller may change the deck (not read-only in the room). */
  canEdit: boolean;
  /** Presence avatars, left of the buttons. */
  headerExtra?: ReactNode;
  /** The Share button and its dialog. */
  share?: ReactNode;
  /** Goes to the slide show (null in the preview, which has none). */
  onPresent: ((fromStart: boolean) => void) | null;
  /** Opens the presenter view. */
  onPresenter?: () => void;
  /** Downloads the deck as .pptx. */
  onDownload: () => void;
}

/**
 * The deck editor: the header with the menus, the tools row (as in WeldDocs),
 * the filmstrip, the slide and its notes, and the panel on the right. It is driven entirely by the controller, so a deck from a room
 * and one kept in the browser look the same.
 */
export function SlidesEditor({ controller: ctl, name, status, canRename, onRename, env, people = [], canEdit, headerExtra, share, onPresent, onPresenter, onDownload }: SlidesEditorProps) {
  useSyncExternalStore(ctl.subscribe, ctl.getVersion);
  const { t, format } = useI18n();
  const tw = t.weldslides;
  const deckId = env.deckId;

  const present = useCallback(
    (fromStart: boolean) => {
      if (onPresent) onPresent(fromStart);
    },
    [onPresent],
  );
  const keyHooks = useMemo<KeyHooks>(() => ({ present }), [present]);

  const insertPictures = useCallback(
    async (files: File[]) => {
      const images = files.filter((f) => IMAGE_TYPES.test(f.type));
      if (images.length === 0) return;
      if (!env.uploadMedia) {
        toast.error(tw.editor.noUploads);
        return;
      }
      for (const file of images) {
        try {
          const [src, natural] = await Promise.all([env.uploadMedia(file), naturalSize(file)]);
          if (!src) throw new Error('No source');
          ctl.insert([newPicture(src, natural, { width: ctl.p.props.width, height: ctl.p.props.height }, file.name.replace(/\.[^.]+$/, ''))]);
        } catch {
          toast.error(tw.editor.uploadFailed);
        }
      }
    },
    [ctl, env, tw.editor.noUploads, tw.editor.uploadFailed],
  );

  const pickPicture = useCallback(() => {
    void chooseFile('image/png,image/jpeg,image/gif,image/webp,image/avif').then((file) => file && insertPictures([file]));
  }, [insertPictures]);

  const pickMedia = useCallback(
    async (accept: string) => {
      if (!env.uploadMedia) {
        toast.error(tw.editor.noUploads);
        return null;
      }
      const file = await chooseFile(accept);
      if (!file) return null;
      try {
        return await env.uploadMedia(file);
      } catch {
        toast.error(tw.editor.uploadFailed);
        return null;
      }
    },
    [env, tw.editor.noUploads, tw.editor.uploadFailed],
  );

  const replacePicture = useCallback(
    (id: string) => {
      void pickMedia('image/png,image/jpeg,image/gif,image/webp,image/avif').then((src) => src && ctl.replacePicture(id, src));
    },
    [ctl, pickMedia],
  );
  const menuActions = useMemo(() => ({ replacePicture }), [replacePicture]);

  // Narrow screens: the panel opens over the slide, the slide strip in a drawer, and a phone only views.
  const roomForPanel = useMediaQuery('(min-width: 1024px)');
  const roomForStrip = useMediaQuery('(min-width: 768px)');
  const phone = !useMediaQuery('(min-width: 640px)');
  const [stripOpen, setStripOpen] = useState(false);
  // On a narrow screen the panel would cover the slide: it starts closed there, and opens when it is asked for.
  const [panelOverSlide, setPanelOverSlide] = useState(false);
  useLayoutEffect(() => {
    if (!roomForPanel) ctl.closePanel();
    setPanelOverSlide(!roomForPanel);
  }, [ctl, roomForPanel]);
  useEffect(() => {
    ctl.setCompact(phone);
    return () => ctl.setCompact(false);
  }, [ctl, phone]);
  useEffect(() => {
    if (roomForStrip) setStripOpen(false);
  }, [roomForStrip]);
  // Choosing a slide in the drawer closes it.
  useEffect(() => setStripOpen(false), [ctl.slideId]);

  const actions = useMemo(
    () => ({ present, presenterView: onPresenter, download: onDownload, pickPicture, replacePicture, toggleSlides: roomForStrip ? undefined : () => setStripOpen((open) => !open) }),
    [present, onPresenter, onDownload, pickPicture, replacePicture, roomForStrip],
  );

  const design = ctl.masterMode && ctl.designId ? ctl.p.nodes.get(ctl.designId) : undefined;
  const designName = design?.kind === 'layout' ? layoutLabel(design, tw.layoutTypes, tw.master.unnamed) : tw.master.masterName;

  let panel: ReactNode = null;
  switch (ctl.panel) {
    case 'format':
      panel = <FormatPanel controller={ctl} onReplacePicture={replacePicture} />;
      break;
    case 'animations':
      panel = <AnimationsPanel controller={ctl} />;
      break;
    case 'transitions':
      panel = <TransitionsPanel controller={ctl} />;
      break;
    case 'themes':
      panel = <ThemesPanel controller={ctl} />;
      break;
    case 'outline':
      panel = <OutlinePanel controller={ctl} />;
      break;
    case 'comments':
      if (deckId && ctl.commentsAvailable) panel = <CommentsPanel controller={ctl} deckId={deckId} people={people} />;
      break;
    case 'versions':
      if (deckId && ctl.versionsAvailable) panel = <VersionsPanel controller={ctl} deckId={deckId} name={name} canEdit={canEdit} people={people} />;
      break;
    case 'ai':
      if (deckId && ctl.aiAvailable) panel = <AiPanel controller={ctl} deckId={deckId} />;
      break;
    default:
      break;
  }

  return (
    <EditorEnvContext.Provider value={env}>
      <ReturnFocusContext.Provider value={ctl.returnFocus}>
        <TooltipGroup>
          <div className="flex h-full min-h-0 flex-col bg-background">
            <DeckHeader name={name} canRename={canRename} onRename={onRename} status={status} menus={<MenuBar controller={ctl} actions={actions} />}>
              {headerExtra}
              {onPresent && (
                <Button size="sm" variant="outline" className="h-8" onClick={() => present(false)}>
                  {tw.menu.present}
                </Button>
              )}
              {share}
            </DeckHeader>
            <Toolbar controller={ctl} actions={actions} />
            {phone && (
              <p role="note" className="border-b bg-muted/50 px-3 py-1.5 text-xs text-muted-foreground">
                {tw.narrow.viewOnly}
              </p>
            )}
            {ctl.masterMode && (
              <div className="flex shrink-0 items-center gap-3 border-b bg-primary/5 px-3 py-1.5 text-sm" data-slot="master-bar">
                <span className="font-medium">{tw.master.bar}</span>
                <span className="hidden min-w-0 truncate text-muted-foreground sm:inline">{format(tw.master.editing, { name: designName })}</span>
                <Button size="sm" variant="outline" className="ml-auto h-7" onClick={() => ctl.closeMaster()}>
                  <X className="size-4" />
                  {tw.master.close}
                </Button>
              </div>
            )}
            <div className="flex min-h-0 flex-1">
              <Filmstrip controller={ctl} keyHooks={keyHooks} />
              <div className="relative flex min-w-0 flex-1 flex-col bg-muted/40">
                <SlideCanvas controller={ctl} keyHooks={keyHooks} onFiles={(files) => void insertPictures(files)} menuActions={menuActions} />
                {ctl.find && !ctl.masterMode && <FindBar controller={ctl} />}
                {ctl.showNotes && !ctl.masterMode && <NotesPane controller={ctl} />}
              </div>
              {roomForPanel && panel}
            </div>
          </div>
          {!roomForStrip && (
            <Sheet open={stripOpen} onOpenChange={setStripOpen}>
              <SheetContent side="left" className="flex w-64 flex-col gap-0 p-0">
                <SheetHeader className="border-b p-3">
                  <SheetTitle>{tw.narrow.slides}</SheetTitle>
                  <SheetDescription className="sr-only">{tw.filmstrip.label}</SheetDescription>
                </SheetHeader>
                <div className="flex min-h-0 flex-1 flex-col">
                  <Filmstrip controller={ctl} keyHooks={keyHooks} inSheet />
                </div>
              </SheetContent>
            </Sheet>
          )}
          {!roomForPanel && panelOverSlide && panel && (
            <Sheet open onOpenChange={(open) => !open && ctl.setPanel(null)}>
              <SheetContent side="right" className="flex w-80 max-w-[90vw] flex-col gap-0 p-0">
                <SheetHeader className="sr-only">
                  <SheetTitle>{tw.narrow.format}</SheetTitle>
                  <SheetDescription>{tw.narrow.format}</SheetDescription>
                </SheetHeader>
                <InSheetContext.Provider value>{panel}</InSheetContext.Provider>
              </SheetContent>
            </Sheet>
          )}
          <EditorDialogs controller={ctl} pickMedia={pickMedia} />
          {ctl.dialog === 'publish' && deckId && <PublishDialog deckId={deckId} name={name} canEdit={canEdit} onClose={() => ctl.openDialog(null)} />}
          {ctl.dialog === 'export' && (
            <Suspense fallback={null}>
              <ExportDialog open onOpenChange={(open) => !open && ctl.openDialog(null)} presentation={ctl.p} title={name} slideId={ctl.slideId ?? undefined} />
            </Suspense>
          )}
        </TooltipGroup>
      </ReturnFocusContext.Provider>
    </EditorEnvContext.Provider>
  );
}
