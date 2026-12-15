
import * as React from 'react';
import { useAuth, useOrganization, useOrganizationList } from '@/lib/auth';
import { Button } from '@weldsuite/ui/components/button';
import { StepProgress } from '@weldsuite/ui/components/step-progress';
import { motion } from 'framer-motion';
import { Loader2 } from 'lucide-react';
import { useDatabaseStatus, useFinalizeOnboarding, useRetryProvisioning } from '@/hooks/use-onboarding';
import { getTranslations } from '@/lib/i18n';
import { workspacePath } from '@/lib/workspace-url';
import { useUploadSelfAvatar } from '@/hooks/queries/use-self-profile-queries';
import { takePendingProfilePicture } from '../profile-picture';
import { OnboardingFrame } from './onboarding-frame';

const MAX_POLL_ATTEMPTS = 90; // 3 minutes max

interface ProvisioningStep {
  id: string;
  label: string;
  status: 'pending' | 'in_progress' | 'completed';
}

interface ProvisioningScreenProps {
  /** Skip the initial retryProvisioning() call -- set true when rendered from the wizard (provisioning was just triggered) */
  skipRetry?: boolean;
  /** The new workspace's name, when the caller knows it; else the active workspace's. */
  workspaceName?: string;
}

function FailedNotice({ retrying, onRetry }: Readonly<{ retrying: boolean; onRetry: () => void }>) {
  const t = getTranslations('common');
  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      className="mt-10"
      role="alert"
    >
      <h2 className="text-sm font-semibold text-foreground">
        {t.onboarding.provisioning.failedTitle}
      </h2>
      <p className="mt-1.5 text-sm text-muted-foreground">
        {t.onboarding.provisioning.failedMessage}
      </p>
      <Button
        onClick={onRetry}
        disabled={retrying}
        className="mt-4"
      >
        {retrying ? (
          <Loader2 className="h-4 w-4 animate-spin" />
        ) : (
          t.onboarding.provisioning.tryAgain
        )}
      </Button>
    </motion.div>
  );
}

function TakingLongerNotice() {
  const t = getTranslations('common');
  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      className="mt-8"
    >
      <p className="text-sm text-muted-foreground">
        {t.onboarding.provisioning.takingLonger}{' '}
        <Button
          variant="link"
          onClick={() => window.location.reload()}
          className="h-auto p-0 font-medium text-foreground"
        >
          {t.onboarding.provisioning.refresh}
        </Button>
      </p>
    </motion.div>
  );
}

