
import { useAppAccess } from '@/hooks/use-app-access';
import { ConnectLayoutClient } from './components/connect-layout-client';
import { RoutePendingSkeleton } from '@/components/route-pending-skeleton';
import { useI18n } from '@/lib/i18n/provider';

export default function ConnectLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const { isInstalled, isLoading } = useAppAccess('weldconnect');
  const { t } = useI18n();

  if (isLoading) return <RoutePendingSkeleton />;
  if (!isInstalled) {
    return (
      <div className="flex items-center justify-center h-screen text-muted-foreground">
        {t.weldconnect.notInstalled}
      </div>
    );
  }

  return <ConnectLayoutClient>{children}</ConnectLayoutClient>;
}
