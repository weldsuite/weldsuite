import { useAppAccess } from '@/hooks/use-app-access';
import { WeldMeetLayoutClient } from './components/weldmeet-layout-client';
import { RoutePendingSkeleton } from '@/components/route-pending-skeleton';
import { getTranslations } from '@/lib/i18n';

export default function WeldMeetLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const t = getTranslations('weldmeet');
  const { isInstalled, isLoading } = useAppAccess('weldmeet');

  if (isLoading) return <RoutePendingSkeleton />;
  if (!isInstalled)
    return (
      <div className="flex items-center justify-center h-screen text-muted-foreground">
        {t.layout.appNotInstalled}
      </div>
    );

  return (
    <WeldMeetLayoutClient>
      {children}
    </WeldMeetLayoutClient>
  );
}