export function ProvisioningScreen({ skipRetry = false, workspaceName }: Readonly<ProvisioningScreenProps>) {
  const t = getTranslations('common');
  const { orgId } = useAuth();
  const { organization } = useOrganization();
  const name = (workspaceName ?? organization?.name ?? '').trim();
  const { setActive } = useOrganizationList();
  const [pollCount, setPollCount] = React.useState(0);
  const [retrying, setRetrying] = React.useState(false);
  const [steps, setSteps] = React.useState<ProvisioningStep[]>([
    {
      id: 'database',
      label: t.onboarding.provisioning.stepDatabase,
      status: 'in_progress',
    },
    {
      id: 'security',
      label: t.onboarding.provisioning.stepSecurity,
      status: 'pending',
    },
    {
      id: 'features',
      label: t.onboarding.provisioning.stepFeatures,
      status: 'pending',
    },
  ]);

  const retryMutation = useRetryProvisioning();
  const finalizeMutation = useFinalizeOnboarding();
  const uploadAvatar = useUploadSelfAvatar();

  // Poll database status with refetchInterval built into the hook
  const { data: dbStatus } = useDatabaseStatus(!!orgId);

  // Trigger provisioning on mount as fallback (only when rendered from page.tsx, not from wizard).
  const retryAttempted = React.useRef(false);
  React.useEffect(() => {
    if (skipRetry || retryAttempted.current) return;
    retryAttempted.current = true;
    retryMutation.mutateAsync().catch((err) => {
      console.warn('[Provisioning] Retry provisioning failed:', err);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [skipRetry]);

  // Track poll count for visual progress
  React.useEffect(() => {
    if (pollCount >= MAX_POLL_ATTEMPTS) return;
    const timer = setTimeout(() => {
      setPollCount((prev) => prev + 1);
    }, 2000);
    return () => clearTimeout(timer);
  }, [pollCount]);

  // Simulate progress through steps while actually waiting
  React.useEffect(() => {
    const progressTimer = setTimeout(() => {
      if (pollCount > 5) {
        setSteps((prev) =>
          prev.map((step) =>
            step.id === 'database' ? { ...step, status: 'completed' } : step
          )
        );
        setSteps((prev) =>
          prev.map((step) =>
            step.id === 'security' ? { ...step, status: 'in_progress' } : step
          )
        );
      }
      if (pollCount > 10) {
        setSteps((prev) =>
          prev.map((step) =>
            step.id === 'security' ? { ...step, status: 'completed' } : step
          )
        );
        setSteps((prev) =>
          prev.map((step) =>
            step.id === 'features' ? { ...step, status: 'in_progress' } : step
          )
        );
      }
    }, 100);

    return () => clearTimeout(progressTimer);
  }, [pollCount]);

  // Handle finalization when DB is ready
  const finalizationTriggered = React.useRef(false);
  React.useEffect(() => {
    if (!dbStatus?.provisioned || !dbStatus?.migrated || finalizationTriggered.current) return;
    finalizationTriggered.current = true;

    void (async () => {
      // Finalize onboarding (mark complete, install apps)
      try {
        await finalizeMutation.mutateAsync();
      } catch (err) {
        console.error('[Provisioning] Error finalizing onboarding:', err);
      }

      // The profile picture picked during signup: the avatar upload is a
      // workspace route, so it waited until now. A failure leaves the
      // account's own picture; it can be changed in Settings.
      const picture = takePendingProfilePicture();
      if (picture) {
        try {
          await uploadAvatar.mutateAsync({ file: picture, fileName: 'profile-picture' });
        } catch (err) {
          console.warn('[Provisioning] Could not upload the profile picture:', err);
        }
      }

      // Mark all steps as completed
      setSteps((prev) =>
        prev.map((step) => ({ ...step, status: 'completed' as const }))
      );

      // Enforce org-scoped session before redirect
      if (orgId && setActive) {
        try {
          await setActive({ organization: orgId });
        } catch (err) {
          console.error('[Provisioning] Error setting active org:', err);
        }
      }

      // Hard redirect to ensure fresh cookies are sent to the server
      setTimeout(() => {
        window.location.href = orgId ? workspacePath(orgId, '/') : '/';
      }, 1000);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dbStatus?.provisioned, dbStatus?.migrated, orgId]);

  // Terminal failure reported by the backend — let the user retry instead of
  // spinning forever or being dropped into a half-built workspace.
  const isFailed = !!dbStatus?.failed && !dbStatus?.provisioned;

  const handleRetry = async () => {
    if (retrying) return;
    setRetrying(true);
    finalizationTriggered.current = false;
    try {
      await retryMutation.mutateAsync();
    } catch (err) {
      console.warn('[Provisioning] Retry provisioning failed:', err);
    } finally {
      setRetrying(false);
      setPollCount(0); // restart the progress/timeout window
    }
  };

  const copy = t.onboarding.provisioning;
  const title = name ? copy.titleNamed.replace('{name}', name) : copy.title;
  const completed = steps.filter((step) => step.status === 'completed').length;
  const current = steps.find((step) => step.status === 'in_progress');
  const position = Math.min(completed + 1, steps.length);
  const stepCount = copy.stepCount.replace('{current}', String(position)).replace('{total}', String(steps.length));

  return (
    <OnboardingFrame>
      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.4 }}
        className="flex w-full max-w-sm flex-col items-center text-center"
      >
        <h1 className="text-2xl font-semibold tracking-tight text-foreground">{title}</h1>
        <p className="mt-2 text-sm text-muted-foreground">{copy.subtitle}</p>

        {isFailed ? (
          <FailedNotice retrying={retrying} onRetry={handleRetry} />
        ) : (
          <>
            {/* A step lasts about ten seconds (the polls above move them on). */}
            <StepProgress
              steps={steps.length}
              completed={completed}
              stepSeconds={10}
              label={title}
              valueText={stepCount}
              className="mt-10"
            />
            <div role="status" className="mt-3 flex w-full items-center justify-between gap-4 text-xs text-muted-foreground">
              <span className="truncate">{current ? `${current.label}…` : copy.opening}</span>
              <span className="shrink-0 tabular-nums">{stepCount}</span>
            </div>
            {pollCount >= MAX_POLL_ATTEMPTS && <TakingLongerNotice />}
          </>
        )}
      </motion.div>
    </OnboardingFrame>
  );
}
