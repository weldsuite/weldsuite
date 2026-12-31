import { useI18n } from '@/lib/i18n/provider';
import { CalendarCallback } from '../calendar-callback';

export default function OutlookCalendarCallbackClient() {
  const { t } = useI18n();
  return (
    <CalendarCallback
      provider="microsoft_calendar"
      page="/settings/integrations/outlook-calendar"
      copy={t.settings.integrations.outlookCalendar.callback}
    />
  );
}
