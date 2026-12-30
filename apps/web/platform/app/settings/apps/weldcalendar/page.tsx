import { Calendar } from 'lucide-react';
import { Button } from '@weldsuite/ui/components/button';
import { SettingRow } from '@weldsuite/ui/components/settings-layout';
import { getTranslations } from '@/lib/i18n';
import { isFeatureAvailable } from '@/lib/edition';
import { Link } from '@/lib/router';
import { usePersonalWorkspace } from '@/hooks/use-personal-workspace';
import { TaskSchedulingSwitch } from '@/app/settings/apps/task-scheduling-switch';
import { OutsideEuNotice } from '@/components/outside-eu/outside-eu-notice';

export default function WeldCalendarSettingsPage() {
  const ts = getTranslations('settings');
  const { isPersonal } = usePersonalWorkspace();
  const { googleCalendar, outlookCalendar } = ts.integrations;
  const syncs = [
    { feature: 'google-calendar-sync', copy: googleCalendar, href: '/settings/integrations/google-calendar' },
    { feature: 'microsoft-calendar-sync', copy: outlookCalendar, href: '/settings/integrations/outlook-calendar' },
  ] as const;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{ts.weldcalendar.title}</h1>
        <p className="text-muted-foreground">{isPersonal ? ts.weldcalendar.personalDescription : ts.weldcalendar.description}</p>
      </div>
      {/* EU edition: the calendar syncs send events to Google and Microsoft, outside the EU (ADR OPS-026). */}
      <OutsideEuNotice services={['google_calendar', 'microsoft_calendar']} />
      {/* Private people have no task apps to schedule from, and no Integrations page to connect a calendar on. */}
      {!isPersonal && <TaskSchedulingSwitch preference="autoRescheduleTasks" />}
      {isPersonal &&
        syncs
          .filter(({ feature }) => isFeatureAvailable(feature))
          .map(({ copy, href }) => (
            <SettingRow key={href} label={copy.title} description={copy.description}>
              <Button variant="outline" size="sm" asChild>
                <Link href={href}>
                  <Calendar className="mr-0.5 h-4 w-4" />
                  {ts.actions.manage}
                </Link>
              </Button>
            </SettingRow>
          ))}
    </div>
  );
}
