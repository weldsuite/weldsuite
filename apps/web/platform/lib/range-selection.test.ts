import { describe, expect, it } from 'vitest';
import { idsInRange, shiftClickLabel, withRangeSelected } from './range-selection';

const rows = ['a', 'b', 'c', 'd', 'e'];

describe('idsInRange', () => {
  it('runs from the anchor down to the clicked row', () => {
    expect(idsInRange(rows, 'b', 'd')).toEqual(['b', 'c', 'd']);
  });

  it('runs from the anchor up to the clicked row', () => {
    expect(idsInRange(rows, 'e', 'c')).toEqual(['c', 'd', 'e']);
  });

  it('is the one row when the anchor is the clicked row', () => {
    expect(idsInRange(rows, 'c', 'c')).toEqual(['c']);
  });

  it('has no range without an anchor, or when a row is no longer shown', () => {
    expect(idsInRange(rows, null, 'c')).toBeNull();
    expect(idsInRange(rows, 'x', 'c')).toBeNull();
    expect(idsInRange(rows, 'a', 'x')).toBeNull();
  });
});

describe('withRangeSelected', () => {
  it('ticks every row of the range and keeps the rest', () => {
    expect(withRangeSelected(new Set(['a']), ['c', 'd'], true)).toEqual(new Set(['a', 'c', 'd']));
  });

  it('unticks every row of the range', () => {
    expect(withRangeSelected(new Set(['a', 'b', 'c']), ['b', 'c'], false)).toEqual(new Set(['a']));
  });

  it('returns the same set when nothing changes', () => {
    const selected = new Set(['b', 'c']);
    expect(withRangeSelected(selected, ['b', 'c'], true)).toBe(selected);
  });
});

describe('shiftClickLabel', () => {
  const press = (label: HTMLLabelElement, shiftKey: boolean) => {
    const event = new MouseEvent('mousedown', { shiftKey, bubbles: true, cancelable: true });
    label.dispatchEvent(event);
    return event.defaultPrevented;
  };

  it('keeps a Shift-click on the label from selecting text, until the row goes', () => {
    const label = document.createElement('label');
    const letGo = shiftClickLabel(label);
    expect(press(label, true)).toBe(true);
    expect(press(label, false)).toBe(false);
    letGo?.();
    expect(press(label, true)).toBe(false);
  });
});
