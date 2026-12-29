import { FileText, Presentation, Sheet, SquarePen } from 'lucide-react';
import { useDocList } from '@/app/welddocs/store/use-doc-store';
import { useSheetList } from '@/app/weldsheets/store/use-sheet-store';
import { useBoardList } from '@/app/weldboard/store/use-board-store';
import { useDeckList } from '@/app/weldslides/store/use-slide-store';
import { useI18n } from '@/lib/i18n/provider';
import { byNewest, listWidget, shortDate } from '../list-widget';

/** Docs, Sheets, Board and Slides list their files the same way: name and last change, newest first. */
interface OfficeFile {
  id: string;
  name: string;
  updatedAt: number;
}

function useOfficeRows<T extends OfficeFile>(
  query: { data?: T[]; isLoading: boolean; isError: boolean },
  maxCount: number,
  href: (file: T) => string,
) {
  const { t } = useI18n();
  const rows = byNewest(query.data ?? [], (f) => f.updatedAt)
    .slice(0, maxCount)
    .map((f) => ({ id: f.id, title: f.name || t.weldsuiteHome.cards.untitled, meta: shortDate(f.updatedAt), href: href(f) }));
  return { rows, isLoading: query.isLoading, isError: query.isError };
}

export const welddocsRecentWidget = listWidget({
  id: 'welddocs-recent',
  module: 'welddocs',
  icon: FileText,
  emptyKind: 'docs',
  columns: (h) => ({ title: h.document, meta: h.updated }),
  useRows: (maxCount) => useOfficeRows(useDocList(), maxCount, (d) => `/welddocs/${d.id}`),
});

export const weldsheetsRecentWidget = listWidget({
  id: 'weldsheets-recent',
  module: 'weldsheets',
  icon: Sheet,
  emptyKind: 'sheets',
  columns: (h) => ({ title: h.spreadsheet, meta: h.updated }),
  useRows: (maxCount) => useOfficeRows(useSheetList(), maxCount, (s) => `/weldsheets/${s.id}`),
});

export const weldboardRecentWidget = listWidget({
  id: 'weldboard-recent',
  module: 'weldboard',
  icon: SquarePen,
  emptyKind: 'boards',
  columns: (h) => ({ title: h.board, meta: h.updated }),
  // A project's whiteboard opens inside its WeldFlow project, as on WeldBoard's own page.
  useRows: (maxCount) =>
    useOfficeRows(useBoardList(), maxCount, (b) =>
      b.projectId ? `/weldflow/project/${b.projectId}/whiteboard/${b.id}` : `/weldboard/${b.id}`,
    ),
});

export const weldslidesRecentWidget = listWidget({
  id: 'weldslides-recent',
  module: 'weldslides',
  icon: Presentation,
  emptyKind: 'decks',
  columns: (h) => ({ title: h.presentation, meta: h.updated }),
  useRows: (maxCount) => useOfficeRows(useDeckList(), maxCount, (d) => `/weldslides/${d.id}`),
});
