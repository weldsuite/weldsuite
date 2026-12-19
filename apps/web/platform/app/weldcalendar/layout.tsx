
import { useAppAccess } from '@/hooks/use-app-access';
import { CalendarLayoutClient } from './components/calendar-layout-client';
import { RoutePendingSkeleton } from '@/components/route-pending-skeleton';
import { getTranslations } from '@/lib/i18n';

export default function CalendarLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const { isInstalled, isLoading } = useAppAccess('weldcalendar');
  const t = getTranslations('weldcalendar');

  if (isLoading) return <RoutePendingSkeleton />;
  if (!isInstalled) return <div className="flex items-center justify-center h-screen text-muted-foreground">{t.layout.appNotInstalled}</div>;

  return (
    <CalendarLayoutClient>
      {children}
    </CalendarLayoutClient>
  );
}
