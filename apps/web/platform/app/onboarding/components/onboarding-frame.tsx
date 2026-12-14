import type { ReactNode } from 'react';
import { getTranslations } from '@/lib/i18n';
import { PRIVACY_POLICY_URL, TERMS_OF_SERVICE_URL } from '@/lib/constants/legal';

/**
 * The page around the signed-out and signup screens that stand alone (setting
 * up the workspace, a sign-in error): the WeldSuite logo on top, the content
 * centred, the legal links below.
 */
export function OnboardingFrame({ children }: Readonly<{ children: ReactNode }>) {
  const t = getTranslations('common');
  return (
    <section className="flex min-h-screen flex-col bg-background">
      <div className="flex justify-center py-6">
        <img src="/assets/images/weldsuite/logo-horizontal-light.png" alt="WeldSuite" className="h-8 dark:hidden" />
        <img src="/assets/images/weldsuite/logo-horizontal-dark.png" alt="WeldSuite" className="hidden h-8 dark:block" />
      </div>

      <div className="flex flex-1 flex-col items-center justify-center px-6 py-10">{children}</div>

      <footer className="flex items-center justify-center gap-4 py-6 text-xs text-muted-foreground">
        <span>&copy; {new Date().getFullYear()} WeldSuite</span>
        <span aria-hidden="true" className="text-muted-foreground/50">|</span>
        <a href={PRIVACY_POLICY_URL} target="_blank" rel="noopener noreferrer" className="hover:underline">
          {t.onboarding.footer.privacyPolicy}
        </a>
        <span aria-hidden="true" className="text-muted-foreground/50">|</span>
        <a href={TERMS_OF_SERVICE_URL} target="_blank" rel="noopener noreferrer" className="hover:underline">
          {t.onboarding.footer.termsOfService}
        </a>
      </footer>
    </section>
  );
}
