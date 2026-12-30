/**
 * The softphone bridge: while "take calls" is on, the member's browser counts
 * as connected once the realtime connection, which carries the rings, is up.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from '@testing-library/react';
import { getDefaultStore } from 'jotai';

const perms = vi.hoisted(() => ({ canRead: true, installed: true, mic: 'granted' as string }));
vi.mock('@weldsuite/permissions/react', () => ({ useCan: () => perms.canRead }));
vi.mock('@/hooks/use-is-app-installed', () => ({ useIsAppInstalled: () => perms.installed }));
const phoneRealtime = vi.hoisted(() => vi.fn());
vi.mock('./use-desk-phone-realtime', () => ({ useDeskPhoneRealtime: phoneRealtime }));
vi.mock('./use-microphone-permission', () => ({
  useMicrophonePermission: () => ({ permission: perms.mic, request: vi.fn() }),
}));

const realtime = vi.hoisted(() => ({ connected: true }));
vi.mock('@weldsuite/realtime/react', () => ({ useRealtimeConnection: () => ({ isConnected: realtime.connected }) }));

const softphone = vi.hoisted(() => ({
  data: undefined as { configured: boolean; available: boolean; engine: 'livekit' } | undefined,
}));
vi.mock('@/hooks/queries/use-desk-phone-queries', () => ({ useDeskSoftphone: () => ({ data: softphone.data }) }));

import { DeskSoftphoneBridge } from './desk-softphone-bridge';
import { deskSoftphoneStatusAtom } from './desk-phone-state';

const store = getDefaultStore();

beforeEach(() => {
  perms.canRead = true;
  perms.installed = true;
  perms.mic = 'granted';
  realtime.connected = true;
  phoneRealtime.mockReset();
  softphone.data = { configured: true, available: true, engine: 'livekit' };
  store.set(deskSoftphoneStatusAtom, 'off');
});

describe('DeskSoftphoneBridge', () => {
  it('is connected while take calls is on and the realtime connection is up', () => {
    render(<DeskSoftphoneBridge />);
    expect(store.get(deskSoftphoneStatusAtom)).toBe('connected');
    expect(phoneRealtime).toHaveBeenCalled();
  });

  it('is connecting until the realtime connection is up', () => {
    realtime.connected = false;
    const { rerender } = render(<DeskSoftphoneBridge />);
    expect(store.get(deskSoftphoneStatusAtom)).toBe('connecting');
    realtime.connected = true;
    rerender(<DeskSoftphoneBridge />);
    expect(store.get(deskSoftphoneStatusAtom)).toBe('connected');
  });

  it('reports a blocked microphone', () => {
    perms.mic = 'denied';
    render(<DeskSoftphoneBridge />);
    expect(store.get(deskSoftphoneStatusAtom)).toBe('mic_blocked');
  });

  it('is off while take calls is off, and until the setting is loaded', () => {
    softphone.data = undefined;
    const { rerender } = render(<DeskSoftphoneBridge />);
    expect(store.get(deskSoftphoneStatusAtom)).toBe('off');
    softphone.data = { configured: true, available: false, engine: 'livekit' };
    rerender(<DeskSoftphoneBridge />);
    expect(store.get(deskSoftphoneStatusAtom)).toBe('off');
  });

  it('says when telephony is not set up', () => {
    softphone.data = { configured: false, available: false, engine: 'livekit' };
    render(<DeskSoftphoneBridge />);
    expect(store.get(deskSoftphoneStatusAtom)).toBe('not_configured');
  });

  it('is not mounted for a member who cannot read conversations, or without WeldDesk', () => {
    perms.canRead = false;
    render(<DeskSoftphoneBridge />).unmount();
    perms.canRead = true;
    perms.installed = false;
    render(<DeskSoftphoneBridge />);
    expect(phoneRealtime).not.toHaveBeenCalled();
    expect(store.get(deskSoftphoneStatusAtom)).toBe('off');
  });
});
