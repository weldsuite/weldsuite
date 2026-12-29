import { useCallback, useMemo } from 'react';
import { toast } from 'sonner';
import { useNavigate } from '@tanstack/react-router';
import { useCan } from '@weldsuite/permissions/react';
import { newPresentation } from '@weldsuite/slides-engine';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { EmptyStateIllustration } from '@/components/entity-list';
import { NewFileStrip } from '@/components/office-home/new-file-strip';
import { OfficeFileList } from '@/components/office-home/office-file-list';
import { usePreviewMode } from '@/contexts/preview-mode-context';
import { useCreateIntent } from '@/hooks/use-create-intent';
import { useBrandKit, useSlidesSettings } from '@/hooks/queries/use-presentation-queries';
import { useI18n } from '@/lib/i18n/provider';
import { IMPORT_ACCEPT, IMPORT_MAX_BYTES } from './files';
import { useDeckList, useDeckMutations, type DeckMeta } from './store/use-slide-store';
import { TemplateCards } from './template-gallery';
import { isTemplateId, TEMPLATES, templateSnapshot } from './templates';
import { announceImport, announceImportFailure, useStoreMedia } from './use-slide-files';
import { WeldSlidesHomeSkeleton } from './skeletons';

const NO_DECKS: DeckMeta[] = [];

/** WeldSlides home: one strip to start a deck, import one or start from a template, then the standard list (mine, then shared with me). */
export default function WeldSlidesHome() {
  const { t } = useI18n();
  const th = t.weldslides.home;
  const preview = usePreviewMode();
  const decks = useDeckList();
  const canCreate = useCan('presentations:create');
  const actions = useDeckActions();
  const open = useOpenDeck();
  const importFile = useDeckImport(open);
  const start = useStartDeck(open);

  useCreateIntent(() => void start.blank(), { ready: canCreate });

  const { mine, shared } = useMemo(() => {
    const all = decks.data ?? NO_DECKS;
    return { mine: all.filter((d) => d.role !== 'viewer' && d.role !== 'editor'), shared: all.filter((d) => d.role === 'viewer' || d.role === 'editor') };
  }, [decks.data]);

  if (decks.isLoading) return <WeldSlidesHomeSkeleton />;

  return (
    <div className="flex w-full flex-col">
      {canCreate && (
        <NewFileStrip
          title={th.startNew}
          blankLabel={th.blank}
          blankHint={th.blankHint}
          importLabel={th.importFile}
          importHint={th.importHint}
          accept={IMPORT_ACCEPT}
          onBlank={() => void start.blank()}
          onImport={(file) => void importFile(file)}
          wide
        >
          <TemplateCards onPick={(id) => void start.template(id)} onPickWorkspace={(deck) => void start.workspaceTemplate(deck)} workspaceEnabled={!preview} />
        </NewFileStrip>
      )}
      {decks.isError && !decks.data ? (
        <ErrorState message={th.loadFailed} onRetry={() => void decks.refetch()} retryLabel={th.retry} className="py-16" />
      ) : (
        <>
          <OfficeFileList
            files={mine}
            labels={th}
            createLabel={th.newDeck}
            illustration={<DecksIllustration />}
            onOpen={open}
            {...actions}
            onCreate={canCreate ? () => void start.blank() : undefined}
            notice={preview ? <span className="text-xs text-muted-foreground">{th.localNotice}</span> : undefined}
            emptyStateClassName="min-h-[360px] py-12"
            deletePermanently={!!preview}
          />
          {shared.length > 0 && (
            <section aria-labelledby="slides-shared-heading" className="border-t">
              <h2 id="slides-shared-heading" className="px-4 pt-4 text-sm font-medium text-muted-foreground">
                {th.sharedWithMe}
              </h2>
              <OfficeFileList files={shared} labels={th} illustration={<DecksIllustration />} onOpen={open} {...actions} deletePermanently={false} />
            </section>
          )}
        </>
      )}
    </div>
  );
}

/** The list's menu actions this member may use; a missing one hides its menu item. */
function useDeckActions() {
  const { rename, remove } = useDeckMutations();
  const canUpdate = useCan('presentations:update');
  const canDelete = useCan('presentations:delete');
  return {
    onRename: canUpdate ? (deck: DeckMeta, name: string) => rename.mutate({ id: deck.id, name }) : undefined,
    onDelete: canDelete ? (deck: DeckMeta) => remove.mutate(deck.id) : undefined,
  };
}

