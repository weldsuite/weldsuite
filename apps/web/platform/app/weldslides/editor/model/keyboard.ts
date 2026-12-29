/**
 * Keys on the slide: PowerPoint's and Google Slides' shortcuts for text being
 * edited, for the selected elements and for the deck. Typed characters are not
 * handled here (the text input takes them).
 */

import { panCrop } from './crop';
import { NUDGE, NUDGE_BIG, type SlidesController } from './slides-controller';

const IS_MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);

type KeyEvent = KeyboardEvent | React.KeyboardEvent;

/** What a key can ask of the page around the editor. */
export interface KeyHooks {
  present(fromStart: boolean): void;
  /** Tab on the slide moves focus out of the editor when there is nothing to cycle. */
  announce?(message: string): void;
}

/** Ctrl (Cmd on a Mac). */
const mod = (e: KeyEvent) => (IS_MAC ? e.metaKey : e.ctrlKey);
/** The modifier that moves by words: Ctrl (Option on a Mac). */
const wordKey = (e: KeyEvent) => (IS_MAC ? e.altKey : e.ctrlKey);

const ARROWS: Record<string, 'left' | 'right' | 'up' | 'down'> = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' };

/** Handles a key press; true when it was used (the caller then stops the browser acting on it). */
export function handleKey(ctl: SlidesController, e: KeyEvent, hooks: KeyHooks): boolean {
  const native = 'nativeEvent' in e ? e.nativeEvent : e;
  if (native.isComposing) return false;
  const lower = lowerKey(e);
  if (handleDeckKey(ctl, e, hooks)) return true;
  if (ctl.editing) return editingKey(ctl, e, lower);
  if (mod(e) && lower === 'a') {
    ctl.selectAllElements();
    return true;
  }
  if (ctl.readOnly) return navigationKey(ctl, e);
  return elementKey(ctl, e, lower) || navigationKey(ctl, e);
}

const lowerKey = (e: KeyEvent) => (e.key.length === 1 ? e.key.toLowerCase() : e.key);

/** The keys for the whole deck, which work on the slide and in the slide list: presenting, find, the shortcuts list. */
export function handleDeckKey(ctl: SlidesController, e: KeyEvent, hooks: KeyHooks): boolean {
  const key = e.key;
  const lower = lowerKey(e);
  // Deck-wide keys work in a read-only deck as well.
  if (key === 'F5') {
    hooks.present(!e.shiftKey);
    return true;
  }
  if (key === 'PageDown' && !ctl.editing) return step(ctl, 1);
  if (key === 'PageUp' && !ctl.editing) return step(ctl, -1);
  if (mod(e) && lower === 'f') {
    ctl.openFind();
    return true;
  }
  if (mod(e) && lower === 'h') {
    ctl.openFind();
    return true;
  }
  if (mod(e) && lower === '/') {
    ctl.openDialog('shortcuts');
    return true;
  }
  // Saving is automatic; keep the browser's save dialog away.
  return mod(e) && lower === 's';
}

function step(ctl: SlidesController, dir: 1 | -1): boolean {
  ctl.stepSlide(dir);
  return true;
}

/** Keys while text is being edited. */
function editingKey(ctl: SlidesController, e: KeyEvent, lower: string): boolean {
  const move = ARROWS[e.key];
  if (move) {
    if (IS_MAC && e.metaKey && (move === 'left' || move === 'right')) ctl.moveCaret(move === 'left' ? 'lineStart' : 'lineEnd', { extend: e.shiftKey });
    else if (mod(e) && (move === 'up' || move === 'down') && !IS_MAC) ctl.moveCaret(move, { extend: e.shiftKey });
    else ctl.moveCaret(move, { extend: e.shiftKey, word: (move === 'left' || move === 'right') && wordKey(e) });
    return true;
  }
  switch (e.key) {
    case 'Home':
      ctl.moveCaret(mod(e) ? 'start' : 'lineStart', { extend: e.shiftKey });
      return true;
    case 'End':
      ctl.moveCaret(mod(e) ? 'end' : 'lineEnd', { extend: e.shiftKey });
      return true;
    case 'Escape':
      ctl.stopEditing();
      return true;
    case 'Enter':
      if (ctl.readOnly) return true;
      if (mod(e)) {
        ctl.stopEditing();
        return true;
      }
      ctl.enter(e.shiftKey);
      return true;
    case 'Backspace':
      if (!ctl.readOnly) ctl.backspace(wordKey(e));
      return true;
    case 'Delete':
      if (!ctl.readOnly) ctl.deleteForward(wordKey(e));
      return true;
    case 'Tab':
      // In a table Tab walks the cells (the last one adds a row); in a shape it changes the outline level.
      if (ctl.editingCell()) {
        if (!ctl.readOnly) ctl.moveCell(e.shiftKey ? -1 : 1);
        return true;
      }
      if (!ctl.readOnly && !ctl.editing?.story.startsWith('n:')) {
        ctl.changeLevel(e.shiftKey ? -1 : 1);
        return true;
      }
      return false;
    default:
  }
  if (!mod(e)) return false;
  if (lower === 'a') {
    ctl.selectAllText();
    return true;
  }
  if (lower === 'z') {
    if (e.shiftKey) ctl.redo();
    else ctl.undo();
    return true;
  }
  if (lower === 'y') {
    ctl.redo();
    return true;
  }
  if (ctl.readOnly) return false;
  if (lower === 'b') ctl.toggleStyle('bold');
  else if (lower === 'i') ctl.toggleStyle('italic');
  else if (lower === 'u') ctl.toggleStyle('underline');
  else if (lower === 'k') ctl.openDialog('link');
  else if (e.shiftKey && e.code === 'KeyL') ctl.alignText('left');
  else if (e.shiftKey && e.code === 'KeyE') ctl.alignText('center');
  else if (e.shiftKey && e.code === 'KeyR') ctl.alignText('right');
  else if (e.shiftKey && e.code === 'KeyJ') ctl.alignText('justify');
  else return false;
  return true;
}

