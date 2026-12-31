import { useCallback } from 'react';
import { FileSpreadsheet } from 'lucide-react';
import type { WorkbookSnapshot } from '@weldsuite/sheets-engine';
import { useCan } from '@weldsuite/permissions/react';
import { EmptyStateIllustration } from '@/components/entity-list';
import type { OfficeApp } from '@/components/office-home/office-app';
import { filePath } from '@/components/office-home/paths';
import { useI18n } from '@/lib/i18n/provider';
import { useRouter } from '@/lib/router';
import { SheetDrawing } from './sheet-drawing';
import { useEverySheet, useSheetMutations, type SheetMeta } from './store/use-sheet-store';
import { fileLocale } from './use-sheet-files';

/** Opens a spreadsheet in WeldSheets, or in the preview. */
export function useOpenSheet() {
  const { push } = useRouter();
  return useCallback((sheet: Pick<SheetMeta, 'id'>) => push(filePath('weldsheets', sheet.id)), [push]);
}

/** Makes a spreadsheet (in `folderId`, or in My Drive) and opens it. */
export function useStartSheet(folderId?: string) {
  const { t, language } = useI18n();
  const { firstTab } = t.weldsheets.home;
  const { create } = useSheetMutations();
  const open = useOpenSheet();
  return (name: string, workbook?: WorkbookSnapshot) => {
    if (create.isPending) return;
    const content = workbook && { workbook, locale: fileLocale(language) };
    // A failed create leaves nothing to open.
    void create.mutateAsync({ name, firstTabName: firstTab, folderId, content }).then(open, () => undefined);
  };
}

/** WeldSheets for the shared list, Shared with me, folder and Templates pages. */
export const sheetsOffice: OfficeApp<SheetMeta> = {
  key: 'weldsheets',
  resource: 'sheets',
  icon: FileSpreadsheet,
  illustration: (
    <EmptyStateIllustration>
      <SheetDrawing />
    </EmptyStateIllustration>
  ),
  useTexts: () => {
    const { home } = useI18n().t.weldsheets;
    return { ...home, create: home.newSheet };
  },
  useEveryFile: useEverySheet,
  useActions: () => {
    const { rename, move, remove } = useSheetMutations();
    const canUpdate = useCan('sheets:update');
    const canDelete = useCan('sheets:delete');
    // It moves as a WeldDrive file.
    const canMove = useCan('files:update');
    return {
      rename: canUpdate ? (sheet, name) => rename.mutate({ id: sheet.id, name }) : undefined,
      move: canUpdate && canMove ? ({ fileId }, folderId) => fileId && move.mutate({ fileId, folderId }) : undefined,
      remove: canDelete ? (sheet) => remove.mutate(sheet.id) : undefined,
    };
  },
  useCreateBlank: (folderId) => {
    const { untitled } = useI18n().t.weldsheets.home;
    const start = useStartSheet(folderId);
    return () => start(untitled);
  },
};
