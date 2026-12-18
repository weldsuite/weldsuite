import { afterEach, describe, it, expect } from 'vitest';
import { setRuntimeConfig } from '@/lib/runtime-config';
import { canRecordFrom, isWeldCallDialerPath } from './call-dialing';

describe('isWeldCallDialerPath', () => {
  it('matches the WeldCall landing page, which shows a live call in place', () => {
    expect(isWeldCallDialerPath('/weldcall')).toBe(true);
    expect(isWeldCallDialerPath('/weldcall/')).toBe(true);
    expect(isWeldCallDialerPath('/weldcall/new')).toBe(true);
  });

  it('leaves the floating panel everywhere else, WeldCall sub-pages included', () => {
    expect(isWeldCallDialerPath('/weldcall/history')).toBe(false);
    expect(isWeldCallDialerPath('/weldcall/call_123')).toBe(false);
    expect(isWeldCallDialerPath('/weldcrm/people')).toBe(false);
  });
});

function offerCallRecording(offered: boolean) {
  setRuntimeConfig({
    backend: 'rust',
    modules: ['core', 'call'],
    unavailableFeatures: offered ? [] : ['call-recording'],
  } as never);
}

describe('canRecordFrom', () => {
  afterEach(() => setRuntimeConfig(null));

  it('always offers recording on a Telnyx number', () => {
    offerCallRecording(false);
    expect(canRecordFrom({ provider: 'telnyx' })).toBe(true);
    expect(canRecordFrom(undefined)).toBe(true);
  });

  it('offers it on a LiveKit number that records, where the server records calls', () => {
    offerCallRecording(true);
    expect(canRecordFrom({ provider: 'didww', enableRecording: true })).toBe(true);
    expect(canRecordFrom({ provider: 'didww', enableRecording: false })).toBe(false);
    expect(canRecordFrom({ provider: 'didww', enableRecording: null })).toBe(false);
    offerCallRecording(false);
    expect(canRecordFrom({ provider: 'didww', enableRecording: true })).toBe(false);
  });
});
