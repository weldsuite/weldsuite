
import { useAuth } from '@/lib/auth';
import { useRouter } from '@/lib/router';
import { useEffect, useMemo } from 'react';
import { PageLoader } from '@weldsuite/ui/components/page-loader';
import { OnboardingPageClient } from './onboarding-page-client';
import { detectUserCountry } from './types';

export default function OnboardingPage() {
  const { userId, isLoaded } = useAuth();
  const router = useRouter();

  // The country picker starts where the connection comes from (the server's
  // geo lookup); the browser's languages are the guess when it can't tell.
  const browserCountry = useMemo(() => detectUserCountry(), []);

  useEffect(() => {
    if (isLoaded && !userId) {
      router.replace('/auth/login');
    }
  }, [isLoaded, userId, router]);

  if (!isLoaded || !userId) {
    return <PageLoader />;
  }

  return <OnboardingPageClient browserCountry={browserCountry} />;
}
