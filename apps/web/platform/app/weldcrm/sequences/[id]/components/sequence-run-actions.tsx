import { toast } from 'sonner';
import { Button } from '@weldsuite/ui/components/button';
import { useTranslations } from '@weldsuite/i18n/client';
import { getLocale } from '@weldsuite/i18n';
import {
  useLaunchSequence,
  usePauseSequence,
  useResumeSequence,
} from '@/hooks/queries/use-sequences-queries';
import { serverMessage } from '../../sequence-errors';

/**
 * Launch, pause and resume of a whole sequence, with their toasts. Shared by the
 * editor page and the People page so both behave the same: a failed call shows
 * the server's reason (a sequence that is not active cannot be paused, a step
 * that is not set up blocks a launch) instead of a generic message.
 */
export function useSequenceRunActions(sequenceId: string) {
  const t = useTranslations();
  const language = getLocale();
  const launchSequence = useLaunchSequence();
  const pauseSequence = usePauseSequence();
  const resumeSequence = useResumeSequence();

  /** Resolves to the number of people activated, or `null` when the launch failed. */
  const launch = async (): Promise<number | null> => {
    try {
      const result = await launchSequence.mutateAsync(sequenceId);
      const count = result.data?.activated || 0;
      const key = new Intl.PluralRules(language).select(count) === 'one' ? 'launchedSuccess' : 'launchedSuccessPlural';
      toast.success(t(`crm.sequenceEditorPage.${key}`, { count }));
      return count;
    } catch (err) {
      toast.error(serverMessage(err, t('crm.sequenceEditorPage.launchFailed')));
      return null;
    }
  };

  const pause = async () => {
    try {
      await pauseSequence.mutateAsync(sequenceId);
      toast.success(t('crm.sequenceEditorPage.pausedSuccess'));
    } catch (err) {
      toast.error(serverMessage(err, t('crm.sequenceEditorPage.pauseFailed')));
    }
  };

  // Resume = set the sequence back to active AND start its pending enrollments.
  // (`/start` alone only re-triggers already-active enrollments and left the
  // sequence paused.)
  const resume = async () => {
    try {
      await resumeSequence.mutateAsync(sequenceId);
      toast.success(t('crm.sequenceEditorPage.resumedSuccess'));
    } catch (err) {
      toast.error(serverMessage(err, t('crm.sequenceEditorPage.resumeFailed')));
    }
  };

  return {
    launch,
    pause,
    resume,
    isLaunching: launchSequence.isPending,
    isPausing: pauseSequence.isPending,
    isResuming: resumeSequence.isPending,
  };
}

export type SequenceRunActions = ReturnType<typeof useSequenceRunActions>;

interface SequenceRunButtonsProps {
  status: string;
  actions: Pick<SequenceRunActions, 'pause' | 'resume' | 'isPausing' | 'isResuming'>;
}

/** Pause for an active sequence, Resume for a paused one; nothing for a draft. */
export function SequenceRunButtons({ status, actions }: Readonly<SequenceRunButtonsProps>) {
  const t = useTranslations();
  if (status === 'active') {
    return (
      <Button size="sm" variant="outline" onClick={actions.pause} disabled={actions.isPausing}>
        {t('crm.sequenceEditorPage.buttonPause')}
      </Button>
    );
  }
  if (status === 'paused') {
    return (
      <Button size="sm" onClick={actions.resume} disabled={actions.isResuming}>
        {t('crm.sequenceEditorPage.buttonResume')}
      </Button>
    );
  }
  return null;
}
