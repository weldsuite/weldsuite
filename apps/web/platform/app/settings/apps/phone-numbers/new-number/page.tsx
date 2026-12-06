import { useVoipConfigured } from '@/hooks/use-phone-numbers';
import { NewNumberClient } from './new-number-client';
import { PageLoader } from '@weldsuite/ui/components/page-loader';

export default function NewNumberPage() {
  const { data: isConfigured, isLoading } = useVoipConfigured();

  if (isLoading) {
    return <PageLoader fullScreen={false} />;
  }

  return <NewNumberClient isConfigured={isConfigured ?? false} />;
}
