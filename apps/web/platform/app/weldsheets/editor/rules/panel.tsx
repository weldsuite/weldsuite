import type { ReactNode } from 'react';
import { Plus, X } from 'lucide-react';
import { Button } from '@weldsuite/ui/components/button';
import type { Condition } from '@weldsuite/sheets-engine';
import { useI18n } from '@/lib/i18n/provider';
import { clampToGrid, primaryRange } from '../model/selection';
import type { SheetController } from '../model/sheet-controller';
import { rangesText } from './conditions';

/**
 * The right-hand panel frame the editing panels use (the WeldSuite data panel
 * is laid out as a record's panel instead): a header, an optional
 * `top` bar that stays put, the body (the only part that scrolls) and an
 * optional `footer` (an editor's Cancel / Done) that stays at the bottom.
 * Panels follow one pattern in the body: a short `PanelIntro`, the main
 * action as a `PanelAction`, then the list or an `EmptyText`.
 */
export function RulePanel({
  title,
  closeLabel,
  onClose,
  top,
  footer,
  children,
}: {
  title: string;
  closeLabel: string;
  onClose: () => void;
  top?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
}) {
  return (
    // On a phone the panel takes the whole width: what is left of the grid beside it is too narrow to use.
    <aside className="flex min-h-0 w-80 shrink-0 flex-col border-l bg-background max-sm:w-full max-sm:border-l-0" aria-label={title}>
      <div className="flex h-10 shrink-0 items-center justify-between border-b px-3">
        <h2 className="text-sm font-medium">{title}</h2>
        <button type="button" className="rounded p-1 hover:bg-accent" onClick={onClose} aria-label={closeLabel}>
          <X className="size-4" />
        </button>
      </div>
      {top}
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-3">{children}</div>
      {footer && <div className="flex shrink-0 items-center gap-2 border-t bg-background p-3">{footer}</div>}
    </aside>
  );
}

/**
 * The rule open in a panel's editor, with the sheet it was opened on: another
 * tab can be opened to look something up, and the rule stays where it belongs.
 */
export interface OpenRule<T> {
  sheetId: string;
  rule: T;
}

/** Which sheet an open rule is for, while another one shows. */
export function RuleSheet({ controller, sheetId }: { controller: SheetController; sheetId: string }) {
  const { t, format } = useI18n();
  if (sheetId === controller.activeSheetId) return null;
  return (
    <p role="status" className="rounded-md bg-muted px-3 py-2 text-xs text-muted-foreground">
      {format(t.weldsheets.conditionalFormats.otherSheet, { name: controller.engine.workbook.getSheet(sheetId)?.name ?? '' })}
    </p>
  );
}

/** A short muted line saying what the panel is for. */
export function PanelIntro({ children }: { children: ReactNode }) {
  return <p className="text-xs text-muted-foreground">{children}</p>;
}

/** The panel's main action: a full-width outline button with a + icon. */
export function PanelAction({ children, onClick, disabled }: { children: ReactNode; onClick: () => void; disabled?: boolean }) {
  return (
    <Button variant="outline" size="sm" className="w-full" onClick={onClick} disabled={disabled}>
      <Plus />
      {children}
    </Button>
  );
}

/** The selection as range text, the default range of a new rule. */
export function selectionText(controller: SheetController): string {
  const sheet = controller.sheet;
  return rangesText([clampToGrid(primaryRange(controller.selection), sheet.rowCount, sheet.colCount)]);
}

/** "Greater than 10" for a rule's condition, in the viewer's words. */
export function conditionSummary(c: Condition, labels: Record<Condition['type'], string>): string {
  switch (c.type) {
    case 'empty':
    case 'notEmpty':
      return labels[c.type];
    case 'between':
    case 'notBetween':
      return `${labels[c.type]} ${c.min} – ${c.max}`;
    case 'formula':
      return `${labels[c.type]} =${c.formula}`;
    default:
      return `${labels[c.type]} ${c.value}`;
  }
}
