import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { releaseLeaveCallGuards } from '@weldsuite/weldmeet-ui/hooks/use-leave-call-guard';
import { setRuntimeConfig } from '@/lib/runtime-config';

const dial = vi.fn();
const call = {
  isDialerOpen: true,
  setIsDialerOpen: vi.fn(),
  callState: null as Record<string, unknown> | null,
  endCall: vi.fn(),
  dismissCall: vi.fn(),
  toggleMute: vi.fn(),
  toggleHold: vi.fn(),
  sendDigits: vi.fn(),
  isMinimized: false,
  setIsMinimized: vi.fn(),
  phoneNumbers: [] as Array<{
    id: string;
    phoneNumber: string;
    provider?: string;
    isDefault?: boolean;
    enableRecording?: boolean;
  }>,
  voipConfigured: true,
  initializeVoip: vi.fn(),
  resetVoip: vi.fn(),
  isVoipReady: true,
  voipConnection: 'connected',
  voipCredential: null,
  initialDialerNumber: '',
  setInitialDialerNumber: vi.fn(),
};

vi.mock('@/contexts/call-context', () => ({ useCall: () => call }));
vi.mock('@/contexts/compose-context', () => ({ useComposeSafe: () => null }));
vi.mock('@/contexts/mobile-nav-context', () => ({ useMobileNavOptional: () => null }));
vi.mock('@/hooks/queries', () => ({ useFetchVoiceToken: () => ({ mutateAsync: vi.fn() }) }));
vi.mock('@weldsuite/i18n/client', () => ({ useTranslations: () => (key: string) => key }));
vi.mock('@/lib/router', () => ({ usePathname: () => '/w/acme/weldcrm', useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@/components/welddesk/phone/desk-call-details', () => ({ DeskCallDetails: () => null }));
vi.mock('@/components/welddesk/phone/call-translation/desk-call-translation', () => ({
  DeskCallTranslation: () => null,
}));
vi.mock('./call-dialing', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./call-dialing')>()),
  usePlaceCall: () => ({ isDialing: false, dial }),
  useVoipInitialization: () => ({ isInitializing: false, initError: null, resetInitialization: vi.fn() }),
}));

import { GlobalCallPanel } from './global-call-panel';

const RECORD = 'sweep.weldcrm.globalCallPanel.recordCall';
const recordSwitch = () => screen.getByRole('switch', { name: RECORD });
const callButton = () => screen.getByRole('button', { name: 'sweep.weldcrm.globalCallPanel.call' });

function dialFrom(provider: string, enableRecording?: boolean) {
  call.phoneNumbers = [{ id: 'vpn_1', phoneNumber: '+31201234567', provider, isDefault: true, enableRecording }];
  render(<GlobalCallPanel />);
  fireEvent.change(screen.getByPlaceholderText('+31 6 1234 5678'), { target: { value: '+31612345678' } });
}

describe('GlobalCallPanel recording switch', () => {
  beforeEach(() => {
    dial.mockReset();
  });
  afterEach(() => setRuntimeConfig(null));

  // Recording needs a reason and, in many countries, telling the other side:
  // the switch starts off, and a call is recorded only once it is turned on.
  it('offers recording for a Telnyx number, off until the caller turns it on', () => {
    dialFrom('telnyx');
    expect(recordSwitch()).not.toBeChecked();

    fireEvent.click(callButton());
    expect(dial).toHaveBeenCalledWith(expect.objectContaining({ fromNumber: '+31201234567', enableRecording: false }));
  });

  it('asks for a recording once the caller turns the switch on', () => {
    dialFrom('telnyx');
    fireEvent.click(recordSwitch());
    expect(recordSwitch()).toBeChecked();

    fireEvent.click(callButton());
    expect(dial).toHaveBeenCalledWith(expect.objectContaining({ fromNumber: '+31201234567', enableRecording: true }));
  });

  it('has no recording switch for a number on LiveKit, and asks for none', () => {
    dialFrom('didww');
    expect(screen.queryByText(RECORD)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'sweep.weldcrm.globalCallPanel.call' }));
    expect(dial).toHaveBeenCalledWith(expect.objectContaining({ fromNumber: '+31201234567', enableRecording: false }));
  });

  it('offers recording for a LiveKit number that records, where the server records calls', () => {
    setRuntimeConfig({ backend: 'rust', modules: ['core', 'call'], unavailableFeatures: [] } as never);
    dialFrom('didww', true);
    expect(recordSwitch()).not.toBeChecked();

    fireEvent.click(recordSwitch());
    fireEvent.click(callButton());
    expect(dial).toHaveBeenCalledWith(expect.objectContaining({ fromNumber: '+31201234567', enableRecording: true }));
  });

  it('has no recording switch for a LiveKit number that records where the server records nothing', () => {
    setRuntimeConfig({ backend: 'rust', modules: ['core', 'call'], unavailableFeatures: ['call-recording'] } as never);
    dialFrom('didww', true);
    expect(screen.queryByText(RECORD)).not.toBeInTheDocument();
  });
});

describe('GlobalCallPanel during a call', () => {
  afterEach(() => {
    call.callState = null;
  });

  /** Whether the browser would ask "Leave site?" before the page goes now. */
  function wouldAskBeforeLeaving(): boolean {
    const event = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  }

  it('asks before the page leaves, until signing out takes the prompt down', () => {
    call.callState = {
      status: 'connected',
      direction: 'outbound',
      toNumber: '+31612345678',
      fromNumber: '+31201234567',
      duration: 0,
      isRecording: false,
      isMuted: false,
      isOnHold: false,
    };
    render(<GlobalCallPanel />);
    expect(wouldAskBeforeLeaving()).toBe(true);

    // What sign-out does first, before the call has re-rendered as ended.
    releaseLeaveCallGuards();
    expect(wouldAskBeforeLeaving()).toBe(false);
  });
});
