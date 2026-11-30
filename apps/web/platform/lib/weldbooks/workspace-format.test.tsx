import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { emitWorkspaceFormat, setWorkspaceFormat, useWorkspaceFormat } from './workspace-format';

afterEach(() => {
  setWorkspaceFormat({});
  emitWorkspaceFormat();
});

describe('useWorkspaceFormat', () => {
  it('re-renders subscribers, without a remount, once a change is emitted', () => {
    const { result } = renderHook(() => useWorkspaceFormat());
    expect(result.current.moneyLocale).toBeUndefined();

    act(() => {
      setWorkspaceFormat({ moneyLocale: 'nl-NL', dateLocale: 'en-NL' });
      emitWorkspaceFormat();
    });

    expect(result.current.moneyLocale).toBe('nl-NL');
  });

  it('does not notify when the values are unchanged', () => {
    setWorkspaceFormat({ moneyLocale: 'nl-NL' });
    emitWorkspaceFormat();
    let renders = 0;
    renderHook(() => {
      renders += 1;
      return useWorkspaceFormat();
    });
    const before = renders;
    act(() => {
      setWorkspaceFormat({ moneyLocale: 'nl-NL' });
      emitWorkspaceFormat();
    });
    expect(renders).toBe(before);
  });
});
