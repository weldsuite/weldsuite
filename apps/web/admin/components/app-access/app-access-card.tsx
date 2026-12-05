'use client';

import { useState, useTransition } from 'react';
import { useRouter } from '@/lib/navigation';
import { ShieldCheck } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@weldsuite/ui/components/button';
import { Card, CardContent } from '@weldsuite/ui/components/card';
import { Checkbox } from '@weldsuite/ui/components/checkbox';
import { Input } from '@weldsuite/ui/components/input';
import { Label } from '@weldsuite/ui/components/label';
import { Textarea } from '@weldsuite/ui/components/textarea';
import { ActionDialog, Field } from '@/components/billing/action-dialog';
import {
  approveAppAccess,
  rejectAppAccess,
  revokeAppAccess,
  suspendAppAccess,
  unsuspendAppAccess,
  updateAppAccessLimits,
  updateAppAccessNotes,
  type AppAccessActionData,
} from '@/actions/app-access';
import type { ActionResult } from '@/actions/workspaces';
import {
  WELDREACH_APP_CODE,
  availableActions,
  formatAgainstLimit,
  formatCount,
  formatRate,
  limitsToFormValues,
  rate,
  type AccessAction,
  type LimitsFormValues,
  type ReachUsage,
} from '@/lib/app-access';
import type { AppAccessDetail } from '@/lib/app-access-data';
import { formatDateTime } from '@/lib/billing-format';
import { adminCopy, fill } from '@/lib/i18n';
import { RequestAnswers } from './request-answers';
import { AccessStatusBadge } from './status-badge';

/** One workspace's access to one on-request app: the request, the limits, the usage, and the decisions. */
export function AppAccessCard({
  workspaceId,
  appCode,
  appName,
  access,
  usage,
  canWrite,
}: Readonly<{
  workspaceId: string;
  appCode: string;
  appName: string;
  /** Null when the workspace never asked (staff can still grant it). */
  access: AppAccessDetail | null;
  /** Only for WeldReach, and only when there is something to count. */
  usage?: ReachUsage;
  canWrite: boolean;
}>) {
  const t = adminCopy().appAccess;
  const status = access?.status ?? 'none';
  const actions = availableActions(status);
  const [dialog, setDialog] = useState<AccessAction | null>(null);

  return (
    <Card className="py-4">
      <CardContent className="space-y-5 px-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-muted-foreground" />
            <h2 className="text-sm font-medium">{fill(t.title, { app: appName })}</h2>
            <AccessStatusBadge status={status} />
          </div>
          {canWrite && actions.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              {actions.map((action) => (
                <Button
                  key={action}
                  size="sm"
                  variant={action === 'approve' || action === 'unsuspend' ? 'default' : 'outline'}
                  className={
                    action === 'reject' || action === 'revoke'
                      ? 'border-destructive/40 text-destructive hover:bg-destructive/10 hover:text-destructive'
                      : undefined
                  }
                  onClick={() => setDialog(action)}
                >
                  {t.actions[action]}
                </Button>
              ))}
            </div>
          )}
        </div>

        {access ? (
          <StatusLines access={access} />
        ) : (
          <p className="text-sm text-muted-foreground">{fill(t.notRequested, { app: appName })}</p>
        )}

        {access?.request && (
          <Section title={t.sections.request}>
            <RequestAnswers request={access.request} requestedByEmail={access.requestedByEmail} />
          </Section>
        )}

        {access && appCode === WELDREACH_APP_CODE && (
          <Section title={t.sections.limitsAndUsage}>
            <UsageGrid access={access} usage={usage} />
            <LimitsForm workspaceId={workspaceId} appCode={appCode} access={access} canWrite={canWrite} />
          </Section>
        )}

        {access && <BillingLine access={access} />}

        {access && <NotesForm workspaceId={workspaceId} appCode={appCode} access={access} canWrite={canWrite} />}

        {access && (
          <p className="text-xs text-muted-foreground">{t.cacheNote}</p>
        )}
      </CardContent>

      {dialog && (
        <StatusDialog
          action={dialog}
          workspaceId={workspaceId}
          appCode={appCode}
          appName={appName}
          onClose={() => setDialog(null)}
        />
      )}
    </Card>
  );
}

/** What each decision runs, and whether its button is destructive. The text comes from `appAccess.dialogs`. */
const ACTION_RUN: Record<
  AccessAction,
  {
    destructive?: boolean;
    run: (workspaceId: string, appCode: string, reason: string) => Promise<ActionResult<AppAccessActionData>>;
  }
> = {
  approve: { run: approveAppAccess },
  reject: { destructive: true, run: rejectAppAccess },
  suspend: { destructive: true, run: suspendAppAccess },
  unsuspend: { run: unsuspendAppAccess },
  revoke: { destructive: true, run: revokeAppAccess },
};

