import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { useTrialReturn } from './use-trial-return';

function openAt(url: string) {
  window.history.replaceState({}, '', url);
}

describe('useTrialReturn', () => {
  afterEach(() => openAt('/'));

  it('picks up a plan-billing checkout and leaves the URL to the billing page', () => {
    openAt('/settings/billing?checkout=bpy_abc123');
    const { result } = renderHook(() => useTrialReturn());

    expect(result.current.checkoutId).toBe('bpy_abc123');
    expect(window.location.search).toBe('?checkout=bpy_abc123');
  });

  it('ignores a credit top-up and a page without a checkout', () => {
    openAt('/settings/billing?checkout=ctp_abc123');
    expect(renderHook(() => useTrialReturn()).result.current.checkoutId).toBeNull();

    openAt('/weldcrm');
    expect(renderHook(() => useTrialReturn()).result.current.trialReturn).toBeNull();
  });

  it('stops waiting on dismiss without touching the URL', () => {
    openAt('/settings/billing?checkout=bpy_abc123');
    const { result } = renderHook(() => useTrialReturn());

    act(() => result.current.dismiss());

    expect(result.current.checkoutId).toBeNull();
    expect(window.location.search).toBe('?checkout=bpy_abc123');
  });

  it('drops the failed checkout from the URL when the person tries again', () => {
    openAt('/settings/billing?tab=plan&checkout=bpy_abc123');
    const { result } = renderHook(() => useTrialReturn());

    act(() => result.current.clear());

    expect(result.current.checkoutId).toBeNull();
    expect(window.location.search).toBe('?tab=plan');
  });
});
