/**
 * Reading and explaining WeldReach API failures.
 *
 * reach-api answers `{ error: { code, message, details? } }`. Three codes get
 * a screen of their own or a dedicated message:
 *  - `APP_ACCESS_REQUIRED` (403): the workspace has no approved access (still
 *    pending, rejected, suspended or revoked); `details.status` says which;
 *  - `PAYMENT_METHOD_REQUIRED` (402): creating a mailbox needs a card on file;
 *  - `PAID_PLAN_REQUIRED`, `PAYMENT_OUTSTANDING`, `PAYMENT_FAILED` (402): where
 *    inboxes ride on the plan's Mollie charge (EU), what stops a new one;
 *  - `DOMAIN_HAS_MAILBOXES` (409): a domain cannot be disconnected yet;
 *  - what stops a mailbox from being connected (`CONNECT_REFUSALS`).
 */

import { isApiError } from '@weldsuite/api-client';
import type { AppAccessStatus } from '@weldsuite/app-api-client/schemas/reach';
import { apiErrorCode, apiErrorDetails } from '@/lib/partner/api-errors';

type Translate = (path: string, params?: Record<string, unknown>) => string;

const ACCESS_STATUSES: readonly string[] = ['requested', 'approved', 'rejected', 'suspended', 'revoked'];

/** The module worker refused the request because the workspace is not approved. */
export function isAppAccessRequiredError(err: unknown): boolean {
  return apiErrorCode(err) === 'APP_ACCESS_REQUIRED';
}

/** The status behind a 403 APP_ACCESS_REQUIRED (`none` when the workspace never asked). */
export function appAccessRequiredStatus(err: unknown): AppAccessStatus | 'none' | null {
  if (!isAppAccessRequiredError(err)) return null;
  const status = apiErrorDetails<{ status?: unknown }>(err)?.status;
  if (status === 'none') return 'none';
  return typeof status === 'string' && ACCESS_STATUSES.includes(status) ? (status as AppAccessStatus) : 'none';
}

/**
 * 402s where inboxes ride on the plan's Mollie charge (EU edition): no paid
 * plan, a charge outstanding, or the payment method refused the inbox. Each
 * has its own message; a card setup wouldn't help.
 */
const PLAN_BILLING_REFUSALS: ReadonlySet<string> = new Set(['PAID_PLAN_REQUIRED', 'PAYMENT_OUTSTANDING', 'PAYMENT_FAILED']);

export function isPaymentMethodRequiredError(err: unknown): boolean {
  const code = apiErrorCode(err);
  if (code === 'PAYMENT_METHOD_REQUIRED') return true;
  return isApiError(err) && err.status === 402 && !PLAN_BILLING_REFUSALS.has(code ?? '');
}

/** Inboxes are billed with the plan (EU edition): the workspace has no paid plan yet. */
export function isPaidPlanRequiredError(err: unknown): boolean {
  return apiErrorCode(err) === 'PAID_PLAN_REQUIRED';
}

export function isDomainHasMailboxesError(err: unknown): boolean {
  return apiErrorCode(err) === 'DOMAIN_HAS_MAILBOXES';
}

/** Why `POST /mailboxes` refused, by code: the key of its message under `reach.errors`. */
const CONNECT_REFUSALS: Readonly<Record<string, string>> = {
  CONSUMER_MAILBOX: 'consumerMailbox',
  SMTP_PORT_NOT_SUPPORTED: 'smtpPort',
  SMTP_LOGIN_FAILED: 'smtpLogin',
  SMTP_UNREACHABLE: 'smtpUnreachable',
  IMAP_LOGIN_FAILED: 'imapLogin',
  IMAP_UNREACHABLE: 'imapUnreachable',
  MAILBOX_LIMIT_REACHED: 'limitReached',
  DOMAIN_LIMIT_REACHED: 'limitReached',
  OUTSIDE_EU_SERVICE_OFF: 'outsideEuOff',
};

/** What the mail server itself answered, when it refused a login. */
export function mailServerAnswer(err: unknown): string | null {
  const server = apiErrorDetails<{ server?: unknown }>(err)?.server;
  return typeof server === 'string' && server.trim() !== '' ? server.trim() : null;
}

/** A message for a toast or inline banner. Unknown codes fall back to the server's own message. */
export function reachErrorMessage(err: unknown, t: Translate): string {
  if (isPaymentMethodRequiredError(err)) return t('reach.errors.paymentMethodRequired');
  if (isPaidPlanRequiredError(err)) return t('reach.errors.paidPlanRequired');
  if (apiErrorCode(err) === 'PAYMENT_OUTSTANDING') return t('reach.errors.paymentOutstanding');
  if (apiErrorCode(err) === 'PAYMENT_FAILED') return t('reach.errors.paymentFailed');
  if (isDomainHasMailboxesError(err)) return t('reach.errors.domainHasMailboxes');
  const refusal = CONNECT_REFUSALS[apiErrorCode(err) ?? ''];
  if (refusal) return t(`reach.errors.${refusal}`);
  if (isApiError(err)) {
    if (err.status === 403 && !isAppAccessRequiredError(err)) return t('reach.errors.forbidden');
    if (err.message && err.message !== 'Request failed') return err.message;
  }
  return t('reach.errors.generic');
}
