import { useSearchParams, Link } from '@/lib/router';
import { Button } from '@weldsuite/ui/components/button';
import { getTranslations } from '@/lib/i18n';
import { WEBSITE_URL } from '@/lib/constants/legal';
import { OnboardingFrame } from '@/app/onboarding/components/onboarding-frame';

export default function AuthErrorPage() {
  const t = getTranslations('common');
  const copy = t.auth.error;
  const searchParams = useSearchParams();
  const errorType = searchParams.get('error') || 'Default';

  const errorMessages: Record<string, { title: string; description: string }> = {
    Configuration: copy.configuration,
    AccessDenied: copy.accessDenied,
    Verification: copy.verification,
    CredentialsSignin: copy.credentialsSignin,
    SessionRequired: copy.sessionRequired,
    sso_failed: copy.ssoFailed,
    Default: copy.default,
  };

  const { title, description } = errorMessages[errorType] ?? copy.default;

  return (
    <OnboardingFrame>
      <div className="flex w-full max-w-sm flex-col items-center text-center">
        <h1 className="text-2xl font-semibold tracking-tight text-foreground">{title}</h1>
        <p className="mt-2 text-sm text-muted-foreground">{description}</p>
        <div className="mt-8 flex flex-wrap justify-center gap-2">
          <Button asChild>
            <Link href="/auth/login">{copy.tryAgain}</Link>
          </Button>
          <Button variant="outline" asChild>
            <a href={WEBSITE_URL}>{copy.backToWebsite}</a>
          </Button>
        </div>
      </div>
    </OnboardingFrame>
  );
}
