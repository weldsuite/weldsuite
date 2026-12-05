// i18n-ignore-file: substrings matched against engine error messages, not shown
/**
 * Reading what the sequences API and the run engine say went wrong.
 * Pure and i18n-free: screens map the result to their own strings.
 */

/** The server's message for a failed call (an `ApiError` carries it), else `fallback`. */
export function serverMessage(err: unknown, fallback: string): string {
  if (err instanceof Error) {
    const message = err.message.trim();
    if (message) return message;
  }
  return fallback;
}

/** The run errors the People tab explains in plain words; anything else is shown as the engine wrote it. */
export type EnrollmentErrorKind = 'noRecipient' | 'suppressed' | 'stepUnavailable' | 'other';

/**
 * Engine messages look like `Step "Send Email" failed: No recipients defined for
 * send_email action`, `... send_email refused: every recipient is suppressed (a@b.c)`
 * and `... Step type "y" is not available on this server`.
 */
export function classifyEnrollmentError(message: string | null | undefined): EnrollmentErrorKind {
  const text = (message ?? '').toLowerCase();
  if (text.includes('no recipients defined')) return 'noRecipient';
  if (text.includes('every recipient is suppressed')) return 'suppressed';
  if (text.includes('is not available on this server')) return 'stepUnavailable';
  return 'other';
}

/** The step name in `Step "<name>" failed: ...`, when the engine said it. */
export function enrollmentErrorStepName(message: string | null | undefined): string | null {
  const match = /^Step "([^"]+)" failed:/.exec(message ?? '');
  return match ? match[1] : null;
}

/** The address(es) in `... suppressed (a@b.c)`, when the engine listed them. */
export function suppressedAddresses(message: string | null | undefined): string | null {
  const match = /every recipient is suppressed \(([^)]*)\)/i.exec(message ?? '');
  return match?.[1].trim() || null;
}
