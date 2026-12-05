'use client';

import { useState } from 'react';
import { Button } from '@weldsuite/ui/components/button';
import { ActionDialog } from '@/components/billing/action-dialog';
import {
  dismissReport,
  markReportActioned,
  releaseHeldForm,
  suspendForm,
  suspendWorkspaceForms,
  unsuspendForm,
} from '@/actions/weldforms';
import { adminCopy, fill, pluralText } from '@/lib/i18n';

type Dialog = 'suspend' | 'unsuspend' | 'release' | 'dismiss' | 'actioned' | 'workspace' | null;

/**
 * The moderation buttons of one row: a form (public id), optionally the abuse
 * report it came from. Which buttons show follows the form's and the report's
 * state; staff who cannot write see none.
 */
export function ModerationActions({
  canWrite,
  publicId,
  workspaceId,
  workspaceName,
  suspended,
  held,
  linkExists = true,
  reportId,
  reportOpen = false,
}: Readonly<{
  canWrite: boolean;
  publicId: string;
  workspaceId: string;
  workspaceName: string | null;
  suspended: boolean;
  held: boolean;
  linkExists?: boolean;
  reportId?: string;
  reportOpen?: boolean;
}>) {
  const [dialog, setDialog] = useState<Dialog>(null);
  if (!canWrite) return null;
  const t = adminCopy().weldforms.actions;
  const close = () => setDialog(null);
  const workspace = workspaceName ?? workspaceId;

  const button = (label: string, kind: Exclude<Dialog, null>, destructive = false) => (
    <Button
      key={kind}
      size="sm"
      variant={destructive ? 'destructive' : 'outline'}
      className="h-7 px-2.5 text-xs"
      onClick={() => setDialog(kind)}
    >
      {label}
    </Button>
  );

  return (
    <div className="flex flex-wrap gap-1.5">
      {linkExists && !suspended && button(t.suspendForm, 'suspend', true)}
      {linkExists && suspended && button(t.unsuspend, 'unsuspend')}
      {linkExists && held && !suspended && button(t.release, 'release')}
      {reportId && reportOpen && button(t.dismiss, 'dismiss')}
      {reportId && reportOpen && button(t.markActioned, 'actioned')}
      {button(t.suspendWorkspace, 'workspace')}

      {dialog === 'suspend' && (
        <ActionDialog
          title={fill(t.suspendTitle, { id: publicId })}
          description={reportId ? t.suspendReportDescription : t.suspendDescription}
          submitLabel={t.suspendForm}
          destructive
          onClose={close}
          onSubmit={(reason) => suspendForm(publicId, reason, reportId)}
          successMessage={t.suspended}
        />
      )}
      {dialog === 'unsuspend' && (
        <ActionDialog
          title={fill(t.unsuspendTitle, { id: publicId })}
          description={t.unsuspendDescription}
          submitLabel={t.unsuspend}
          onClose={close}
          onSubmit={(reason) => unsuspendForm(publicId, reason)}
          successMessage={t.unsuspended}
        />
      )}
      {dialog === 'release' && (
        <ActionDialog
          title={fill(t.releaseTitle, { id: publicId })}
          description={t.releaseDescription}
          submitLabel={t.releaseSubmit}
          onClose={close}
          onSubmit={(reason) => releaseHeldForm(publicId, reason)}
          successMessage={t.released}
        />
      )}
      {dialog === 'dismiss' && reportId && (
        <ActionDialog
          title={t.dismissTitle}
          description={t.dismissDescription}
          submitLabel={t.dismissSubmit}
          onClose={close}
          onSubmit={(reason) => dismissReport(reportId, reason)}
          successMessage={t.dismissed}
        />
      )}
      {dialog === 'actioned' && reportId && (
        <ActionDialog
          title={t.actionedTitle}
          description={t.actionedDescription}
          submitLabel={t.markActioned}
          onClose={close}
          onSubmit={(reason) => markReportActioned(reportId, reason)}
          successMessage={t.actioned}
        />
      )}
      {dialog === 'workspace' && (
        <ActionDialog
          title={fill(t.workspaceTitle, { workspace })}
          description={t.workspaceDescription}
          submitLabel={t.workspaceSubmit}
          destructive
          onClose={close}
          onSubmit={(reason) => suspendWorkspaceForms(workspaceId, reason)}
          successMessage={(data) => pluralText(data.suspended, t.workspaceSuspended)}
        />
      )}
    </div>
  );
}
