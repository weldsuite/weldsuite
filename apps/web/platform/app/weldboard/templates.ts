import { applyOp, Board, boardDisplay, displayToSvg, newId, placeFragment, selectionBounds, type BoardSnapshot, type BuiltInTemplate, type Fragment } from '@weldsuite/board-engine';
import { CachedMeasurer, MetricsMeasurer } from '@weldsuite/docs-engine';
import type { useI18n } from '@/lib/i18n/provider';

type I18n = ReturnType<typeof useI18n>;

/** A built-in template's fragment with its labels in the person's language. */
export function buildTemplate(template: BuiltInTemplate, t: I18n['t'], makeId: () => string): Fragment {
  const content = t.weldboard.templates.content as Record<string, string>;
  return template.build({ makeId, label: (key, english) => content[key] ?? english });
}

function boardWith(template: BuiltInTemplate, t: I18n['t'], makeId: () => string): Board {
  const board = Board.create();
  applyOp(board, placeFragment(board, buildTemplate(template, t, makeId), { x: 0, y: 0, makeId }).op);
  return board;
}

/** What a new board made of a template starts with. */
export function templateSnapshot(template: BuiltInTemplate, t: I18n['t']): BoardSnapshot {
  return boardWith(template, t, () => newId()).toSnapshot();
}

/** The paper colour of a template's picture, for what it leaves of its tile. */
export const PICTURE_BACKGROUND = '#f7f8fa';

const pictureMeasurer = new CachedMeasurer(new MetricsMeasurer());
const pictures = new Map<string, string>();

/** A small SVG picture of a template, as an image's address. */
export function templatePicture(template: BuiltInTemplate, { t, language }: Pick<I18n, 't' | 'language'>): string {
  const key = `${language}:${template.id}`;
  const cached = pictures.get(key);
  if (cached) return cached;
  let ids = 0;
  const board = boardWith(template, t, () => `p${++ids}`);
  const view = selectionBounds(board, board.elements.keys()) ?? { x: 0, y: 0, w: 100, h: 100 };
  const svg = displayToSvg(boardDisplay(board, { measurer: pictureMeasurer }), { view, width: 320, padding: 40, background: PICTURE_BACKGROUND });
  const url = svgAddress(svg);
  pictures.set(key, url);
  return url;
}

/** An SVG as an image's address. */
export function svgAddress(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}
