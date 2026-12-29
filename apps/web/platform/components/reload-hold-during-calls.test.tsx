/**
 * A new frontend version does not reload the page while a WeldChat call, a
 * WeldMeet meeting or a phone call is live; it reloads once the call ends.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render } from '@testing-library/react';

vi.mock('@/lib/i18n/provider', () => ({
  useI18n: () => ({
    t: {
      common: {
        appUpdate: {
          title: 'WeldSuite has been updated',
          reloadAfterCall: 'The page reloads to the new version when your call ends.',
          saveThenReload: 'Save your work, then reload.',
          reloadNow: 'Reload now',
        },
        offline: { title: "You're offline", description: 'Everything stays on this page.' },
      },
    },
  }),
}));

const toastInfo = vi.fn();
const toastWarning = vi.fn();
const toastDismiss = vi.fn();
vi.mock('sonner', () => ({
  toast: {
    info: (...args: unknown[]) => toastInfo(...args),
    warning: (...args: unknown[]) => toastWarning(...args),
    dismiss: (...args: unknown[]) => toastDismiss(...args),
  },
}));

let phoneStatus: string | undefined;
vi.mock('@/contexts/call-context', () => ({
  useCallSafe: () => (phoneStatus ? { callState: { status: phoneStatus } } : null),
}));

import { ReloadHoldDuringCalls } from './reload-hold-during-calls';
import { ActiveCallProvider, useRegisterActiveCall } from '@/contexts/active-call-context';
import { HELD_RELOAD_GRACE_MS, OFFLINE_RECHECK_MS, noteStaleChunk, reloadForStaleChunk } from '@/lib/chunk-reload';

function LiveChatCall({ live }: Readonly<{ live: boolean }>) {
  useRegisterActiveCall('chat', live ? { id: 'call_1', label: 'the call', leave: async () => undefined } : null);
  return null;
}

function Shell({ chatLive }: Readonly<{ chatLive: boolean }>) {
  return (
    <ActiveCallProvider>
      <ReloadHoldDuringCalls />
      <LiveChatCall live={chatLive} />
    </ActiveCallProvider>
  );
}

const originalLocation = window.location;
let reload: ReturnType<typeof vi.fn>;
let serverAnswers = true;

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers();
  sessionStorage.clear();
  phoneStatus = undefined;
  serverAnswers = true;
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => {
      if (!serverAnswers) throw new TypeError('Failed to fetch');
      return new Response(null, { status: 200 });
    }),
  );
  reload = vi.fn();
  Object.defineProperty(window, 'location', { configurable: true, value: { ...originalLocation, reload } });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  Object.defineProperty(window, 'location', { configurable: true, value: originalLocation });
});

describe('ReloadHoldDuringCalls', () => {
  it('holds the update reload during a chat call and runs it once the call ends', async () => {
    const view = render(<Shell chatLive />);

    let outcome: string | undefined;
    await act(async () => {
      outcome = await reloadForStaleChunk();
    });
    expect(outcome).toBe('deferred');
    expect(reload).not.toHaveBeenCalled();
    expect(toastInfo).toHaveBeenCalledTimes(1);
    expect(toastInfo).toHaveBeenCalledWith(
      'WeldSuite has been updated',
      expect.objectContaining({ description: 'The page reloads to the new version when your call ends.' }),
    );

    view.rerender(<Shell chatLive={false} />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(HELD_RELOAD_GRACE_MS);
    });
    expect(reload).toHaveBeenCalledTimes(1);
    view.unmount();
  });

  it('holds it during a phone call too', async () => {
    phoneStatus = 'connected';
    const view = render(<Shell chatLive={false} />);
    expect(await reloadForStaleChunk()).toBe('deferred');
    view.unmount();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(HELD_RELOAD_GRACE_MS);
    });
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('reloads a page that cannot be shown right away when no call is live', async () => {
    const view = render(<Shell chatLive={false} />);
    expect(await reloadForStaleChunk()).toBe('reloading');
    expect(reload).toHaveBeenCalledTimes(1);
    expect(toastInfo).not.toHaveBeenCalled();
    view.unmount();
  });

  it('says so while there is no connection, and stops once it is back', async () => {
    serverAnswers = false;
    const view = render(<Shell chatLive={false} />);
    await act(async () => {
      await noteStaleChunk();
    });
    expect(toastWarning).toHaveBeenCalledWith("You're offline", expect.objectContaining({ duration: Infinity }));
    expect(reload).not.toHaveBeenCalled();

    serverAnswers = true;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(OFFLINE_RECHECK_MS);
    });
    expect(toastDismiss).toHaveBeenCalledWith('app-offline');
    view.unmount();
  });

  // Last: an update that is ready stays ready until the page reloads.
  it('offers a reload instead of reloading when an update is ready, but not during a call', async () => {
    const view = render(<Shell chatLive />);
    await act(async () => {
      await noteStaleChunk();
    });
    expect(toastInfo).not.toHaveBeenCalled();

    view.rerender(<Shell chatLive={false} />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(HELD_RELOAD_GRACE_MS * 2);
    });
    expect(toastInfo).toHaveBeenCalledWith(
      'WeldSuite has been updated',
      expect.objectContaining({ description: 'Save your work, then reload.', action: expect.objectContaining({ label: 'Reload now' }) }),
    );
    expect(reload).not.toHaveBeenCalled();
    view.unmount();
  });
});
