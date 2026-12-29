import { useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { TooltipGroup } from '@weldsuite/ui/components/tooltip';
import { ChartPanel } from './charts/chart-panel';
import { FindBar } from './find-bar';
import { FormulaBar } from './formula-bar';
import { SheetGrid } from './grid/sheet-grid';
import type { SheetController } from './model/sheet-controller';
import { CreatePivotDialog } from './pivot/create-pivot-dialog';
import { PivotPanel } from './pivot/pivot-panel';
import { FormatsPanel } from './rules/formats-panel';
import { SortDialog } from './rules/sort-dialog';
import { ValidationPanel } from './rules/validation-panel';
import { SheetTabs } from './sheet-tabs';
import { Toolbar } from './toolbar';

/**
 * Toolbar, formula bar, grid with its side panel (conditional formatting,
 * data validation, chart and pivot table editors, and the panels the page
 * adds: version history, connected tables) and the comment card beside its
 * cell, and sheet tabs around one controller. Read-only sheets have no
 * toolbar, and of the panels only version history and connected tables.
 */
export function SheetEditor({
  controller,
  panels = {},
  comments,
  ask,
  tableLabels,
}: {
  controller: SheetController;
  /** Panels the page provides (they need the sheet's record). */
  panels?: Partial<Record<'versions' | 'data', ReactNode>>;
  /** The comment card, floated beside its cell (the page's: it needs the sheet's chat). */
  comments?: ReactNode;
  /** Beside the active cell: asking an agent about it (the page's, while an agent leads). */
  ask?: ReactNode;
  /** What each connected table lists ("Companies"), by its id: the name on its chip. */
  tableLabels?: Record<string, string>;
}) {
  useSyncExternalStore(controller.subscribe, controller.getVersion);
  const barInputRef = useRef<HTMLTextAreaElement>(null);
  const [sorting, setSorting] = useState(false);
  const [creatingPivot, setCreatingPivot] = useState(false);
  const readOnlyPanel = controller.panel === 'versions' || controller.panel === 'data';
  const panel = controller.readOnly && !readOnlyPanel ? null : controller.panel;
  return (
    <TooltipGroup>
      <div className="flex h-full min-h-0 flex-col bg-background">
        {!controller.readOnly && <Toolbar controller={controller} onSortRange={() => setSorting(true)} onCreatePivot={() => setCreatingPivot(true)} />}
        <FormulaBar controller={controller} inputRef={barInputRef} />
        <div className="flex min-h-0 flex-1">
          <div className="relative flex min-w-0 flex-1 flex-col">
            <SheetGrid controller={controller} barInputRef={barInputRef} onCreatePivot={() => setCreatingPivot(true)} tableLabels={tableLabels} commentCard={comments} askCard={ask} />
            {controller.find && <FindBar controller={controller} />}
          </div>
          {panel === 'formats' && <FormatsPanel controller={controller} />}
          {panel === 'validation' && <ValidationPanel controller={controller} />}
          {panel === 'chart' && <ChartPanel controller={controller} />}
          {panel === 'pivot' && <PivotPanel controller={controller} />}
          {panel === 'versions' && panels.versions}
          {panel === 'data' && panels.data}
        </div>
        <SheetTabs controller={controller} />
      </div>
      {sorting && <SortDialog controller={controller} onClose={() => setSorting(false)} />}
      {creatingPivot && <CreatePivotDialog controller={controller} onClose={() => setCreatingPivot(false)} />}
    </TooltipGroup>
  );
}
