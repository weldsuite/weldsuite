import type { VoipPhoneNumber } from '@/lib/api/domains/call-intelligence';
import { isPlaceholderNumber } from './registration';

/** What the number list says about a number: where it is between the order and calls. */
export type NumberLifecycle =
  | 'paused'
  | 'ordering'
  | 'not-submitted'
  | 'rejected'
  | 'awaiting-verification'
  | 'active'
  | 'other';

/**
 * A number's lifecycle for display. Paused wins: a number whose month is
 * unpaid takes no calls whatever else is true of it. Then the order, then the
 * carrier's verification: not sent yet (the first submission failed), waiting,
 * or rejected with reasons.
 */
export function numberLifecycle(
  phone: Pick<VoipPhoneNumber, 'status' | 'pausedAt' | 'verificationStatus'>,
): NumberLifecycle {
  if (phone.pausedAt) return 'paused';
  if (phone.status === 'ordering') return 'ordering';
  if (phone.status === 'pending') {
    if (phone.verificationStatus == null) return 'not-submitted';
    return phone.verificationStatus === 'rejected' ? 'rejected' : 'awaiting-verification';
  }
  if (phone.status === 'active') return 'active';
  return 'other';
}

/**
 * A number calls can be made from: active, not paused for an unpaid month,
 * and a real number (not the placeholder of one still being ordered). A
 * number without a status is an older row and counts as active.
 */
export function isCallableNumber(phone: {
  phoneNumber: string;
  status?: string | null;
  pausedAt?: string | null;
}): boolean {
  return (!phone.status || phone.status === 'active') && !phone.pausedAt && !isPlaceholderNumber(phone.phoneNumber);
}

/** Numbers on the carrier that takes calls through LiveKit register for emergency calls. */
export function supportsEmergencyRegistration(phone: Pick<VoipPhoneNumber, 'provider'>): boolean {
  return phone.provider === 'didww';
}

export type EmergencyState = 'not-registered' | 'pending' | 'approved' | 'rejected';

export function emergencyState(phone: Pick<VoipPhoneNumber, 'emergencyStatus'>): EmergencyState {
  switch (phone.emergencyStatus) {
    case 'pending':
      return 'pending';
    case 'approved':
      return 'approved';
    case 'rejected':
      return 'rejected';
    default:
      return 'not-registered';
  }
}

/**
 * An active number that is not registered (or was rejected) can be registered
 * for emergency calls, at the address of its registration. A number bought
 * without one has no address to register.
 */
export function canRegisterEmergency(
  phone: Pick<VoipPhoneNumber, 'provider' | 'status' | 'emergencyStatus' | 'registrationAddressId'>,
): boolean {
  if (!supportsEmergencyRegistration(phone) || phone.status !== 'active' || !phone.registrationAddressId) return false;
  const state = emergencyState(phone);
  return state === 'not-registered' || state === 'rejected';
}

/** Numbers that are on their way or need the customer: shown above the list. */
export function needsAttention(phone: Parameters<typeof numberLifecycle>[0]): boolean {
  const lifecycle = numberLifecycle(phone);
  return (
    lifecycle === 'paused' ||
    lifecycle === 'ordering' ||
    lifecycle === 'not-submitted' ||
    lifecycle === 'rejected' ||
    lifecycle === 'awaiting-verification'
  );
}

/** The registration can be sent (again): the first submission failed, or the carrier rejected it. */
export function canSubmitVerification(phone: Parameters<typeof numberLifecycle>[0]): boolean {
  const lifecycle = numberLifecycle(phone);
  return lifecycle === 'not-submitted' || lifecycle === 'rejected';
}

/** A number can be released once its order is through; one still being ordered cannot. */
export function canRelease(phone: Pick<VoipPhoneNumber, 'provider' | 'status'>): boolean {
  // A number on the customer's own phone system is removed from that system, not released here.
  return phone.provider !== 'sip_trunk' && phone.status !== 'ordering';
}

/** The carrier's number type as the list's filter value (`toll_free` and the legacy `toll-free` are the same). */
export function normalizeNumberType(numberType: string | null | undefined): string {
  return (numberType ?? 'local').replaceAll('_', '-');
}
