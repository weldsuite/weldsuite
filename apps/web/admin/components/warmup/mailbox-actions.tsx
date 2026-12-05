'use client';

import { useState } from 'react';
import { Button } from '@weldsuite/ui/components/button';
import { ActionDialog } from '@/components/billing/action-dialog';
import { pauseWarmupMailbox, resumeWarmupMailbox } from '@/actions/warmup-network';
import { STAFF_PAUSE_REASON, canPause, canResume, type PoolStatus } from '@/lib/warmup-network';
import { adminCopy, fill } from '@/lib/i18n';

type Action = 'pause' | 'resume';

/** Resume wins for a paused mailbox; otherwise pause, when the status allows it. */
function actionFor(status: PoolStatus): Action | null {
  if (canResume(status)) return 'resume';
  return canPause(status) ? 'pause' : null;
}

/** Pause or resume one pool mailbox's warmup. Renders nothing for staff who cannot write or a status that allows neither. */
export function MailboxWarmupActions({
  mailbox,
  canWrite,
}: Readonly<{
  mailbox: { id: string; email: string; status: PoolStatus; pausedReason: string | null };
  canWrite: boolean;
}>) {
  const [dialog, setDialog] = useState<Action | null>(null);

  const action = actionFor(mailbox.status);
  if (!canWrite || !action) return null;
  const t = adminCopy().warmup.actions;
  const pauseLabel = fill(t.pauseLabel, { email: mailbox.email });
  const resumeLabel = fill(t.resumeLabel, { email: mailbox.email });

  return (
    <>
      <Button
        size="sm"
        variant="outline"
        className="h-7 px-2.5 text-xs"
        onClick={() => setDialog(action)}
        aria-label={action === 'pause' ? pauseLabel : resumeLabel}
      >
        {action === 'pause' ? t.pause : t.resume}
      </Button>

      {dialog === 'pause' && (
        <ActionDialog
          title={pauseLabel}
          description={t.pauseDescription}
          submitLabel={t.pauseSubmit}
          destructive
          onClose={() => setDialog(null)}
          onSubmit={(reason) => pauseWarmupMailbox(mailbox.id, reason)}
          successMessage={t.paused}
        />
      )}

      {dialog === 'resume' && (
        <ActionDialog
          title={resumeLabel}
          description={mailbox.pausedReason === STAFF_PAUSE_REASON ? t.resumeStaffPaused : t.resumeOtherPaused}
          submitLabel={t.resumeSubmit}
          onClose={() => setDialog(null)}
          onSubmit={(reason) => resumeWarmupMailbox(mailbox.id, reason)}
          successMessage={t.resumed}
        />
      )}
    </>
  );
}
