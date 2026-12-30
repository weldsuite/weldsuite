/**
 * The incoming-call card: caller details from the realtime event next to the
 * SDK's ring, Accept and Decline, the ring sound, and the dismissal on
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

interface Ring {
  id: string;
  fromNumber: string;
  callerName: string | null;
  receivedAt: Date;
}
const call = vi.hoisted(() => ({
  incomingCall: null as Ring | null,
  acceptIncomingCall: vi.fn(),
  declineIncomingCall: vi.fn(),
  acceptLiveKitIncomingCall: vi.fn(),
  declineLiveKitIncomingCall: vi.fn(),
}));
vi.mock('@/contexts/call-context', () => ({ useCallSafe: () => call }));

import { DeskIncomingCallCard, pairIncoming } from './desk-incoming-call-card';
import { deskPhoneEndedAtom, deskPhoneIncomingAtom, type DeskPhoneIncoming } from './desk-phone-state';

const store = getDefaultStore();

function ringing(overrides: Partial<Ring> = {}): Ring {
  return { id: 'telnyx_1', fromNumber: '+31612345678', callerName: null, receivedAt: new Date(), ...overrides };
}

function incoming(overrides: Partial<DeskPhoneIncoming> = {}): DeskPhoneIncoming {
  return {
    callId: 'call_1',
    conversationId: 'dconv_1',
    fromNumber: '+31612345678',
    callerName: 'Ann Caller',
    customerName: 'Acme BV',
    departmentId: 'team_1',
    waitingSince: new Date(Date.now() - 65_000).toISOString(),
    engine: 'telnyx',
    receivedAt: Date.now(),
    ...overrides,
  };
}

beforeEach(() => {
  call.incomingCall = null;
  call.acceptIncomingCall.mockReset();
  call.declineIncomingCall.mockReset();
  call.acceptLiveKitIncomingCall.mockReset();
  call.declineLiveKitIncomingCall.mockReset();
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

describe('pairIncoming', () => {
  it('pairs an event with the ring it arrived with, not with an old one', () => {
    const ring = { receivedAt: new Date() };
    expect(pairIncoming(ring, incoming())).not.toBeNull();
    expect(pairIncoming(ring, incoming({ receivedAt: Date.now() - 10 * 60_000 }))).toBeNull();
    expect(pairIncoming(null, incoming())).toBeNull();
    expect(pairIncoming(ring, null)).toBeNull();
  });
});

describe('DeskIncomingCallCard', () => {
  it('shows nothing while nothing rings', () => {
    const { container } = render(<DeskIncomingCallCard />);
    expect(container).toBeEmptyDOMElement();
  });

  it('shows who is calling from the realtime event, with the wait so far, and rings', () => {
    call.incomingCall = ringing();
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

  it('shows the SDK caller id until the event arrives', () => {
    call.incomingCall = ringing({ callerName: 'Remote Name' });
    render(<DeskIncomingCallCard />);
    expect(screen.getByTestId('desk-incoming-call-name')).toHaveTextContent('Remote Name');
    expect(screen.queryByTestId('desk-incoming-call-waited')).toBeNull();

    act(() => {
      store.set(deskPhoneIncomingAtom, incoming());
    });
    expect(screen.getByTestId('desk-incoming-call-name')).toHaveTextContent('Ann Caller');
  });

  it('keeps the ringtone going every few seconds and stops it when the ring ends', () => {
    vi.useFakeTimers();
    call.incomingCall = ringing();
    const { rerender } = render(<DeskIncomingCallCard />);
    expect(ringSound).toHaveBeenCalledTimes(1);
    act(() => {
      vi.advanceTimersByTime(5300);
    });
    expect(ringSound).toHaveBeenCalledTimes(3);

    call.incomingCall = null;
    rerender(<DeskIncomingCallCard />);
    act(() => {
      vi.advanceTimersByTime(10_000);
    });
    expect(ringSound).toHaveBeenCalledTimes(3);
  });

  it('accepts with what is known about the caller', async () => {
    call.incomingCall = ringing();
    call.acceptIncomingCall.mockResolvedValue({ success: true });
    store.set(deskPhoneIncomingAtom, incoming());
    render(<DeskIncomingCallCard />);

    await act(async () => {
      fireEvent.click(screen.getByTestId('desk-incoming-call-accept'));
    });
    expect(call.acceptIncomingCall).toHaveBeenCalledWith(
      expect.objectContaining({ callId: 'call_1', conversationId: 'dconv_1', customerName: 'Acme BV', departmentId: 'team_1' }),
    );
    expect(store.get(deskPhoneIncomingAtom)).toBeNull();
  });

  it('says why a call could not be answered', async () => {
    call.incomingCall = ringing();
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
    call.incomingCall = ringing();
    call.acceptIncomingCall.mockResolvedValue({ success: false, error });
    render(<DeskIncomingCallCard />);
    await act(async () => {
      fireEvent.click(screen.getByTestId('desk-incoming-call-accept'));
    });
    expect(toastError).toHaveBeenCalledWith(text);
  });

  it('declines', () => {
    call.incomingCall = ringing();
    render(<DeskIncomingCallCard />);
    fireEvent.click(screen.getByTestId('desk-incoming-call-decline'));
    expect(call.declineIncomingCall).toHaveBeenCalledTimes(1);
  });

  it('warns when the microphone is blocked', () => {
    mic.permission = 'denied';
    call.incomingCall = ringing();
    render(<DeskIncomingCallCard />);
    expect(screen.getByText(/microphone is blocked/i)).toBeInTheDocument();
  });

  it('is dismissed on phone.ended, with the reason for a moment', () => {
    vi.useFakeTimers();
    call.incomingCall = ringing();
    store.set(deskPhoneIncomingAtom, incoming());
    const { rerender } = render(<DeskIncomingCallCard />);
    expect(screen.getByTestId('desk-incoming-call')).toBeInTheDocument();

    act(() => {
      store.set(deskPhoneEndedAtom, { callId: 'call_1', reason: 'answered_elsewhere', at: Date.now() });
    });
    expect(call.declineIncomingCall).toHaveBeenCalledTimes(1);

    // The SDK's ring goes away with the hang-up.
    call.incomingCall = null;
    rerender(<DeskIncomingCallCard />);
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
  ] as const)('words the %s reason', (reason, text) => {
    call.incomingCall = ringing();
    store.set(deskPhoneIncomingAtom, incoming());
    const { rerender } = render(<DeskIncomingCallCard />);
    act(() => {
      store.set(deskPhoneEndedAtom, { callId: 'call_1', reason, at: Date.now() });
    });
    call.incomingCall = null;
    rerender(<DeskIncomingCallCard />);
    expect(screen.getByTestId('desk-incoming-call-ended')).toHaveTextContent(text);
  });

  it.each([['declined', 'You declined the call']] as const)('words the %s reason', (reason, text) => {
    store.set(deskPhoneIncomingAtom, incoming({ engine: 'livekit' }));
    render(<DeskIncomingCallCard />);
    act(() => {
      store.set(deskPhoneEndedAtom, { callId: 'call_1', reason, at: Date.now() });
    });
    expect(screen.getByTestId('desk-incoming-call-ended')).toHaveTextContent(text);
  });

  describe('a call on a carrier number (LiveKit)', () => {
    it('rings from the realtime event alone, with no SDK ring', () => {
      store.set(deskPhoneIncomingAtom, incoming({ engine: 'livekit' }));
      render(<DeskIncomingCallCard />);
      expect(screen.getByTestId('desk-incoming-call-name')).toHaveTextContent('Ann Caller');
      expect(ringSound).toHaveBeenCalled();
    });

    it('answers through the server with the caller details, and clears the ring', async () => {
      call.acceptLiveKitIncomingCall.mockResolvedValue({ success: true });
      store.set(deskPhoneIncomingAtom, incoming({ engine: 'livekit' }));
      render(<DeskIncomingCallCard />);
      await act(async () => {
        fireEvent.click(screen.getByTestId('desk-incoming-call-accept'));
      });
      expect(call.acceptLiveKitIncomingCall).toHaveBeenCalledWith(
        expect.objectContaining({ callId: 'call_1', fromNumber: '+31612345678', customerName: 'Acme BV' }),
      );
      expect(call.acceptIncomingCall).not.toHaveBeenCalled();
      expect(store.get(deskPhoneIncomingAtom)).toBeNull();
    });

    it('marks the call as answered in this tab, and unmarks it when that fails', async () => {
      let answer: (result: { success: boolean; error?: string }) => void = () => {};
      call.acceptLiveKitIncomingCall.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
      store.set(deskPhoneIncomingAtom, incoming({ engine: 'livekit' }));
      render(<DeskIncomingCallCard />);
      fireEvent.click(screen.getByTestId('desk-incoming-call-accept'));
      expect(store.get(deskPhoneIncomingAtom)?.answering).toBe(true);
      await act(async () => answer({ success: false, error: 'failed' }));
      expect(store.get(deskPhoneIncomingAtom)?.answering).toBe(false);
    });

    it('says a colleague took it and drops the ring', async () => {
      call.acceptLiveKitIncomingCall.mockResolvedValue({ success: false, error: 'answered_elsewhere' });
      store.set(deskPhoneIncomingAtom, incoming({ engine: 'livekit' }));
      render(<DeskIncomingCallCard />);
      await act(async () => {
        fireEvent.click(screen.getByTestId('desk-incoming-call-accept'));
      });
      expect(toastError).toHaveBeenCalledWith('Answered by a colleague');
      expect(store.get(deskPhoneIncomingAtom)).toBeNull();
    });

    it('declines through the server', () => {
      store.set(deskPhoneIncomingAtom, incoming({ engine: 'livekit' }));
      render(<DeskIncomingCallCard />);
      fireEvent.click(screen.getByTestId('desk-incoming-call-decline'));
      expect(call.declineLiveKitIncomingCall).toHaveBeenCalledWith('call_1');
      expect(call.declineIncomingCall).not.toHaveBeenCalled();
      expect(store.get(deskPhoneIncomingAtom)).toBeNull();
    });

    it('does not hang up an SDK call when it ends', () => {
      store.set(deskPhoneIncomingAtom, incoming({ engine: 'livekit' }));
      render(<DeskIncomingCallCard />);
      act(() => {
        store.set(deskPhoneEndedAtom, { callId: 'call_1', reason: 'caller_hung_up', at: Date.now() });
      });
      expect(call.declineIncomingCall).not.toHaveBeenCalled();
    });
  });

  it('ignores phone.ended for another call', () => {
    call.incomingCall = ringing();
    store.set(deskPhoneIncomingAtom, incoming());
    render(<DeskIncomingCallCard />);
    act(() => {
      store.set(deskPhoneEndedAtom, { callId: 'call_other', reason: 'caller_hung_up', at: Date.now() });
    });
    expect(call.declineIncomingCall).not.toHaveBeenCalled();
    expect(screen.getByTestId('desk-incoming-call')).toBeInTheDocument();
  });
});
