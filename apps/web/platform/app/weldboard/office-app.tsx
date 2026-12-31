import { StickyNote } from 'lucide-react';
import { EmptyStateIllustration } from '@/components/entity-list';
import type { OfficeApp } from '@/components/office-home/office-app';
import { useI18n } from '@/lib/i18n/provider';
import { BoardDrawing } from './board-drawing';
import type { BoardCreateOptions } from './store/board-store';
import { useBoardMutations, useEveryBoard, type BoardMeta } from './store/use-board-store';
import { useBoardActions } from './use-board-actions';
import { useOpenBoard } from './use-open-board';

/** Makes a board (in `folderId`, or in My Drive) and opens it. */
export function useStartBoard(folderId?: string) {
  const { create } = useBoardMutations();
  const open = useOpenBoard();
  return (name: string, content?: Pick<BoardCreateOptions, 'snapshot' | 'fromBoardId'>) => {
    if (create.isPending) return;
    // A failure is announced by the mutation; there is nothing to open then.
    void create.mutateAsync({ name, folderId, ...content }).then(open, () => undefined);
  };
}

/** WeldBoard for the shared list, Shared with me, folder and Templates pages. */
export const boardsOffice: OfficeApp<BoardMeta> = {
  key: 'weldboard',
  resource: 'boards',
  icon: StickyNote,
  illustration: (
    <EmptyStateIllustration>
      <BoardDrawing />
    </EmptyStateIllustration>
  ),
  useTexts: () => {
    const { home } = useI18n().t.weldboard;
    return { ...home, create: home.newBoard };
  },
  useEveryFile: useEveryBoard,
  useActions: useBoardActions,
  useCreateBlank: (folderId) => {
    const { untitled } = useI18n().t.weldboard.home;
    const start = useStartBoard(folderId);
    return () => start(untitled);
  },
};
