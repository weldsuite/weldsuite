/**
 * Leaving a WeldBooks form with unsaved work: going to another page asks first
 * (a confirm dialog), closing or reloading the tab uses the browser's own prompt.
 */

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useBlocker } from '@tanstack/react-router';
import { ConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';
import { useI18n } from '@/lib/i18n/provider';

/** What a user can do to a form; capture listeners see these before the form changes. */
const INTERACTIONS = ['pointerdown', 'keydown', 'input'] as const;

export interface LeaveGuard {
  /** Call right before the navigation that follows a successful save. */
  allowLeave: () => void;
  /** Runs `action` (closing the panel the form is in), asking first when there is unsaved work. */
  confirmLeave: (action: () => void) => void;
  /** Render this next to the form. */
  leaveDialog: ReactNode;
}

/**
 * Guards what `getValues` returns (plain data).
 *
 * These forms fill themselves in while they load: the default tax rate, the
 * company's currency, a customer's address. That is no work to lose, so the
 * values are compared with what they were when the user first touched the page,
 * not with the form's defaults.
 */
export function useLeaveGuard(getValues: () => unknown): LeaveGuard {
  const { t } = useI18n();
  const texts = t.accounting.leaveGuard;
  const baseline = useRef<string | null>(null);
  const allowed = useRef(false);
  const readValues = useRef(getValues);
  /** What waits for the answer when it is not a navigation. */
  const [pending, setPending] = useState<{ action: () => void } | null>(null);

  useEffect(() => {
    readValues.current = getValues;
  });

  useEffect(() => {
    const note = () => {
      baseline.current ??= JSON.stringify(readValues.current());
    };
    INTERACTIONS.forEach((event) => window.addEventListener(event, note, { capture: true }));
    return () => INTERACTIONS.forEach((event) => window.removeEventListener(event, note, { capture: true }));
  }, []);

  const hasUnsavedWork = useCallback(
    () =>
      !allowed.current && baseline.current !== null && JSON.stringify(readValues.current()) !== baseline.current,
    [],
  );

  const { proceed, reset, status } = useBlocker({
    // Opening a side panel changes only the query: the form stays.
    shouldBlockFn: ({ current, next }) => current.pathname !== next.pathname && hasUnsavedWork(),
    withResolver: true,
    enableBeforeUnload: hasUnsavedWork,
  });

  const allowLeave = useCallback(() => {
    allowed.current = true;
  }, []);

  const confirmLeave = useCallback(
    (action: () => void) => {
      if (hasUnsavedWork()) setPending({ action });
      else action();
    },
    [hasUnsavedWork],
  );

  const stay = () => {
    setPending(null);
    reset?.();
  };
  const leave = () => {
    if (pending) {
      allowed.current = true;
      setPending(null);
      pending.action();
      return;
    }
    proceed?.();
  };

  return {
    allowLeave,
    confirmLeave,
    leaveDialog: (
      <ConfirmDialog
        open={status === 'blocked' || pending !== null}
        onOpenChange={(open) => {
          if (!open) stay();
        }}
        variant="destructive"
        title={texts.title}
        description={texts.description}
        confirmLabel={texts.leave}
        cancelLabel={texts.stay}
        onConfirm={leave}
      />
    ),
  };
}
