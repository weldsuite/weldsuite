import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { setRuntimeConfig } from '@/lib/runtime-config';

const dial = vi.fn();
const call = {
  isDialerOpen: true,
  setIsDialerOpen: vi.fn(),
  callState: null,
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

  it('offers recording for a Telnyx number and asks for it', () => {
    dialFrom('telnyx');
    expect(screen.getByText(RECORD)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'sweep.weldcrm.globalCallPanel.call' }));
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
    expect(screen.getByText(RECORD)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'sweep.weldcrm.globalCallPanel.call' }));
    expect(dial).toHaveBeenCalledWith(expect.objectContaining({ fromNumber: '+31201234567', enableRecording: true }));
  });

  it('has no recording switch for a LiveKit number that records where the server records nothing', () => {
    setRuntimeConfig({ backend: 'rust', modules: ['core', 'call'], unavailableFeatures: ['call-recording'] } as never);
    dialFrom('didww', true);
    expect(screen.queryByText(RECORD)).not.toBeInTheDocument();
  });
});