/** Opens a deck in WeldSlides, or in the preview. */
function useOpenDeck() {
  const navigate = useNavigate();
  const preview = usePreviewMode();
  return useCallback(
    (deck: DeckMeta) => {
      if (preview) void navigate({ to: '/preview/weldslides/$presentationId', params: { presentationId: deck.id } });
      else void navigate({ to: '/weldslides/$presentationId', params: { presentationId: deck.id } });
    },
    [navigate, preview],
  );
}

/** Starting a deck: blank (at the workspace's default size and theme), from a built-in template, or from a workspace template. */
function useStartDeck(open: (deck: DeckMeta) => void) {
  const { t } = useI18n();
  const th = t.weldslides.home;
  const preview = usePreviewMode();
  const { create, fromTemplate } = useDeckMutations();
  const settings = useSlidesSettings();
  const brandKit = useBrandKit();
  const fail = () => toast.error(th.createFailed);

  const fromBuiltIn = async (id: string, name?: string) => {
    const info = TEMPLATES.find((tpl) => tpl.id === id);
    if (!info) return;
    const snapshot = templateSnapshot(t.weldslides, info, {
      brandKit: brandKit.data,
      width: settings.data?.defaultWidth,
      height: settings.data?.defaultHeight,
    });
    open(await create.mutateAsync({ name: name ?? (t.weldslides.templates as Record<string, Record<string, string>>)[id]?.name ?? th.untitled, snapshot }));
  };

  return {
    blank: async () => {
      if (create.isPending) return;
      try {
        const theme = settings.data?.defaultTheme;
        if (theme && isTemplateId(theme)) {
          await fromBuiltIn(theme, th.untitled);
          return;
        }
        const width = settings.data?.defaultWidth;
        const height = settings.data?.defaultHeight;
        // The preview has no server to make the deck: it is built here.
        const snapshot = preview ? newPresentation({ ...(width && height ? { width, height } : {}) }).toSnapshot() : undefined;
        open(await create.mutateAsync({ name: th.untitled, snapshot, width, height }));
      } catch {
        fail();
      }
    },
    template: async (id: string) => {
      try {
        await fromBuiltIn(id);
      } catch {
        fail();
      }
    },
    workspaceTemplate: async (deck: DeckMeta) => {
      try {
        open(await fromTemplate.mutateAsync({ name: deck.name, templateId: deck.id }));
      } catch {
        fail();
      }
    },
  };
}

/** Imports a picked .pptx as a new deck and opens it. */
function useDeckImport(open: (deck: DeckMeta) => void) {
  const i18n = useI18n();
  const { t, format } = i18n;
  const th = t.weldslides.home;
  const storeMedia = useStoreMedia();
  const { importFile } = useDeckMutations();

  return async (file: File | undefined) => {
    if (!file) return;
    if (file.size > IMPORT_MAX_BYTES) {
      toast.error(format(th.importFailed, { name: file.name }));
      return;
    }
    const pending = toast.loading(format(th.importing, { name: file.name }));
    try {
      const { meta, warnings } = await importFile.mutateAsync({ fileName: file.name, bytes: new Uint8Array(await file.arrayBuffer()), storeMedia });
      toast.dismiss(pending);
      announceImport(meta.name, warnings, i18n);
      open(meta);
    } catch (err) {
      toast.dismiss(pending);
      announceImportFailure(err, file.name, i18n);
    }
  };
}

/** Two slides, for the empty list. */
function DecksIllustration() {
  return (
    <EmptyStateIllustration>
      <svg width="120" height="120" viewBox="0 0 120 120" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
        <rect x="14" y="26" width="92" height="58" rx="6" className="fill-white dark:fill-white/[0.03]" />
        <rect x="14" y="26" width="92" height="58" rx="6" className="stroke-gray-200 dark:stroke-white/15" strokeWidth="1" />
        <rect x="26" y="38" width="40" height="5" rx="2" className="fill-gray-300 dark:fill-white/20" opacity="0.8" />
        <line x1="26" y1="52" x2="62" y2="52" className="stroke-gray-300 dark:stroke-white/20" strokeWidth="1.5" opacity="0.5" />
        <line x1="26" y1="60" x2="56" y2="60" className="stroke-gray-300 dark:stroke-white/20" strokeWidth="1.5" opacity="0.5" />
        <rect x="72" y="44" width="22" height="26" rx="3" className="fill-gray-200 dark:fill-white/15" opacity="0.7" />
        <line x1="60" y1="84" x2="60" y2="98" className="stroke-gray-300 dark:stroke-white/20" strokeWidth="2" />
        <line x1="48" y1="98" x2="72" y2="98" className="stroke-gray-300 dark:stroke-white/20" strokeWidth="2" strokeLinecap="round" />
      </svg>
    </EmptyStateIllustration>
  );
}
