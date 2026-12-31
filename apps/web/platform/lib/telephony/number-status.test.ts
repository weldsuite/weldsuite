import { describe, expect, it } from 'vitest';
import {
  canRegisterEmergency,
  canRelease,
  canSubmitVerification,
  emergencyState,
  isCallableNumber,
  needsAttention,
  normalizeNumberType,
  numberLifecycle,
} from './number-status';

describe('numberLifecycle', () => {
  it('shows an ordering number as ordering', () => {
    expect(numberLifecycle({ status: 'ordering' })).toBe('ordering');
  });

  it('shows a number waiting for the carrier as awaiting verification', () => {
    expect(numberLifecycle({ status: 'pending', verificationStatus: 'pending' })).toBe('awaiting-verification');
  });

  it('shows a number whose verification never reached the carrier as not submitted', () => {
    expect(numberLifecycle({ status: 'pending', verificationStatus: null })).toBe('not-submitted');
    expect(numberLifecycle({ status: 'pending' })).toBe('not-submitted');
  });

  it('shows a rejected number as rejected', () => {
    expect(numberLifecycle({ status: 'pending', verificationStatus: 'rejected' })).toBe('rejected');
  });

  it('shows an unpaid month as paused, before anything else', () => {
    expect(numberLifecycle({ status: 'active', pausedAt: '2026-12-01T00:00:00Z' })).toBe('paused');
  });

  it('shows an active number as active', () => {
    expect(numberLifecycle({ status: 'active' })).toBe('active');
    expect(numberLifecycle({ status: 'released' })).toBe('other');
  });
});

describe('needsAttention', () => {
  it('lists everything but active and finished numbers', () => {
    expect(needsAttention({ status: 'ordering' })).toBe(true);
    expect(needsAttention({ status: 'pending' })).toBe(true);
    expect(needsAttention({ status: 'active', pausedAt: '2026-12-01T00:00:00Z' })).toBe(true);
    expect(needsAttention({ status: 'active' })).toBe(false);
  });
});

describe('canSubmitVerification', () => {
  it('offers sending the registration when it never reached the carrier or was rejected', () => {
    expect(canSubmitVerification({ status: 'pending', verificationStatus: null })).toBe(true);
    expect(canSubmitVerification({ status: 'pending', verificationStatus: 'rejected' })).toBe(true);
    expect(canSubmitVerification({ status: 'pending', verificationStatus: 'pending' })).toBe(false);
    expect(canSubmitVerification({ status: 'active' })).toBe(false);
  });
});

describe('canRelease', () => {
  it('releases a number once its order is through', () => {
    expect(canRelease({ status: 'active' })).toBe(true);
    expect(canRelease({ status: 'pending' })).toBe(true);
    expect(canRelease({ status: 'ordering' })).toBe(false);
  });
});

describe('isCallableNumber', () => {
  it('calls only from an active, paid, real number', () => {
    expect(isCallableNumber({ phoneNumber: '+31201234567', status: 'active' })).toBe(true);
    expect(isCallableNumber({ phoneNumber: '+31201234567' })).toBe(true);
    expect(isCallableNumber({ phoneNumber: '+31201234567', status: 'pending' })).toBe(false);
    expect(isCallableNumber({ phoneNumber: '+31201234567', status: 'active', pausedAt: '2026-12-01T00:00:00Z' })).toBe(
      false,
    );
    expect(isCallableNumber({ phoneNumber: '+31201234567', status: 'active', provider: 'didww' })).toBe(true);
    expect(isCallableNumber({ phoneNumber: '+31201234567', status: 'active', provider: 'other' })).toBe(false);
    expect(isCallableNumber({ phoneNumber: 'pending:vpn_1', status: 'ordering' })).toBe(false);
  });
});

describe('emergency calling', () => {
  it('reads the status', () => {
    expect(emergencyState({})).toBe('not-registered');
    expect(emergencyState({ emergencyStatus: 'pending' })).toBe('pending');
    expect(emergencyState({ emergencyStatus: 'approved' })).toBe('approved');
    expect(emergencyState({ emergencyStatus: 'rejected' })).toBe('rejected');
  });

  it('offers registering for an active DIDWW number that is not registered or was rejected', () => {
    const registered = { provider: 'didww', status: 'active', registrationAddressId: 'vrad_1' } as const;
    expect(canRegisterEmergency(registered)).toBe(true);
    expect(canRegisterEmergency({ ...registered, emergencyStatus: 'rejected' })).toBe(true);
    expect(canRegisterEmergency({ ...registered, emergencyStatus: 'pending' })).toBe(false);
    expect(canRegisterEmergency({ ...registered, emergencyStatus: 'approved' })).toBe(false);
    expect(canRegisterEmergency({ ...registered, status: 'pending' })).toBe(false);
    expect(canRegisterEmergency({ ...registered, provider: 'other' })).toBe(false);
  });

  it('does not offer it for a number bought without a registration: there is no address', () => {
    expect(canRegisterEmergency({ provider: 'didww', status: 'active' })).toBe(false);
    expect(canRegisterEmergency({ provider: 'didww', status: 'active', registrationAddressId: null })).toBe(false);
  });
});

describe('normalizeNumberType', () => {
  it('treats toll_free and toll-free alike and defaults to local', () => {
    expect(normalizeNumberType('toll_free')).toBe('toll-free');
    expect(normalizeNumberType('toll-free')).toBe('toll-free');
    expect(normalizeNumberType(undefined)).toBe('local');
  });
});