/** Keys for the selected elements and the deck. */
function elementKey(ctl: SlidesController, e: KeyEvent, lower: string): boolean {
  const move = ARROWS[e.key];
  // Crop mode: the arrows slide the picture under its frame, Enter and Escape leave the mode.
  const cropping = ctl.cropping ? ctl.element(ctl.cropping) : undefined;
  if (cropping) {
    if (e.key === 'Escape' || e.key === 'Enter') {
      ctl.setCropping(null);
      return true;
    }
    if (move) {
      const d = e.shiftKey ? NUDGE_BIG : NUDGE;
      const box = { x: cropping.x, y: cropping.y, w: cropping.w, h: cropping.h, crop: cropping.crop ?? { l: 0, t: 0, r: 0, b: 0 } };
      ctl.setCrop(cropping.id, panCrop(box, move === 'left' ? -d : move === 'right' ? d : 0, move === 'up' ? -d : move === 'down' ? d : 0), { join: true });
      return true;
    }
  }
  if (move && ctl.selected.length) {
    const d = e.shiftKey ? NUDGE_BIG : NUDGE;
    ctl.nudge(move === 'left' ? -d : move === 'right' ? d : 0, move === 'up' ? -d : move === 'down' ? d : 0);
    return true;
  }
  switch (e.key) {
    case 'Delete':
    case 'Backspace':
      if (!ctl.selected.length) return false;
      // Cells selected in a table: Delete empties them; the table itself goes with its element.
      if (ctl.cellRange) ctl.clearTableCells();
      else ctl.deleteSelected();
      return true;
    case 'Enter':
    case 'F2': {
      const el = ctl.single;
      if (el?.type === 'shape') {
        ctl.startEditing(el.id);
        return true;
      }
      if (el?.type === 'table') {
        const range = ctl.cellRange;
        ctl.startEditingCell(el.id, range ? Math.min(range.r1, range.r2) : 0, range ? Math.min(range.c1, range.c2) : 0);
        return true;
      }
      if (el?.type === 'chart') {
        ctl.openDialog('chartData');
        return true;
      }
      return false;
    }
    default:
  }
  if (!mod(e)) return false;
  if (lower === 'z') {
    if (e.shiftKey) ctl.redo();
    else ctl.undo();
  } else if (lower === 'y') ctl.redo();
  else if (lower === 'd') ctl.duplicateSelected();
  else if (lower === 'g') {
    if (e.shiftKey) ctl.ungroup();
    else ctl.group();
  } else if (lower === 'm') ctl.addSlide();
  else if (lower === 'b') ctl.toggleStyle('bold');
  else if (lower === 'i') ctl.toggleStyle('italic');
  else if (lower === 'u') ctl.toggleStyle('underline');
  else if (lower === 'k' && ctl.single) ctl.openDialog('link');
  else if (e.key === ']' || e.key === '[') {
    const forward = e.key === ']';
    ctl.reorder(e.shiftKey ? (forward ? 'front' : 'back') : forward ? 'forward' : 'backward');
  } else return false;
  return true;
}

/** Tab walks the elements of the slide, Escape clears the selection. */
function navigationKey(ctl: SlidesController, e: KeyEvent): boolean {
  if (e.key === 'Escape') {
    if (ctl.find) ctl.closeFind();
    else ctl.clearSelection();
    return true;
  }
  if (e.key !== 'Tab') return false;
  const list = ctl.topLevel().filter((el) => !el.hidden);
  if (!list.length) return false;
  const current = ctl.selected.length === 1 ? list.findIndex((el) => el.id === ctl.selected[0]) : -1;
  const next = current + (e.shiftKey ? -1 : 1);
  // Past the last (or before the first) element Tab leaves the slide, so the keyboard is never trapped.
  if (next < 0 || next >= list.length) {
    if (current < 0 && !e.shiftKey) {
      ctl.select([list[0]!.id]);
      return true;
    }
    return false;
  }
  ctl.select([list[next]!.id]);
  return true;
}
