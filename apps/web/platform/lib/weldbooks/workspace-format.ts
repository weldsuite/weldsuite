/**
 * The money and date locale a workspace reads its numbers in: the one
 * `useWeldbooksFormat` resolves (the legal entity's locale for money, the UI
 * language with the entity's region for dates, the user's date format).
 *
 * Plain formatting helpers (`formatPanelMoney`, `formatPanelDate`, CRM's
 * deal money, ...) have no hook to ask, so the app root publishes the
 * resolved values here once (`WorkspaceFormatSync`) and the helpers read
 * them with `getWorkspaceFormat()`. A component that formats can call
 * `useWorkspaceFormat()` to re-render, without a remount, when the values
 * change (the legal entity loads after the first render). Nothing published
 * (no entity, Books not installed, the request failed): the UI language.
 */

import { useSyncExternalStore } from 'react';

export interface WorkspaceFormat {
  /** BCP 47 locale for amounts. */
  moneyLocale?: string;
  /** BCP 47 locale for dates. */
  dateLocale?: string;
  /** The user's `dateFormat` preference (e.g. `DD-MM-YYYY`). */
  dateFormat?: string | null;
  /** The user's `timeFormat` preference (`12h` or `24h`). */
  timeFormat?: string | null;
}

let current: WorkspaceFormat = {};
let version = 0;
let emittedVersion = 0;
const listeners = new Set<() => void>();

function supported(locale: string | null | undefined): string | undefined {
  if (!locale) return undefined;
  try {
    return Intl.NumberFormat.supportedLocalesOf([locale]).length > 0 ? locale : undefined;
  } catch {
    return undefined;
  }
}

export function setWorkspaceFormat(next: WorkspaceFormat): void {
  const value = {
    moneyLocale: supported(next.moneyLocale),
    dateLocale: supported(next.dateLocale),
    dateFormat: next.dateFormat ?? null,
    timeFormat: next.timeFormat ?? null,
  };
  if (
    value.moneyLocale === current.moneyLocale &&
    value.dateLocale === current.dateLocale &&
    value.dateFormat === (current.dateFormat ?? null) &&
    value.timeFormat === (current.timeFormat ?? null)
  ) {
    return;
  }
  current = value;
  version += 1;
}

/** Tell subscribers about a change made by `setWorkspaceFormat` (called from an effect, never while rendering). */
export function emitWorkspaceFormat(): void {
  if (emittedVersion === version) return;
  emittedVersion = version;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The current format, re-rendering the component when it changes. */
export function useWorkspaceFormat(): WorkspaceFormat {
  useSyncExternalStore(subscribe, () => emittedVersion, () => emittedVersion);
  return current;
}

export function getWorkspaceFormat(): WorkspaceFormat {
  return current;
}
