import { useMemo } from 'react';
import { toast } from 'sonner';
import { useQueryClient } from '@tanstack/react-query';
import type { ImportBoardInput } from '@weldsuite/app-api-client/schemas/boards';
import { useCan } from '@weldsuite/permissions/react';
import type { GroupConfig } from '@/components/entity-list';
import { NewFileStrip } from '@/components/office-home/new-file-strip';
import type { OfficeFileColumn } from '@/components/office-home/office-file-list';
import { OfficeList } from '@/components/office-home/office-list';
import { TemplateStripCards } from '@/components/office-home/templates';
import { usePreviewMode } from '@/contexts/preview-mode-context';
import { useProjects } from '@/hooks/queries/use-projects-queries';
import { useCreateIntent } from '@/hooks/use-create-intent';
import { useAppApi } from '@/lib/api/use-app-api';
import { useI18n } from '@/lib/i18n/provider';
import { boardName, importFormat, IMPORT_ACCEPT, IMPORT_MAX_BYTES, snapshotFromFile } from './import';
import { boardsOffice } from './office-app';
import { WeldBoardHomeSkeleton } from './skeletons';
import { toMeta } from './store/api-board-directory';
import { boardsQueryKey, useBoardList, useBoardMutations, type BoardMeta } from './store/use-board-store';
import { useBoardTemplates } from './use-board-templates';
import { useOpenBoard } from './use-open-board';

const NO_BOARDS: BoardMeta[] = [];
/** The templates in the strip; the Templates page has them all. */
const STRIP_TEMPLATES = 8;

/**
 * WeldBoard home, laid out like WeldDocs' and WeldSheets': a strip to start a
 * board, then the standard list, with the project whiteboards under their own
 * heading.
 */
export default function WeldBoardHome() {
  const { t } = useI18n();
  const th = t.weldboard.home;
  const preview = usePreviewMode();
  const recent = useBoardList();
  const { data: projectBoards = NO_BOARDS } = useBoardList({ projects: true }, !preview);
  const canCreate = useCan('boards:create');
  const open = useOpenBoard();
  const importFile = useBoardImport(open);
  const createBlank = boardsOffice.useCreateBlank();
  useCreateIntent(createBlank, { ready: canCreate });
  const boards = useMemo(() => [...(recent.data ?? NO_BOARDS), ...projectBoards], [recent.data, projectBoards]);
  const byProject = useProjectParts(projectBoards.length > 0);

  if (recent.isLoading) return <WeldBoardHomeSkeleton />;

  return (
    <div className="flex w-full flex-col">
      {canCreate && (
        <NewFileStrip
          title={th.startNew}
          titleHidden
          blankLabel={th.blank}
          blankHint={th.blankHint}
          importLabel={th.importFile}
          importHint={th.importHint}
          accept={IMPORT_ACCEPT}
          onBlank={createBlank}
          onImport={(file) => void importFile(file)}
        >
          <BoardTemplateCards />
        </NewFileStrip>
      )}
      <OfficeList
        app={boardsOffice}
        files={boards}
        failed={recent.isError && !recent.data}
        onRetry={() => void recent.refetch()}
        onOpen={open}
        onCreate={canCreate ? createBlank : undefined}
        {...byProject}
      />
    </div>
  );
}

/** Its own component, so the templates are drawn only for someone who can start one. */
function BoardTemplateCards() {
  return <TemplateStripCards templates={useBoardTemplates().slice(0, STRIP_TEMPLATES)} />;
}

/** With project whiteboards in the list: a Project column, and the workspace's own boards before them. */
function useProjectParts(shown: boolean): { columns?: OfficeFileColumn<BoardMeta>[]; groups?: GroupConfig<BoardMeta>[] } {
  const { home } = useI18n().t.weldboard;
  const { data } = useProjects({ pageSize: 100 });
  return useMemo(() => {
    if (!shown) return {};
    const names = new Map((data?.data ?? []).map(({ id, name }) => [id, name]));
    return {
      columns: [{ id: 'project', header: home.columns.project, width: 'hidden w-[180px] shrink-0 lg:block', cell: ({ projectId }) => names.get(projectId ?? '') }],
      groups: [
        { id: 'boards', label: home.recent, filter: (board) => !board.projectId, sortOrder: 0 },
        { id: 'projects', label: home.projectBoards, filter: (board) => !!board.projectId, sortOrder: 1 },
      ],
    };
  }, [shown, data, home]);
}

/** Imports a picked file as a new board and opens it: board-api reads it in a workspace, the browser in the preview. */
function useBoardImport(open: (board: BoardMeta) => void) {
  const { t, format } = useI18n();
  const th = t.weldboard.home;
  const preview = usePreviewMode();
  const appApi = useAppApi();
  const queryClient = useQueryClient();
  const { create } = useBoardMutations();

  const importAs = async (file: File, kind: ImportBoardInput['format']): Promise<{ meta: BoardMeta; skipped: number }> => {
    const content = await file.text();
    if (preview) {
      const read = snapshotFromFile(kind, content);
      if (!read) throw new Error('unreadable');
      return { meta: await create.mutateAsync({ name: boardName(file.name), snapshot: read.snapshot }), skipped: read.skipped };
    }
    const { data } = await appApi.boards.import({ name: boardName(file.name), format: kind, content });
    void queryClient.invalidateQueries({ queryKey: boardsQueryKey });
    return { meta: toMeta(data), skipped: data.skipped };
  };

  return async (file: File | undefined) => {
    if (!file) return;
    const kind = importFormat(file.name);
    if (!kind || file.size > IMPORT_MAX_BYTES) {
      toast.error(format(th.importFailed, { name: file.name }));
      return;
    }
    const pending = toast.loading(format(th.importing, { name: file.name }));
    try {
      const { meta, skipped } = await importAs(file, kind);
      toast.dismiss(pending);
      if (skipped) toast.warning(format(th.imported, { name: file.name }), { description: format(th.importSkipped, { count: skipped }) });
      else toast.success(format(th.imported, { name: file.name }));
      open(meta);
    } catch {
      toast.dismiss(pending);
      toast.error(format(th.importFailed, { name: file.name }));
    }
  };
}
