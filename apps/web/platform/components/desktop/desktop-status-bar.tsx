import type { ReactNode } from 'react';
import { desktopChrome } from '@/lib/desktop-chrome';
import { formatNumber } from '@/lib/utils';
import { useI18n } from '@/lib/i18n/provider';

/** What a list holds, for its line in the status bar. */
export type StatusNoun = 'items' | 'people' | 'companies';

/**
 * The line along the bottom of a list in the desktop app ("10 people, 1
 * selected"), like a file manager's. Nothing in a browser.
 *
 * `more`: there are rows beyond the `count` loaded so far.
 */
export function DesktopStatusBar({
  count,
  more = false,
  selected = 0,
  noun = 'items',
  children,
}: Readonly<{ count: number; more?: boolean; selected?: number; noun?: StatusNoun; children?: ReactNode }>) {
  const { t, format } = useI18n();
  if (!desktopChrome()) return null;
  const strings = t.platformShell.desktop.status;
  const total = format(count === 1 && !more ? strings[noun].one : strings[noun].other, {
    count: `${formatNumber(count)}${more ? '+' : ''}`,
  });
  return (
    <div
      data-testid="desktop-status-bar"
      className="flex h-6.5 shrink-0 select-none items-center gap-3 border-t border-border bg-background px-3 text-xs text-muted-foreground"
    >
      <span className="truncate">{selected > 0 ? format(strings.withSelection, { total, selected }) : total}</span>
      {children}
    </div>
  );
}
