import { useMemo } from 'react';
import { localSerial, type Sheet, type WorkbookSnapshot } from '@weldsuite/sheets-engine';
import { PaperPicture, type OfficeTemplate } from '@/components/office-home/templates';
import { useI18n } from '@/lib/i18n/provider';
import { computeLayout } from './editor/grid/geometry';
import { renderGrid } from './editor/grid/renderer';
import { LIGHT_GRID_THEME } from './editor/grid/theme';
import { cellSelection } from './editor/model/selection';
import { SheetController } from './editor/model/sheet-controller';
import { sheetLocale } from './editor/number-formats';
import { useStartSheet } from './office-app';
import { TEMPLATES } from './templates';

/** The part of a sheet a picture shows, in the sheet's own pixels: its columns, as far as they stay readable, and rows to fill its tile. */
const PICTURE_MARGIN = 14;
const MAX_COLUMNS_WIDTH = 640;
const PICTURE_RATIO = 0.95;
/** How many pixels wide the pictures are, for tiles up to about 300 wide on a sharp screen. */
const PICTURE_WIDTH = 640;

/** The width of the columns that hold something. */
function usedWidth(sheet: Sheet, snapshot: WorkbookSnapshot): number {
  const last = Math.max(...snapshot.sheets[0]!.cells.map(([, col]) => col));
  return sheet.cols.offsetOf(last + 1);
}

/** A picture of a workbook's first sheet as the editor draws it, without its headings; null where nothing can be drawn. */
function sheetPicture(snapshot: WorkbookSnapshot, language: string): string | null {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const locale = sheetLocale(language);
  const controller = new SheetController(snapshot, { locale: locale.format, formulaLocale: locale.formula });
  const { sheet } = controller;
  // Nothing scrolls in a picture, so nothing is frozen.
  sheet.freeze = { rows: 0, cols: 0 };
  // The arrows of lists yet to be filled in say nothing here.
  sheet.validations = [];
  const width = Math.min(usedWidth(sheet, snapshot), MAX_COLUMNS_WIDTH) + 2 * PICTURE_MARGIN;
  const height = Math.round(width * PICTURE_RATIO);
  const { rowHeaderWidth, colHeaderHeight } = computeLayout(sheet, 0, 0, 0, 0);
  const scale = PICTURE_WIDTH / width;
  canvas.width = PICTURE_WIDTH;
  canvas.height = Math.round(height * scale);
  ctx.scale(scale, scale);
  ctx.translate(PICTURE_MARGIN - rowHeaderWidth, -colHeaderHeight);
  renderGrid(ctx, {
    layout: computeLayout(sheet, width + rowHeaderWidth, height + colHeaderHeight, 0, 0),
    controller,
    theme: LIGHT_GRID_THEME,
    // Out of sight.
    selection: cellSelection(sheet.rowCount - 1, sheet.colCount - 1),
    editing: null,
    highlights: [],
  });
  // What is left of the first column: the row headings, moved nearly out of the picture.
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = LIGHT_GRID_THEME.cellBackground;
  ctx.fillRect(0, 0, PICTURE_MARGIN * scale, canvas.height);
  return canvas.toDataURL();
}

/** The spreadsheet templates in the app's language, each with a picture of the sheet it makes. */
export function useSheetTemplates(): OfficeTemplate[] {
  const { t, language } = useI18n();
  const strings = t.weldsheets.templates;
  const start = useStartSheet();
  const today = Math.floor(localSerial(Date.now(), new Date().getTimezoneOffset()));
  const made = useMemo(() => {
    const { shortDate } = sheetLocale(language).format;
    return TEMPLATES.map(({ id, build }) => {
      const workbook = build(strings, { language, today, shortDate });
      return { id, name: strings[id].name, workbook, picture: sheetPicture(workbook, language) };
    });
  }, [strings, language, today]);
  return made.map(({ id, name, workbook, picture }) => ({
    id,
    name,
    picture: () => (
      <PaperPicture width="80%">{picture && <img src={picture} alt="" draggable={false} className="block w-full" />}</PaperPicture>
    ),
    onPick: () => start(name, workbook),
  }));
}
