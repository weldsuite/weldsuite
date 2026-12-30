import { useState } from 'react';
import { BookmarkMinus, BookmarkPlus, Copy } from 'lucide-react';
import { toast } from 'sonner';
import { useQueryClient } from '@tanstack/react-query';
import type { BoardTemplateCategory } from '@weldsuite/app-api-client/schemas/boards';
import { useCan } from '@weldsuite/permissions/react';
import type { OfficeFileActions } from '@/components/office-home/office-app';
import type { OfficeFileMenuItem } from '@/components/office-home/office-file-list';
import { usePreviewMode } from '@/contexts/preview-mode-context';
import { useAppApi } from '@/lib/api/use-app-api';
import { useI18n } from '@/lib/i18n/provider';
import { SaveTemplateDialog } from './save-template-dialog';
import { boardsQueryKey, useBoardMutations, type BoardMeta } from './store/use-board-store';
import { useOpenBoard } from './use-open-board';

/** Saves a board as a workspace template, or (without a category) takes it out of the templates. */
function useSetTemplate() {
  const { home } = useI18n().t.weldboard;
  const appApi = useAppApi();
  const queryClient = useQueryClient();
  return async (board: BoardMeta, category?: BoardTemplateCategory) => {
    try {
      await appApi.boards.update(board.id, { template: category ? { category } : null });
      toast.success(category ? home.templateSaved : home.templateRemoved);
      void queryClient.invalidateQueries({ queryKey: boardsQueryKey });
    } catch {
      toast.error(home.templateFailed);
    }
  };
}

/**
 * What this member may do with the listed boards. A project's boards are
 * renamed, moved, copied and deleted in the project: here they only open. An
 * old WeldFlow whiteboard can only be deleted until opening it makes it a board.
 */
export function useBoardActions(): OfficeFileActions<BoardMeta> {
  const { t, format } = useI18n();
  const th = t.weldboard.home;
  const preview = usePreviewMode();
  const { create, rename, move, remove } = useBoardMutations();
  const open = useOpenBoard();
  const setTemplate = useSetTemplate();
  const canCreate = useCan('boards:create');
  const canUpdate = useCan('boards:update');
  const canDelete = useCan('boards:delete');
  /** A board about to become a workspace template: asked first, with its category. */
  const [templating, setTemplating] = useState<BoardMeta | null>(null);

  const menuItems = (board: BoardMeta): OfficeFileMenuItem[] => {
    if (board.projectId || board.legacy) return [];
    const items: OfficeFileMenuItem[] = [];
    if (canCreate) {
      const copy = { name: format(th.copyOf, { name: board.name || th.untitled }), fromBoardId: board.id };
      // A failed copy leaves nothing to open.
      items.push({ key: 'duplicate', label: th.duplicate, icon: Copy, onSelect: () => void create.mutateAsync(copy).then(open, () => undefined) });
    }
    // Making one is making something others start from, so it takes both.
    if (canCreate && canUpdate && board.canEdit && !preview) {
      items.push(
        board.templateCategory
          ? { key: 'template', label: th.removeTemplate, icon: BookmarkMinus, onSelect: () => void setTemplate(board) }
          : { key: 'template', label: th.saveAsTemplate, icon: BookmarkPlus, onSelect: () => setTemplating(board) },
      );
    }
    return items;
  };

  return {
    rename: canUpdate ? ({ id }, name) => rename.mutate({ id, name }) : undefined,
    move: canUpdate ? ({ id }, folderId) => move.mutate({ id, folderId }) : undefined,
    remove: canDelete ? ({ id }) => remove.mutate(id) : undefined,
    allows: (board, action) => !board.projectId && (action === 'delete' || !board.legacy),
    menuItems,
    dialogs: (
      <SaveTemplateDialog
        board={templating}
        onClose={() => setTemplating(null)}
        onSave={(board, category) => {
          void setTemplate(board, category);
          setTemplating(null);
        }}
      />
    ),
  };
}
