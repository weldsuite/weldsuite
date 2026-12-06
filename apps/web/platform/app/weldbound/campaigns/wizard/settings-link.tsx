import type { ReactNode } from 'react';
import { Link } from '@/lib/router';

/**
 * A contextual link into the app's settings (domains, postal address, sending
 * status). The Settings back button returns to the page the person came from,
 * which is stored first (see "App settings live in Settings" in the platform's AGENTS.md).
 */
export function SettingsLink({ children, className }: Readonly<{ children: ReactNode; className?: string }>) {
  return (
    <Link
      href="/settings/apps/weldbound"
      className={className ?? 'font-medium underline underline-offset-2'}
      onClick={() => sessionStorage.setItem('settings-return-url', globalThis.location.pathname)}
    >
      {children}
    </Link>
  );
}
