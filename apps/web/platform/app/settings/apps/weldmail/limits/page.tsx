import type { ReactNode } from 'react';
import { Gauge } from 'lucide-react';
import type {
  OutboundState,
  OutboundUsage,
  OutboundUsageWindow,
} from '@weldsuite/app-api-client/schemas/outbound-mail';
import { Alert, AlertDescription, AlertTitle } from '@weldsuite/ui/components/alert';
import { Badge } from '@weldsuite/ui/components/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@weldsuite/ui/components/card';
import { Progress } from '@weldsuite/ui/components/progress';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@weldsuite/ui/components/table';
import { EmptyStateIllustration } from '@/components/entity-list';
import { useMailSendingUsage } from '@/hooks/queries/use-mail-sending-queries';
import { usePersonalWorkspace } from '@/hooks/use-personal-workspace';
import { useI18n } from '@/lib/i18n/provider';
import { Link } from '@/lib/router';
import { cn } from '@/lib/utils';
import { meterPercent, meterTone, type MeterTone } from './usage-meter';
import { SettingsTabMetersSkeleton } from '../../skeletons';

const HELP_URL = 'https://help.weldsuite.eu/weldmail/sending-limits';

const STATE_BADGE: Record<OutboundState, 'success' | 'warning' | 'destructive'> = {
  active: 'success',
  restricted: 'warning',
  hold: 'warning',
  suspended: 'destructive',
};

const TONE_CLASS: Record<MeterTone, string> = {
  ok: '',
  warning: '[&_[data-slot=progress-indicator]]:bg-amber-500',
  full: '[&_[data-slot=progress-indicator]]:bg-red-500',
};

interface Labels {
  usedOf: string;
  usedOnly: string;
}

function fill(template: string, values: Record<string, string>): string {
  let out = template;
  for (const [key, value] of Object.entries(values)) out = out.replaceAll(`{${key}}`, value);
  return out;
}

