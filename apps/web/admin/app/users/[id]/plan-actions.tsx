'use client';

import { useState } from 'react';
import { Button } from '@weldsuite/ui/components/button';
import { ChangePlanDialog, EndCompDialog, type PlanDialogWorkspace } from '@/components/billing/change-plan-dialog';
import type { PlanOption } from '@/lib/billing-types';
import { mollieBillingCopy } from '@/lib/mollie-billing-copy';

/**
 * Change plan, and End comp while the workspace is comped, under one of the
 * user's workspaces (ADR BILL-021): the same dialogs as on the workspace page.
 */
export function PlanActions({
  workspace,
  plans,
}: Readonly<{
  workspace: PlanDialogWorkspace;
  plans: PlanOption[];
}>) {
  const c = mollieBillingCopy();
  const [dialog, setDialog] = useState<'change' | 'end-comp' | null>(null);

  return (
    <>
      {workspace.billing.comp && (
        <Button type="button" size="sm" variant="outline" onClick={() => setDialog('end-comp')}>
          {c.planDialog.endComp.title}
        </Button>
      )}
      <Button type="button" size="sm" variant="outline" onClick={() => setDialog('change')}>
        {c.planDialog.title}
      </Button>
      {dialog === 'change' && <ChangePlanDialog workspace={workspace} plans={plans} onClose={() => setDialog(null)} />}
      {dialog === 'end-comp' && <EndCompDialog workspace={workspace} onClose={() => setDialog(null)} />}
    </>
  );
}
