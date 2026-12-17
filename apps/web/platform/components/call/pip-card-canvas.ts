/**
 * The picture a plain video picture-in-picture window shows when there is no
 * camera or screen to put in it: a card of the call drawn on a canvas, with
 * the people in it as their avatars and names, who is muted, the call's title
 * and how long it has run. Used where the browser can only show a <video> in
 * PiP (no Document Picture-in-Picture).
 */

import { getInitials, getInitialsColor, getPeerColorSeed, getPersonTheme } from '@weldsuite/weldmeet-ui';
import type { PipLayout } from './pip-layout';
import type { CallPeer } from './pip-call-window';

export const PIP_CARD_WIDTH = 960;
export const PIP_CARD_HEIGHT = 540;

export interface PipCardCell {
  name: string;
  initials: string;
  tile: string;
  avatar: string;
  initialsColor: string;
  muted: boolean;
}

export interface PipCardState {
  title: string;
  duration: number;
  /** Under the people: "Waiting for others to join", "Connecting…". */
  note: string | null;
  cells: PipCardCell[];
  /** People who did not fit, as "+N" text (already formatted). */
  moreLabel: string | null;
}

export interface PipCardLabels {
  you: string;
  participant: string;
}

/** The people the card shows for a layout (a presenter's screen is shown as video, never drawn). */
export function pipCardCells(
  layout: PipLayout<CallPeer>,
  selfMuted: boolean,
  t: PipCardLabels,
): PipCardCell[] {
  let entries: { peer: CallPeer | null; isSelf: boolean }[] = [];
  if (layout.kind === 'solo') entries = [{ peer: layout.self, isSelf: true }];
  else if (layout.kind === 'duo') entries = [{ peer: layout.main, isSelf: false }, { peer: layout.self, isSelf: true }];
  else if (layout.kind === 'grid') entries = layout.tiles;
  else entries = [{ peer: layout.presenter, isSelf: false }];

  return entries
    .filter((e) => e.peer || e.isSelf)
    .map(({ peer, isSelf }) => {
      const name = peer?.name || (isSelf ? t.you : t.participant);
      const theme = getPersonTheme(peer ? getPeerColorSeed(peer) : name);
      return {
        name: isSelf ? t.you : name,
        initials: getInitials(name),
        tile: theme.tile,
        avatar: theme.avatar,
        initialsColor: getInitialsColor(theme.avatar),
        muted: isSelf ? selfMuted : !peer?.audioEnabled,
      };
    });
}

function formatDuration(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60).toString().padStart(2, '0');
  const s = (seconds % 60).toString().padStart(2, '0');
  return h > 0 ? `${h}:${m}:${s}` : `${m}:${s}`;
}

const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';

// lucide's mic-off icon, on its 24×24 grid.
const MIC_OFF_PATHS = [
  'M12 19v3',
  'M15 9.34V5a3 3 0 0 0-5.68-1.33',
  'M16.95 16.95A7 7 0 0 1 5 12v-2',
  'M18.89 13.23A7 7 0 0 0 19 12v-2',
  'm2 2 20 20',
  'M9 9v3a3 3 0 0 0 5.12 2.12',
];

function roundedRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

/** Draw `text` no wider than `maxWidth`, cutting it with an ellipsis. Returns the drawn width. */
function fillTextFit(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, maxWidth: number): number {
  let shown = text;
  while (shown.length > 1 && ctx.measureText(shown).width > maxWidth) {
    shown = shown.slice(0, -2) + '…';
  }
  ctx.fillText(shown, x, y);
  return Math.min(ctx.measureText(shown).width, maxWidth);
}

function drawMicOff(ctx: CanvasRenderingContext2D, x: number, y: number, size: number) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size / 24, size / 24);
  ctx.strokeStyle = '#f87171';
  ctx.lineWidth = 2;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const d of MIC_OFF_PATHS) ctx.stroke(new Path2D(d));
  ctx.restore();
}