/** One window: a label, "used of limit" and a bar that fills up. */
function Meter({
  label,
  hint,
  hideLabel,
  window,
  format,
  labels,
}: Readonly<{
  label: string;
  /** The column header already names the window: keep the label for screen readers only. */
  hideLabel?: boolean;
  hint?: string;
  /** `limit: null` means no cap: only the count is shown. */
  window: { used: number; limit: number | null };
  format: (n: number) => string;
  labels: Labels;
}>) {
  const { used, limit } = window;
  const text =
    limit === null
      ? fill(labels.usedOnly, { used: format(used) })
      : fill(labels.usedOf, { used: format(used), limit: format(limit) });
  return (
    <div className="space-y-1.5">
      <div className="flex items-baseline justify-between gap-3 text-sm">
        <span className={cn('font-medium', hideLabel && 'sr-only')}>{label}</span>
        <span className="tabular-nums text-muted-foreground">{text}</span>
      </div>
      {limit === null ? null : (
        <Progress
          value={meterPercent(used, limit)}
          aria-label={`${label}: ${text}`}
          className={cn('h-1.5', TONE_CLASS[meterTone(used, limit)])}
        />
      )}
      {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

function Fact({ label, children, hint }: Readonly<{ label: string; children: ReactNode; hint: string }>) {
  return (
    <Card>
      <CardContent className="space-y-1.5">
        <p className="text-sm text-muted-foreground">{label}</p>
        <div className="text-lg font-semibold">{children}</div>
        <p className="text-xs text-muted-foreground">{hint}</p>
      </CardContent>
    </Card>
  );
}

function Delivery({ label, value, hint }: Readonly<{ label: string; value: string; hint?: string }>) {
  return (
    <div className="rounded-lg border p-3">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-1 text-xl font-semibold tabular-nums">{value}</p>
      {hint ? <p className="mt-1 text-xs text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

function asWindow(w: OutboundUsageWindow): { used: number; limit: number } {
  return { used: w.used, limit: w.limit };
}

export default function MailSendingLimitsSettingsPage() {
  const { t, language } = useI18n();
  const tl = t.settings.weldmail.limits;
  const { data: usage, isLoading } = useMailSendingUsage();
  const number = new Intl.NumberFormat(language);
  const format = (n: number) => number.format(n);

  if (isLoading) return <SettingsTabMetersSkeleton />;

  if (!usage) {
    return (
      <div className="flex flex-col items-center justify-center py-16">
        <EmptyStateIllustration>
          <Gauge className="h-16 w-16 text-muted-foreground/50" />
        </EmptyStateIllustration>
        <h3 className="mb-1 text-lg font-medium">{tl.unavailableTitle}</h3>
        <p className="max-w-md text-center text-sm text-muted-foreground">{tl.unavailableDescription}</p>
      </div>
    );
  }

  return <LimitsContent usage={usage} format={format} />;
}

function LimitsContent({ usage, format }: Readonly<{ usage: OutboundUsage; format: (n: number) => string }>) {
  const { t } = useI18n();
  const tl = t.settings.weldmail.limits;
  const labels: Labels = { usedOf: tl.usedOf, usedOnly: tl.usedOnly };
  const { workspace, deliveries7d } = usage;
  const { isPersonal } = usePersonalWorkspace();
  const reason = usage.stateReason?.trim();

  return (
    <div className="max-w-4xl space-y-4">
      <p className="text-sm text-muted-foreground">
        {tl.description}{' '}
        <a
          href={HELP_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="font-medium text-foreground underline underline-offset-2 hover:no-underline"
        >
          {tl.learnMore}
        </a>
      </p>

      {usage.mode === 'shadow' ? (
        <Alert>
          <AlertDescription>{tl.shadowNote}</AlertDescription>
        </Alert>
      ) : null}

      <div className="grid gap-4 sm:grid-cols-2">
        <Fact label={tl.trustLevel} hint={tl.trustHint[usage.trustLevel]}>
          {tl.trust[usage.trustLevel]}
        </Fact>
        <Fact label={tl.status} hint={reason || tl.stateHint[usage.state]}>
          <Badge variant={STATE_BADGE[usage.state]}>{tl.state[usage.state]}</Badge>
        </Fact>
      </div>

      {usage.coldOutreachCapped ? (
        <Alert>
          <AlertTitle>{tl.coldCappedTitle}</AlertTitle>
          <AlertDescription>
            <p>{tl.coldCappedDescription}</p>
            {/* A business app: private plans don't have it. */}
            {!isPersonal && (
              <Link
                href="/appstore/weldreach"
                className="font-medium text-foreground underline underline-offset-2 hover:no-underline"
              >
                {tl.requestWeldReach}
              </Link>
            )}
          </AlertDescription>
        </Alert>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle>{tl.usageTitle}</CardTitle>
          <CardDescription>
            {tl.usageDescription}{' '}
            {fill(tl.perMessageLimit, { limit: format(usage.limits.recipientsPerMessage) })}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <Meter
            label={tl.workspaceRecipients}
            hint={fill(tl.workspaceRecipientsHint, { count: format(workspace.hour) })}
            window={asWindow(workspace.day)}
            format={format}
            labels={labels}
          />
          <Meter
            label={tl.newContacts}
            hint={tl.newContactsHint}
            window={asWindow(workspace.firstContactDay)}
            format={format}
            labels={labels}
          />
          <Meter
            label={tl.thisMonth}
            hint={workspace.month.limit === null ? tl.noMonthlyCap : undefined}
            window={workspace.month}
            format={format}
            labels={labels}
          />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{tl.perAddressTitle}</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="overflow-clip rounded-lg border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{tl.address}</TableHead>
                  <TableHead>{tl.perHour}</TableHead>
                  <TableHead>{tl.perDay}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {usage.senders.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={3} className="h-24 text-center text-sm text-muted-foreground">
                      {tl.noAddresses}
                    </TableCell>
                  </TableRow>
                ) : (
                  usage.senders.map((sender) => (
                    <TableRow key={sender.email}>
                      <TableCell className="max-w-0 truncate font-medium" title={sender.email}>
                        {sender.email}
                      </TableCell>
                      <TableCell>
                        <Meter label={tl.perHour} hideLabel window={asWindow(sender.hour)} format={format} labels={labels} />
                      </TableCell>
                      <TableCell>
                        <Meter label={tl.perDay} hideLabel window={asWindow(sender.day)} format={format} labels={labels} />
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{tl.deliveriesTitle}</CardTitle>
          <CardDescription>{tl.deliveriesNote}</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
            <Delivery label={tl.delivered} value={format(deliveries7d.delivered)} />
            <Delivery label={tl.hardBounces} value={format(deliveries7d.hardBounces)} hint={tl.hardBouncesHint} />
            <Delivery label={tl.softBounces} value={format(deliveries7d.softBounces)} hint={tl.softBouncesHint} />
            <Delivery label={tl.complaints} value={format(deliveries7d.complaints)} hint={tl.complaintsHint} />
            <Delivery label={tl.rejected} value={format(deliveries7d.rejected)} hint={tl.rejectedHint} />
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
