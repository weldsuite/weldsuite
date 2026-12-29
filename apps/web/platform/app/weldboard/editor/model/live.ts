import { keyBetween, newId, type BoardElement, type LiveKind } from '@weldsuite/board-engine';
import type { BoardController } from './board-controller';

/** Room for a few columns and about eight rows, or a chart with its legend. */
const SIZE: Record<LiveKind, { w: number; h: number }> = {
  crmList: { w: 640, h: 380 },
  panelChart: { w: 640, h: 440 },
  liveTable: { w: 640, h: 380 },
};

/** Puts live data without a source yet in the middle of the view, and returns it (null where nothing may be added). */
export function insertLive(c: BoardController, type: LiveKind): BoardElement | null {
  const at = c.center();
  const { w, h } = SIZE[type];
  const el: BoardElement = {
    id: newId(),
    type: 'live',
    order: keyBetween(c.board.topOrder(null), null),
    x: at.x - w / 2,
    y: at.y - h / 2,
    w,
    h,
    live: { type, source: '' },
    createdBy: c.options.userId,
    createdAt: Date.now(),
  };
  return c.apply({ type: 'create', elements: [el] }, { select: [el.id] }) ? el : null;
}