function StatusDialog({
  action,
  workspaceId,
  appCode,
  appName,
  onClose,
}: Readonly<{
  action: AccessAction;
  workspaceId: string;
  appCode: string;
  appName: string;
  onClose: () => void;
}>) {
  const t = adminCopy().appAccess;
  const copy = t.dialogs[action];
  const behaviour = ACTION_RUN[action];
  return (
    <ActionDialog
      title={fill(copy.title, { app: appName })}
      description={copy.description}
      submitLabel={t.actions[action]}
      destructive={behaviour.destructive}
      onClose={onClose}
      onSubmit={(reason) => behaviour.run(workspaceId, appCode, reason)}
      successMessage={copy.success}
    />
  );
}

function Section({ title, children }: Readonly<{ title: string; children: React.ReactNode }>) {
  return (
    <section className="space-y-3 border-t pt-4">
      <h3 className="text-xs uppercase tracking-wide text-muted-foreground">{title}</h3>
      {children}
    </section>
  );
}

function StatusLines({ access }: Readonly<{ access: AppAccessDetail }>) {
  const t = adminCopy().appAccess;
  const lines: string[] = [];
  if (access.requestedAt) {
    const date = formatDateTime(access.requestedAt);
    lines.push(
      access.requestedByEmail
        ? fill(t.requestedBy, { date, email: access.requestedByEmail })
        : fill(t.requested, { date }),
    );
  }
  if (access.reviewedAt) {
    const date = formatDateTime(access.reviewedAt);
    lines.push(
      access.reviewedBy ? fill(t.lastDecisionBy, { date, email: access.reviewedBy }) : fill(t.lastDecision, { date }),
    );
  }
  return (
    <div className="space-y-1 text-sm text-muted-foreground">
      {lines.map((line) => (
        <p key={line}>{line}</p>
      ))}
      {access.status === 'rejected' && access.rejectionReason && (
        <p className="text-foreground">
          {t.reasonShown} <span className="italic">“{access.rejectionReason}”</span>
        </p>
      )}
      {access.status === 'suspended' && access.suspendedReason && (
        <p className="text-foreground">
          {t.reasonShown} <span className="italic">“{access.suspendedReason}”</span>
        </p>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Usage against the limits
// ---------------------------------------------------------------------------

function UsageGrid({ access, usage }: Readonly<{ access: AppAccessDetail; usage?: ReachUsage }>) {
  const limits = access.limits;
  const u = usage;
  const bounceRate = rate(u?.bounced7d ?? null, u?.sent7d ?? null);
  const replyRate = rate(u?.replies7d ?? null, u?.sent7d ?? null);
  const over = (used: number | null | undefined, limit: number) => used !== null && used !== undefined && used > limit;
  const t = adminCopy().appAccess.usage;
  return (
    <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
      <Stat label={t.domains} value={formatAgainstLimit(u?.domains ?? null, limits.maxDomains)} warn={over(u?.domains, limits.maxDomains)} />
      <Stat
        label={t.mailboxes}
        value={formatAgainstLimit(u?.mailboxes ?? null, limits.maxMailboxes)}
        warn={over(u?.mailboxes, limits.maxMailboxes)}
      />
      <Stat
        label={t.sent24h}
        value={formatAgainstLimit(u?.sent24h ?? null, limits.maxDailySends)}
        warn={over(u?.sent24h, limits.maxDailySends)}
      />
      <Stat label={t.sent7d} value={formatCount(u?.sent7d ?? null)} />
      <Stat label={t.bounceRate} value={formatRate(bounceRate)} warn={bounceRate !== null && bounceRate > 0.05} />
      <Stat label={t.replyRate} value={formatRate(replyRate)} />
    </div>
  );
}

function Stat({ label, value, warn }: Readonly<{ label: string; value: string; warn?: boolean }>) {
  return (
    <div className="rounded-md border px-3 py-2">
      <div className="text-xs uppercase tracking-wide text-muted-foreground">{label}</div>
      <div className={`mt-0.5 text-lg font-semibold tabular-nums ${warn ? 'text-destructive' : ''}`}>{value}</div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Limits
// ---------------------------------------------------------------------------

function LimitsForm({
  workspaceId,
  appCode,
  access,
  canWrite,
}: Readonly<{ workspaceId: string; appCode: string; access: AppAccessDetail; canWrite: boolean }>) {
  const router = useRouter();
  const copy = adminCopy();
  const t = copy.appAccess.limits;
  const saved = limitsToFormValues(access.limits);
  const [values, setValues] = useState<LimitsFormValues>(saved);
  const [isPending, startTransition] = useTransition();
  const dirty = JSON.stringify(values) !== JSON.stringify(saved);
  const set = <K extends keyof LimitsFormValues>(key: K, value: LimitsFormValues[K]) =>
    setValues((prev) => ({ ...prev, [key]: value }));
  const idBase = `limits-${access.id}`;

  const save = () =>
    startTransition(async () => {
      const result = await updateAppAccessLimits(workspaceId, appCode, values);
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      toast.success(t.saved);
      // Show what was stored (domains are lowercased and de-duplicated on save).
      setValues(limitsToFormValues(result.data.access.limits));
      router.refresh();
    });

  return (
    <div className="space-y-3">
      {access.limitsUnset && (
        <p className="text-xs text-muted-foreground">{t.unset}</p>
      )}
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label={t.maxDomains} htmlFor={`${idBase}-domains`}>
          <Input
            id={`${idBase}-domains`}
            inputMode="numeric"
            value={values.maxDomains}
            disabled={!canWrite}
            onChange={(e) => set('maxDomains', e.target.value)}
          />
        </Field>
        <Field label={t.maxMailboxes} htmlFor={`${idBase}-mailboxes`}>
          <Input
            id={`${idBase}-mailboxes`}
            inputMode="numeric"
            value={values.maxMailboxes}
            disabled={!canWrite}
            onChange={(e) => set('maxMailboxes', e.target.value)}
          />
        </Field>
        <Field label={t.maxDailySends} htmlFor={`${idBase}-sends`}>
          <Input
            id={`${idBase}-sends`}
            inputMode="numeric"
            value={values.maxDailySends}
            disabled={!canWrite}
            onChange={(e) => set('maxDailySends', e.target.value)}
          />
        </Field>
      </div>

      <Label className="flex cursor-pointer items-start gap-3 rounded-md border p-3 font-normal">
        <Checkbox
          checked={values.allowConsumerRecipients}
          disabled={!canWrite}
          onCheckedChange={(v) => set('allowConsumerRecipients', v === true)}
          className="mt-0.5"
        />
        <div>
          <div className="text-sm font-medium">{t.allowConsumer}</div>
          <div className="text-xs text-muted-foreground">{t.allowConsumerHint}</div>
        </div>
      </Label>

      <Field label={t.forceAllow} htmlFor={`${idBase}-force`} hint={t.forceAllowHint}>
        <Textarea
          id={`${idBase}-force`}
          value={values.forceAllowDomains}
          disabled={!canWrite}
          onChange={(e) => set('forceAllowDomains', e.target.value)}
          rows={3}
          className="font-mono text-xs"
          placeholder="getacme.com"
        />
      </Field>

      {canWrite && (
        <div className="flex items-center gap-2">
          <Button size="sm" disabled={isPending || (!dirty && !access.limitsUnset)} onClick={save}>
            {isPending ? copy.shared.saving : t.save}
          </Button>
          {dirty && (
            <Button size="sm" variant="ghost" disabled={isPending} onClick={() => setValues(saved)}>
              {t.reset}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Billing and notes
// ---------------------------------------------------------------------------

function BillingLine({ access }: Readonly<{ access: AppAccessDetail }>) {
  const t = adminCopy().appAccess;
  return (
    <Section title={t.sections.billing}>
      <p className="text-sm">
        <span className={access.billingStatus === 'past_due' ? 'text-destructive' : undefined}>
          {t.billing[access.billingStatus]}
        </span>
        {access.billingStatusAt && (
          <span className="text-muted-foreground">
            {fill(t.billing.since, { date: formatDateTime(access.billingStatusAt) })}
          </span>
        )}
        {access.hasSubscription && <span className="text-muted-foreground">{t.billing.stripeLinked}</span>}
      </p>
      <p className="text-xs text-muted-foreground">{t.billing.note}</p>
    </Section>
  );
}

function NotesForm({
  workspaceId,
  appCode,
  access,
  canWrite,
}: Readonly<{ workspaceId: string; appCode: string; access: AppAccessDetail; canWrite: boolean }>) {
  const router = useRouter();
  const copy = adminCopy();
  const t = copy.appAccess;
  const [notes, setNotes] = useState(access.reviewNotes ?? '');
  const [isPending, startTransition] = useTransition();
  const dirty = notes.trim() !== (access.reviewNotes ?? '').trim();

  const save = () =>
    startTransition(async () => {
      const result = await updateAppAccessNotes(workspaceId, appCode, notes);
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      toast.success(t.notes.saved);
      router.refresh();
    });

  return (
    <Section title={t.sections.notes}>
      <Textarea
        value={notes}
        disabled={!canWrite}
        onChange={(e) => setNotes(e.target.value)}
        rows={3}
        maxLength={4000}
        placeholder={t.notes.placeholder}
        aria-label={t.sections.notes}
      />
      {canWrite && (
        <Button size="sm" variant="outline" disabled={isPending || !dirty} onClick={save}>
          {isPending ? copy.shared.saving : t.notes.save}
        </Button>
      )}
    </Section>
  );
}
