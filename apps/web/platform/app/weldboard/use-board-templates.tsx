import { useQuery } from '@tanstack/react-query';
import { BUILT_IN_TEMPLATES } from '@weldsuite/board-engine';
import type { OfficeTemplate } from '@/components/office-home/templates';
import { usePreviewMode } from '@/contexts/preview-mode-context';
import { useAppApi } from '@/lib/api/use-app-api';
import { useI18n } from '@/lib/i18n/provider';
import { useStartBoard } from './office-app';
import { boardsQueryKey, useBoardList, type BoardMeta } from './store/use-board-store';
import { PICTURE_BACKGROUND, svgAddress, templatePicture, templateSnapshot } from './templates';

/** Wide enough for a card on a sharp screen. */
const SAVED_PICTURE_WIDTH = 640;
const NO_TEMPLATES: BoardMeta[] = [];

/** A whole board in its tile, on paper of the picture's own colour. */
function BoardPicture({ src, background }: Readonly<{ src: string; background: string }>) {
  return (
    <span className="absolute inset-0 block" style={{ background }}>
      <img src={src} alt="" draggable={false} className="size-full object-contain" />
    </span>
  );
}

/** WeldBoard's own templates in the app's language. */
export function useBoardTemplates(): OfficeTemplate[] {
  const { t, language } = useI18n();
  const tt = t.weldboard.templates;
  const names = tt.names as Record<string, string>;
  const descriptions = tt.descriptions as Record<string, string>;
  const start = useStartBoard();
  return BUILT_IN_TEMPLATES.map((template) => {
    const name = names[template.id] ?? template.id;
    return {
      id: template.id,
      name,
      keywords: descriptions[template.id],
      category: template.category,
      picture: () => <BoardPicture src={templatePicture(template, { t, language })} background={PICTURE_BACKGROUND} />,
      onPick: () => start(name, { snapshot: templateSnapshot(template, t) }),
    };
  });
}

/** A board of the workspace, as the API draws it. The tile stays plain until that is there. */
function SavedPicture({ board }: Readonly<{ board: BoardMeta }>) {
  const { boards } = useAppApi();
  const { data } = useQuery({
    queryKey: [...boardsQueryKey, 'picture', board.id, board.updatedAt],
    queryFn: () => boards.render(board.id, SAVED_PICTURE_WIDTH),
    staleTime: Infinity,
    // Drawn again when it is needed: too large to keep in the browser's storage.
    meta: { persist: false },
  });
  return data ? <BoardPicture src={svgAddress(data.data.svg)} background="#ffffff" /> : null;
}

/** The boards the team saved as templates; the preview has none. */
export function useSavedTemplates(): OfficeTemplate[] {
  const preview = usePreviewMode();
  const { untitled } = useI18n().t.weldboard.home;
  const { data = NO_TEMPLATES } = useBoardList({ templates: true }, !preview);
  const start = useStartBoard();
  return data.map((board) => {
    const name = board.name || untitled;
    return {
      id: board.id,
      name,
      category: board.templateCategory ?? 'other',
      picture: () => <SavedPicture board={board} />,
      onPick: () => start(name, { fromBoardId: board.id }),
    };
  });
}
