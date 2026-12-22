import type { PortalStrings } from '@/lib/i18n'

/**
 * The backend's error codes the page tells apart (`error.code` of the kit's
 * envelope), plus the two the page makes up: `NETWORK` when nothing answered
 * and `BAD_RESPONSE` when the answer was not what the contract says.
 */
export type ErrorCode =
  | 'VALIDATION_ERROR'
  | 'SLOT_TAKEN'
  | 'NOT_FOUND'
  | 'RATE_LIMITED'
  | 'UNAVAILABLE'
  | 'INVALID_TOKEN'
  | 'BOOKING_CANCELLED'
  | 'BOOKING_STARTED'
  | 'NETWORK'

/** The text for an error code, in the page's language. Any other code reads as a generic failure. */
export function errorMessage(t: PortalStrings, code: string): string {
  switch (code) {
    case 'VALIDATION_ERROR':
    case 'PAYLOAD_TOO_LARGE':
      return t.errors.validation
    case 'SLOT_TAKEN':
      return t.errors.slotTaken
    case 'NOT_FOUND':
      return t.errors.notFound
    case 'RATE_LIMITED':
      return t.errors.rateLimited
    case 'UNAVAILABLE':
      return t.errors.unavailable
    case 'INVALID_TOKEN':
      return t.errors.invalidToken
    case 'BOOKING_CANCELLED':
      return t.errors.bookingCancelled
    case 'BOOKING_STARTED':
      return t.errors.bookingStarted
    case 'NETWORK':
    case 'BAD_GATEWAY':
      return t.errors.unreachable
    default:
      return t.errors.generic
  }
}