function drawCell(ctx: CanvasRenderingContext2D, cell: PipCardCell, x: number, y: number, w: number, h: number, large: boolean) {
  ctx.fillStyle = cell.tile;
  roundedRect(ctx, x, y, w, h, 14);
  ctx.fill();

  const nameSize = large ? 34 : 26;
  const box = Math.min(w, h) * (large ? 0.34 : 0.4);
  const blockHeight = box + 16 + nameSize;
  const boxX = x + (w - box) / 2;
  const boxY = y + (h - blockHeight) / 2;

  ctx.fillStyle = cell.avatar;
  roundedRect(ctx, boxX, boxY, box, box, box * 0.38);
  ctx.fill();
  ctx.fillStyle = cell.initialsColor;
  ctx.font = `600 ${Math.round(box * 0.42)}px ${FONT}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(cell.initials, boxX + box / 2, boxY + box / 2 + box * 0.02);

  // Name, with a mic-off icon in front of it when muted.
  ctx.font = `500 ${nameSize}px ${FONT}`;
  ctx.textAlign = 'left';
  const iconSize = nameSize;
  const iconGap = cell.muted ? iconSize + 8 : 0;
  const maxName = w - 32 - iconGap;
  const nameWidth = Math.min(ctx.measureText(cell.name).width, maxName);
  const startX = x + (w - nameWidth - iconGap) / 2;
  const nameY = boxY + box + 16 + nameSize / 2;
  if (cell.muted) drawMicOff(ctx, startX, nameY - iconSize / 2, iconSize);
  ctx.fillStyle = '#ffffff';
  fillTextFit(ctx, cell.name, startX + iconGap, nameY, maxName);
}

/** Paint the whole card for `state` on a PIP_CARD_WIDTH × PIP_CARD_HEIGHT canvas. */
export function drawPipCard(ctx: CanvasRenderingContext2D, state: PipCardState) {
  const W = PIP_CARD_WIDTH;
  const H = PIP_CARD_HEIGHT;
  const pad = 28;
  ctx.fillStyle = '#202124';
  ctx.fillRect(0, 0, W, H);

  // Header: title on the left, running time on the right.
  ctx.textBaseline = 'middle';
  ctx.font = `500 28px ${FONT}`;
  ctx.textAlign = 'right';
  ctx.fillStyle = '#9aa0a6';
  const time = formatDuration(state.duration);
  ctx.fillText(time, W - pad, 40);
  const timeWidth = ctx.measureText(time).width;
  ctx.textAlign = 'left';
  ctx.fillStyle = '#ffffff';
  ctx.font = `600 30px ${FONT}`;
  fillTextFit(ctx, state.title, pad, 40, W - pad * 3 - timeWidth);

  // People: one big card, two side by side, or two by two.
  const cells = state.cells.slice(0, 4);
  const top = 78;
  const bottom = H - (state.note ? 66 : 24);
  const cols = cells.length <= 1 ? 1 : 2;
  const rows = cells.length <= 2 ? 1 : 2;
  const gap = 12;
  const cellW = (W - pad * 2 - gap * (cols - 1)) / cols;
  const cellH = (bottom - top - gap * (rows - 1)) / rows;
  cells.forEach((cell, i) => {
    const col = i % cols;
    const row = Math.floor(i / cols);
    drawCell(ctx, cell, pad + col * (cellW + gap), top + row * (cellH + gap), cellW, cellH, cells.length === 1);
  });

  if (state.moreLabel) {
    ctx.font = `600 24px ${FONT}`;
    const w = ctx.measureText(state.moreLabel).width + 28;
    ctx.fillStyle = 'rgba(0, 0, 0, 0.6)';
    roundedRect(ctx, W - pad - w - 10, top + 10, w, 40, 20);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.fillText(state.moreLabel, W - pad - 10 - w / 2, top + 30);
  }

  if (state.note) {
    ctx.font = `500 26px ${FONT}`;
    ctx.fillStyle = '#bdc1c6';
    ctx.textAlign = 'center';
    fillTextFit(ctx, state.note, W / 2, H - 34, W - pad * 2);
  }
}
