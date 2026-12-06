import type { BoundReportCounters } from '@weldsuite/app-api-client/schemas/bound';

/** `part / whole` as a fraction between 0 and 1; 0 when nothing could have happened yet. */
export function ratio(part: number, whole: number): number {
  if (whole <= 0) return 0;
  return Math.min(1, Math.max(0, part / whole));
}

export interface ReportRates {
  delivery: number;
  open: number;
  click: number;
  unsubscribe: number;
  complaint: number;
  bounce: number;
}

/**
 * The report's rates from its counters. Delivery and bounce are shares of the
 * mails that were attempted (recipients without the skipped ones: suppressed
 * or unsubscribed since); open, click, unsubscribe and complaint are shares of
 * the delivered mails. Opens and clicks count people, not events, and
 * automated clicks (scanners) are not in `clickedCount`.
 */
export function reportRates(counters: BoundReportCounters): ReportRates {
  const attempted = counters.recipientsTotal - counters.skippedCount;
  return {
    delivery: ratio(counters.deliveredCount, attempted),
    bounce: ratio(counters.bouncedCount, attempted),
    open: ratio(counters.openedCount, counters.deliveredCount),
    click: ratio(counters.clickedCount, counters.deliveredCount),
    unsubscribe: ratio(counters.unsubscribedCount, counters.deliveredCount),
    complaint: ratio(counters.complainedCount, counters.deliveredCount),
  };
}
