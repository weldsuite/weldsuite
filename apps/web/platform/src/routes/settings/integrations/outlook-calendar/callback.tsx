import { createFileRoute } from '@tanstack/react-router';
import OutlookCalendarCallbackClient from '@/app/settings/integrations/outlook-calendar/callback-client';

export const Route = createFileRoute('/settings/integrations/outlook-calendar/callback')({
  component: OutlookCalendarCallbackClient,
});
