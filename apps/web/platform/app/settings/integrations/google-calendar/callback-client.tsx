import { useI18n } from '@/lib/i18n/provider';
import { CalendarCallback } from '../calendar-callback';

export default function GoogleCalendarCallbackClient() {
  const { t } = useI18n();
  return (
    <CalendarCallback
      provider="google_calendar"
      page="/settings/integrations/google-calendar"
      copy={t.settings.integrations.googleCalendar.callback}
    />
  );
}
