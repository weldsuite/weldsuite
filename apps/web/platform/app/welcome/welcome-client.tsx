
import { useEffect, useState } from 'react';
import { Button } from '@weldsuite/ui/components/button';
import { useRouter } from '@/lib/router';
import { PageLoader } from '@weldsuite/ui/components/page-loader';
import { getTranslations } from '@/lib/i18n';
import { WEBSITE_URL } from '@/lib/constants/legal';
import { OnboardingFrame } from '@/app/onboarding/components/onboarding-frame';

interface WelcomeClientProps {
  error?: string;
  errorDescription?: string;
}

export function WelcomeClient({ error, errorDescription }: Readonly<WelcomeClientProps>) {
  const [isRedirecting, setIsRedirecting] = useState(false);
  const router = useRouter();
  const t = getTranslations('common');

  useEffect(() => {
    // Don't auto-redirect if there's an error
    if (error) return;

    // Small delay to show the welcome message
    const timer = setTimeout(() => {
      setIsRedirecting(true);
      // Redirect to login page - Clerk will handle authentication
      router.push('/auth/login');
    }, 500);

    return () => clearTimeout(timer);
  }, [error, router]);

  const handleRetry = () => {
    router.push('/auth/login');
  };

  // Sign-in came back with an error (`?error=…`, e.g. access_denied).
  if (error) {
    return (
      <OnboardingFrame>
        <div className="flex w-full max-w-sm flex-col items-center text-center">
          <h1 className="text-2xl font-semibold tracking-tight text-foreground">{t.welcome.errorTitle}</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            {errorDescription ? `${errorDescription} ${t.welcome.errorHint}` : t.welcome.invitationError}
          </p>
          <div className="mt-8 flex flex-wrap justify-center gap-2">
            <Button onClick={handleRetry}>{t.welcome.tryAgain}</Button>
            <Button variant="outline" asChild>
              <a href={WEBSITE_URL}>{t.welcome.backToWebsite}</a>
            </Button>
          </div>
        </div>
      </OnboardingFrame>
    );
  }

  return (
    <PageLoader label={isRedirecting ? t.welcome.redirectingToLogin : t.welcome.settingUpWorkspace} />
  );
}
