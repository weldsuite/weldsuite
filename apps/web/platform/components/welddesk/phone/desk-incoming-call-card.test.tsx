/**
 * The incoming-call card: caller details from the realtime event, Accept and Decline, the ring sound, and the dismissal on
 * `phone.ended` with the reason.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { getDefaultStore } from 'jotai';

vi.mock('@/lib/i18n', async () => {
  const { en: english } = await import('@weldsuite/i18n/locales/en');
  return { getTranslations: (ns: keyof typeof english) => english[ns] };
});
vi.mock('@weldsuite/permissions/react', () => ({ useCan: () => true }));
vi.mock('@/hooks/use-is-app-installed', () => ({ useIsAppInstalled: () => true }));
vi.mock('@/hooks/queries/use-desk-routing-queries', () => ({
  useDeskTeams: () => ({ data: [{ id: 'team_1', name: 'Billing' }] }),
}));
vi.mock('@/app/welddesk/inbox/sla-badge', () => ({ useNow: () => Date.now() }));

const notify = vi.hoisted(() => vi.fn());
vi.mock('@/lib/desktop-notifications', () => ({ showOsNotification: notify }));
const ringSound = vi.hoisted(() => vi.fn());
vi.mock('@/lib/utils/notification-sound', () => ({ playIncomingRingSound: ringSound }));
const toastError = vi.hoisted(() => vi.fn());
vi.mock('sonner', () => ({ toast: { error: toastError } }));

const mic = vi.hoisted(() => ({ permission: 'granted' as string }));
vi.mock('./use-microphone-permission', () => ({
  useMicrophonePermission: () => ({ permission: mic.permission, request: vi.fn() }),
}));

const call = vi.hoisted(() => ({ acceptIncomingCall: vi.fn(), declineIncomingCall: vi.fn() }));
vi.mock('@/contexts/call-context', () => ({ useCallSafe: () => call }));

import { DeskIncomingCallCard } from './desk-incoming-call-card';
import { deskPhoneEndedAtom, deskPhoneIncomingAtom, type DeskPhoneIncoming } from './desk-phone-state';

const store = getDefaultStore();

function incoming(overrides: Partial<DeskPhoneIncoming> = {}): DeskPhoneIncoming {
  return {
    callId: 'call_1',
    conversationId: 'dconv_1',
    fromNumber: '+31612345678',
    callerName: 'Ann Caller',
    customerName: 'Acme BV',
    departmentId: 'team_1',
    waitingSince: new Date(Date.now() - 65_000).toISOString(),
    receivedAt: Date.now(),
    ...overrides,
  };
}

beforeEach(() => {
  call.acceptIncomingCall.mockReset();
  call.declineIncomingCall.mockReset();
  notify.mockReset();
  ringSound.mockReset();
  toastError.mockReset();
  mic.permission = 'granted';
  store.set(deskPhoneIncomingAtom, null);
  store.set(deskPhoneEndedAtom, null);
});

afterEach(() => {
  vi.useRealTimers();
});

describe('DeskIncomingCallCard', () => {
  it('shows nothing while nothing rings', () => {
    const { container } = render(<DeskIncomingCallCard />);
    expect(container).toBeEmptyDOMElement();
  });

  it('shows who is calling from the realtime event, with the wait so far, and rings', () => {
    store.set(deskPhoneIncomingAtom, incoming());
    render(<DeskIncomingCallCard />);

    expect(screen.getByTestId('desk-incoming-call-name')).toHaveTextContent('Ann Caller');
    expect(screen.getByTestId('desk-incoming-call-customer')).toHaveTextContent('Acme BV');
    expect(screen.getByTestId('desk-incoming-call-number')).toHaveTextContent('+31612345678');
    expect(screen.getByTestId('desk-incoming-call-team')).toHaveTextContent('Billing');
    expect(screen.getByTestId('desk-incoming-call-waited')).toHaveTextContent('Waiting for 1:0');
    expect(ringSound).toHaveBeenCalled();
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ tag: 'desk-phone-incoming' }));
  });

  it('keeps the ringtone going every few seconds and stops it when the ring ends', () => {
    vi.useFakeTimers();
    store.set(deskPhoneIncomingAtom, incoming());
    render(<DeskIncomingCallCard />);
    expect(ringSound).toHaveBeenCalledTimes(1);
    act(() => {
      vi.advanceTimersByTime(5300);
    });
    expect(ringSound).toHaveBeenCalledTimes(3);

    act(() => store.set(deskPhoneIncomingAtom, null));
    act(() => {
      vi.advanceTimersByTime(10_000);
    });
    expect(ringSound).toHaveBeenCalledTimes(3);
  });

  it('says why a call could not be answered', async () => {
    store.set(deskPhoneIncomingAtom, incoming());
    call.acceptIncomingCall.mockResolvedValue({ success: false, error: 'microphone_denied' });
    render(<DeskIncomingCallCard />);
    await act(async () => {
      fireEvent.click(screen.getByTestId('desk-incoming-call-accept'));
    });
    expect(toastError).toHaveBeenCalledWith(expect.stringMatching(/microphone access is denied/i));
  });

  it.each([
    ['not_ringing', 'The call is no longer ringing.'],
    ['microphone_unavailable', 'No microphone is available, or another app is using it.'],
    ['answer_failed', 'Could not answer the call.'],
    [undefined, 'Could not answer the call.'],
  ] as const)('words the %s failure from the translations, not from the context', async (error, text) => {
    store.set(deskPhoneIncomingAtom, incoming());
    call.acceptIncomingCall.mockResolvedValue({ success: false, error });
    render(<DeskIncomingCallCard />);
    await act(async () => {
      fireEvent.click(screen.getByTestId('desk-incoming-call-accept'));
    });
    expect(toastError).toHaveBeenCalledWith(text);
  });

  it('warns when the microphone is blocked', () => {
    mic.permission = 'denied';
    store.set(deskPhoneIncomingAtom, incoming());
    render(<DeskIncomingCallCard />);
    expect(screen.getByText(/microphone is blocked/i)).toBeInTheDocument();
  });

  it('is dismissed on phone.ended, with the reason for a moment', () => {
    vi.useFakeTimers();
    store.set(deskPhoneIncomingAtom, incoming());
    render(<DeskIncomingCallCard />);
    expect(screen.getByTestId('desk-incoming-call')).toBeInTheDocument();

    act(() => {
      store.set(deskPhoneEndedAtom, { callId: 'call_1', reason: 'answered_elsewhere', at: Date.now() });
    });
    expect(call.declineIncomingCall).not.toHaveBeenCalled();
    expect(screen.queryByTestId('desk-incoming-call')).toBeNull();
    expect(screen.getByTestId('desk-incoming-call-ended')).toHaveTextContent('Answered by a colleague');

    act(() => {
      vi.advanceTimersByTime(4100);
    });
    expect(screen.queryByTestId('desk-incoming-call-ended')).toBeNull();
  });

  it.each([
    ['caller_hung_up', 'The caller hung up'],
    ['timeout', 'The call was not answered in time'],
    ['declined', 'You declined the call'],
  ] as const)('words the %s reason', (reason, text) => {
    store.set(deskPhoneIncomingAtom, incoming());
    render(<DeskIncomingCallCard />);
    act(() => {
      store.set(deskPhoneEndedAtom, { callId: 'call_1', reason, at: Date.now() });
    });
    expect(screen.getByTestId('desk-incoming-call-ended')).toHaveTextContent(text);
  });

  it('answers through the server with the caller details, and clears the ring', async () => {
    call.acceptIncomingCall.mockResolvedValue({ success: true });
    store.set(deskPhoneIncomingAtom, incoming());
    render(<DeskIncomingCallCard />);
    await act(async () => {
      fireEvent.click(screen.getByTestId('desk-incoming-call-accept'));
    });
    expect(call.acceptIncomingCall).toHaveBeenCalledWith(
      expect.objectContaining({ callId: 'call_1', fromNumber: '+31612345678', customerName: 'Acme BV' }),
    );
    expect(store.get(deskPhoneIncomingAtom)).toBeNull();
  });

  it('marks the call as answered in this tab, and unmarks it when that fails', async () => {
    let answer: (result: { success: boolean; error?: string }) => void = () => {};
    call.acceptIncomingCall.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    store.set(deskPhoneIncomingAtom, incoming());
    render(<DeskIncomingCallCard />);
    fireEvent.click(screen.getByTestId('desk-incoming-call-accept'));
    expect(store.get(deskPhoneIncomingAtom)?.answering).toBe(true);
    await act(async () => answer({ success: false, error: 'failed' }));
    expect(store.get(deskPhoneIncomingAtom)?.answering).toBe(false);
  });

  it('says a colleague took it and drops the ring', async () => {
    call.acceptIncomingCall.mockResolvedValue({ success: false, error: 'answered_elsewhere' });
    store.set(deskPhoneIncomingAtom, incoming());
    render(<DeskIncomingCallCard />);
    await act(async () => {
      fireEvent.click(screen.getByTestId('desk-incoming-call-accept'));
    });
    expect(toastError).toHaveBeenCalledWith('Answered by a colleague');
    expect(store.get(deskPhoneIncomingAtom)).toBeNull();
  });

  it('declines through the server', () => {
    store.set(deskPhoneIncomingAtom, incoming());
    render(<DeskIncomingCallCard />);
    fireEvent.click(screen.getByTestId('desk-incoming-call-decline'));
    expect(call.declineIncomingCall).toHaveBeenCalledWith('call_1');
    expect(store.get(deskPhoneIncomingAtom)).toBeNull();
  });

  it('ignores phone.ended for another call', () => {
    store.set(deskPhoneIncomingAtom, incoming());
    render(<DeskIncomingCallCard />);
    act(() => {
      store.set(deskPhoneEndedAtom, { callId: 'call_other', reason: 'caller_hung_up', at: Date.now() });
    });
    expect(call.declineIncomingCall).not.toHaveBeenCalled();
    expect(screen.getByTestId('desk-incoming-call')).toBeInTheDocument();
  });
});
