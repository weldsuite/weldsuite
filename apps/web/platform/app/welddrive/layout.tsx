import { useAppAccess } from '@/hooks/use-app-access';
import { DriveLayoutClient } from './components/drive-layout-client';
import { useI18n } from '@/lib/i18n/provider';
import { RoutePendingSkeleton } from '@/components/route-pending-skeleton';

export default function DriveLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const { isInstalled, isLoading } = useAppAccess('welddrive');
  const { t } = useI18n();

  if (isLoading) return <RoutePendingSkeleton />;
  if (!isInstalled) return <div className="flex items-center justify-center h-screen text-muted-foreground">{t.welddrive.layout.appNotInstalled}</div>;

  return (
    <DriveLayoutClient>
      {children}
    </DriveLayoutClient>
  );
}
