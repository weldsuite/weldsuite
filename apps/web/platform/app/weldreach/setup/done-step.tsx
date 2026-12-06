import { toast } from 'sonner';
import { useTranslations } from '@weldsuite/i18n/client';
import { useUpdateReachSettings } from '@/hooks/queries/use-reach-queries';
import { reachErrorMessage } from '@/lib/reach/errors';
import { StepFooter, StepFrame } from './setup-shell';

export function DoneStep({
  canFinish,
  onBack,
  onFinished,
}: Readonly<{
  canFinish: boolean;
  onBack: () => void;
  onFinished: () => void;
}>) {
  const t = useTranslations();
  const update = useUpdateReachSettings();

  const finish = async () => {
    try {
      await update.mutateAsync({ completeOnboarding: true });
      onFinished();
    } catch (error) {
      toast.error(reachErrorMessage(error, t));
    }
  };

  return (
    <StepFrame title={t('reach.setup.done.title')} description={t('reach.setup.done.description')}>
      <StepFooter
        onBack={onBack}
        onNext={() => void finish()}
        nextDisabled={!canFinish}
        nextBusy={update.isPending}
        nextLabel={update.isPending ? t('reach.setup.done.finishing') : t('reach.setup.done.finish')}
      />
    </StepFrame>
  );
}
