/**
 * WeldReach onboarding wizard (`/weldreach/setup?step=...`):
 *   1. sender identity (the footer of every email) -> PATCH settings
 *   2. finish -> `completeOnboarding`, back to the overview
 *
 * The step lives in the URL so the browser Back button works. Without a step
 * the wizard opens on the first one that is not done yet.
 */

import { useEffect, useMemo, useRef } from 'react';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { Card, CardContent } from '@weldsuite/ui/components/card';
import { useTranslations } from '@weldsuite/i18n/client';
import { usePermissions } from '@weldsuite/permissions/react';
import { PageLoader } from '@weldsuite/ui/components/page-loader';
import { useReachSettings } from '@/hooks/queries/use-reach-queries';
import { useReachBreadcrumbs } from '../components/page-kit';
import { DoneStep } from './done-step';
import { IdentityStep } from './identity-step';
import { Stepper } from './setup-shell';
import { parseSetupStep, SETUP_STEPS, type SetupStep } from './steps';
import { DashboardPage } from '@weldsuite/ui/components/page-layout';
import { ErrorState } from '@weldsuite/ui/components/error-banner';

export default function ReachSetupPage() {
  const t = useTranslations();
  const navigate = useNavigate();
  const { can } = usePermissions();
  const search = useSearch({ strict: false }) as { step?: string };
  useReachBreadcrumbs({ label: t('reach.setup.title') });

  const canUpdateSettings = can('reach_settings:update');
  const settings = useReachSettings();

  const completed = useMemo(() => {
    const done = new Set<SetupStep>();
    const s = settings.data;
    if (s?.senderCompanyName && s.senderAddress && s.optOutText) done.add('identity');
    if (s?.onboardingCompletedAt) done.add('done');
    return done;
  }, [settings.data]);

  const stepFromUrl = parseSetupStep(search.step);

  const goTo = (step: SetupStep) => void navigate({ to: '/weldreach/setup', search: { step } });

  // No step in the URL: open on the first step that is not done, once.
  const opened = useRef(false);
  const loaded = Boolean(settings.data);
  useEffect(() => {
    if (stepFromUrl || !loaded || opened.current) return;
    opened.current = true;
    const next = SETUP_STEPS.find((step) => !completed.has(step)) ?? 'done';
    void navigate({ to: '/weldreach/setup', search: { step: next }, replace: true });
  }, [stepFromUrl, loaded, completed, navigate]);

  if (settings.isError) {
    return (
      <DashboardPage title={t('reach.setup.title')}>
        <ErrorState onRetry={() => void settings.refetch()} />
      </DashboardPage>
    );
  }
  if (!stepFromUrl || !settings.data) {
    return <PageLoader fullScreen={false} label={t('reach.common.loading')} />;
  }

  return (
    <DashboardPage title={t('reach.setup.title')} description={t('reach.setup.description')} className="max-w-4xl">
      <Stepper current={stepFromUrl} completed={completed} onSelect={(step) => goTo(step)} />

      <Card className="py-0">
        <CardContent className="p-5 sm:p-6">
          {stepFromUrl === 'identity' && (
            <IdentityStep settings={settings.data} canUpdate={canUpdateSettings} onDone={() => goTo('done')} />
          )}
          {stepFromUrl === 'done' && (
            <DoneStep
              canFinish={canUpdateSettings}
              onBack={() => goTo('identity')}
              onFinished={() => void navigate({ to: '/weldreach' })}
            />
          )}
        </CardContent>
      </Card>
    </DashboardPage>
  );
}
