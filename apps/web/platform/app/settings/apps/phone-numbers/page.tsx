
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { usePhoneNumbers, useVoipConfigured } from '@/hooks/use-phone-numbers';
import { PhoneNumberSettingsClient } from './phone-number-settings-client';
import { PhoneNumbersSettingsSkeleton } from './skeletons';

export default function PhoneNumberSettingsPage() {
  const numbers = usePhoneNumbers();
  const configured = useVoipConfigured();

  if (numbers.isLoading || configured.isLoading) {
    return <PhoneNumbersSettingsSkeleton />;
  }

  const failed = [numbers, configured].filter((query) => query.isError && query.data === undefined);
  if (failed.length > 0) {
    return <ErrorState onRetry={() => failed.forEach((query) => void query.refetch())} />;
  }

  return (
    <PhoneNumberSettingsClient
      phoneNumbers={numbers.data ?? []}
      isConfigured={configured.data ?? false}
    />
  );
}
