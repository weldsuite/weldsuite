import { isApiError } from '@weldsuite/api-client';

/** Why `POST /api/invitations/accept` refused an invitation WeldSuite keeps. */
export type KeptRefusal = 'expired' | 'used' | 'wrong_account' | 'unverified' | 'failed';

/**
 * The refusal behind an acceptance error: 410 expired, 404 used (or revoked),
 * 403 with `details.reason` another or an unverified address.
 */
export function keptRefusal(err: unknown): KeptRefusal {
  if (!isApiError(err)) return 'failed';
  const reason = (err.body as { error?: { details?: { reason?: unknown } } } | undefined)?.error?.details?.reason;
  if (err.status === 410) return 'expired';
  if (err.status === 404) return 'used';
  if (err.status === 403 && reason === 'invitation_email_mismatch') return 'wrong_account';
  if (err.status === 403 && reason === 'invitation_email_unverified') return 'unverified';
  return 'failed';
}
