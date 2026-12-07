import { afterEach, describe, expect, it } from 'vitest';

import { createInitialState, getStateValue, setStateValue } from './state';

afterEach(() => {
  // Only reached if a test below fails: keep the pollution out of the other tests.
  delete (Object.prototype as Record<string, unknown>).polluted;
});

describe('setStateValue', () => {
  it('sets a nested value without touching the original state', () => {
    const state = createInitialState();
    const next = setStateValue(state, 'widget.isOpen', true);

    expect(next.widget.isOpen).toBe(true);
    expect(state.widget.isOpen).toBe(false);
  });

  it('creates the objects a path walks through', () => {
    const next = setStateValue(createInitialState(), 'custom.section.flag', 'on');

    expect(getStateValue(next, 'custom.section.flag')).toBe('on');
  });

  it('merges into an object when asked to', () => {
    const state = setStateValue(createInitialState(), 'custom', { a: 1 });
    const next = setStateValue(state, 'custom', { b: 2 }, true);

    expect(getStateValue(next, 'custom')).toEqual({ a: 1, b: 2 });
  });

  it.each([
    '__proto__.polluted',
    'constructor.prototype.polluted',
    'widget.__proto__.polluted',
    'widget.constructor.prototype.polluted',
  ])('leaves Object.prototype alone for %s', (path) => {
    const state = createInitialState();

    expect(setStateValue(state, path, true)).toBe(state);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it.each(['widget.__proto__', 'widget.constructor', 'widget.prototype'])(
    'refuses %s as the key to write',
    (path) => {
      const state = createInitialState();

      expect(setStateValue(state, path, { polluted: true })).toBe(state);
    }
  );
});

describe('getStateValue', () => {
  it('reads a nested value', () => {
    expect(getStateValue(createInitialState(), 'widget.isOpen')).toBe(false);
  });

  it.each(['__proto__', 'constructor', 'widget.toString', 'widget.constructor'])(
    'never resolves %s into a prototype',
    (path) => {
      expect(getStateValue(createInitialState(), path)).toBeUndefined();
    }
  );
});
