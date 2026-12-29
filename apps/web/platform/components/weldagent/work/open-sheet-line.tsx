import { Sheet } from 'lucide-react';
import type { AiOpenSheet } from '@weldsuite/app-api-client/schemas/ai';
import { fill } from '../visuals/fill';
import { getWorkStrings } from './work-text';

/** Above the message field: the spreadsheet, and the cells in it, the next message is about. */
export function OpenSheetLine({ sheet }: Readonly<{ sheet: AiOpenSheet | undefined }>) {
  const t = getWorkStrings();
  if (!sheet) return null;
  const name = sheet.name || t.kinds.sheet;
  return (
    <p className="flex min-w-0 items-center gap-1.5 px-1 pb-1.5 text-xs text-muted-foreground" data-testid="weldagent-open-sheet">
      <Sheet className="size-3.5 shrink-0" aria-hidden="true" />
      <span className="truncate">{sheet.selection ? fill(t.about, { cells: sheet.selection, name }) : fill(t.aboutSheet, { name })}</span>
    </p>
  );
}
