import { useEffect } from 'react';
import { useWorkspaceFormat } from '@/lib/weldbooks/workspace-format';
import type { SheetController } from '../editor/model/sheet-controller';
import { sheetLocale, sheetRegion } from '../editor/number-formats';

/** Keeps an open sheet reading dates and decimals as the workspace's country writes them: the country can load after the sheet. */
export function useSheetRegion(controller: SheetController | null, language: string): void {
  const workspace = useWorkspaceFormat();
  useEffect(() => {
    controller?.followRegion(sheetLocale(language, sheetRegion(workspace)).format);
  }, [controller, language, workspace]);
}
