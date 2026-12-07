import type { ComponentProps, ReactNode } from 'react';
import { Link, useLocation } from '@tanstack/react-router';
import { Button } from '@weldsuite/ui/components/button';

type SettingsTab = 'general' | 'topics' | 'domains' | 'keys' | 'sending';

/**
 * A button that opens WeldBound's settings (Settings → Apps → WeldBound). The
 * settings live only there, so screens link to them; the current page is
 * remembered so the Settings back button returns here.
 */
export function BoundSettingsLink({
  tab,
  children,
  variant = 'outline',
  size = 'sm',
}: Readonly<{
  tab?: SettingsTab;
  children: ReactNode;
  variant?: ComponentProps<typeof Button>['variant'];
  size?: ComponentProps<typeof Button>['size'];
}>) {
  const pathname = useLocation({ select: (location) => location.pathname });
  return (
    <Button asChild variant={variant} size={size}>
      <Link
        to="/settings/apps/weldbound"
        search={tab && tab !== 'general' ? { tab } : {}}
        onClick={() => sessionStorage.setItem('settings-return-url', pathname)}
      >
        {children}
      </Link>
    </Button>
  );
}
