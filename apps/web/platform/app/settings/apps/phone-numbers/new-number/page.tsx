import { useVoipConfigured } from '@/hooks/use-phone-numbers';
import { NewNumberClient } from './new-number-client';
import { NewPhoneNumberSkeleton } from '../skeletons';

export default function NewNumberPage() {
  const { data: isConfigured, isLoading } = useVoipConfigured();

  if (isLoading) {
    return <NewPhoneNumberSkeleton />;
  }

  return <NewNumberClient isConfigured={isConfigured ?? false} />;
}
