/**
 * Whether a report builder holds changes that are not saved.
 *
 * A builder fills itself in while it loads (the stored report, the events of
 * the builder it was switched from). That is no work to lose, so `state` is
 * compared with what it was when the person first touched the page after the
 * report was last loaded or saved (`version`), not with an empty builder.
 */

import { useEffect, useRef, useState } from 'react';

/** What someone can do to a report; capture listeners see these before the report changes. */
const INTERACTIONS = ['pointerdown', 'keydown', 'input'] as const;

export function useReportChanges(state: unknown, version: number): boolean {
  const current = JSON.stringify(state);
  const [start, setStart] = useState<{ version: number; state: string } | null>(null);
  const latest = useRef({ version, state: current });
  useEffect(() => {
    latest.current = { version, state: current };
  });

  useEffect(() => {
    const note = () => setStart((known) => (known?.version === latest.current.version ? known : latest.current));
    INTERACTIONS.forEach((event) => window.addEventListener(event, note, { capture: true }));
    return () => INTERACTIONS.forEach((event) => window.removeEventListener(event, note, { capture: true }));
  }, []);

  return start !== null && start.version === version && start.state !== current;
}
