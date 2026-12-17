/**
 * What the Domain Pricing page does with a change's answer: an error is shown
 * and the dialog stays open; a success is shown (with a notice, if the change
 * has one), the dialog closes and the page reads the catalogue again.
 */

export type ChangeResult<T> = { ok: true; data: T } | { ok: false; error: string };

/** The toasts (sonner's `toast` fits). */
export interface ChangeNotifier {
  success: (message: string) => unknown;
  error: (message: string) => unknown;
  info: (message: string) => unknown;
}

export interface ChangeOutcome<T> {
  message: (data: T) => string;
  notice?: (data: T) => string | null;
  close: () => void;
  refresh: () => unknown;
}

/** Whether the change was made. */
export async function settleChange<T>(
  change: Promise<ChangeResult<T>>,
  outcome: ChangeOutcome<T>,
  notify: ChangeNotifier,
): Promise<boolean> {
  const result = await change;
  if (!result.ok) {
    notify.error(result.error);
    return false;
  }
  notify.success(outcome.message(result.data));
  const notice = outcome.notice?.(result.data);
  if (notice) notify.info(notice);
  outcome.close();
  await outcome.refresh();
  return true;
}
