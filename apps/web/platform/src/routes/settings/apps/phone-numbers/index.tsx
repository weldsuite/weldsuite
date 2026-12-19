import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/settings/apps/phone-numbers/page';
import { PhoneNumbersSettingsSkeleton } from '@/app/settings/apps/phone-numbers/skeletons';

export const Route = createFileRoute('/settings/apps/phone-numbers/')({
  component: PageComponent,
  pendingComponent: PhoneNumbersSettingsSkeleton,
});
