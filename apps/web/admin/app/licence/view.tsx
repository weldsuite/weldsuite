import { KeyRound, TriangleAlert } from 'lucide-react';
import { Badge } from '@weldsuite/ui/components/badge';
import { Card, CardContent } from '@weldsuite/ui/components/card';
import { FieldGrid } from '@weldsuite/ui/components/field-grid';
import { PageBody, PageContent, PageHeading } from '@/components/shell/admin-shell';
import { LicenceApplyForm } from '@/components/licence/apply-form';
import { Section } from '@/components/warmup/parts';
import { formatDateTime } from '@/lib/billing-format';
import { adminCopy, fill } from '@/lib/i18n';
import {
  daysLeftText,
  licenceFormState,
  licenceSourceLabel,
  licenceStateLabel,
  licenceStateVariant,
  modulesText,
  seatsText,
  type LicenceStatus,
} from '@/lib/licence';
import type { LicencePageData } from './data';

/** The state, with one line on what it means for the install. */
function stateHint(status: LicenceStatus): string {
  const t = adminCopy().licence.stateHints;
  if (status.state === 'grace') {
    return fill(t.grace, { readOnlyAt: formatDateTime(status.licence?.readOnlyAt) });
  }
  return t[status.state];
}

function StatusSection({ status }: Readonly<{ status: LicenceStatus }>) {
  const t = adminCopy().licence;
  const { licence } = status;
  const fields = [
    {
      label: t.fields.state,
      value: <Badge variant={licenceStateVariant(status.state)}>{licenceStateLabel(status.state)}</Badge>,
    },
    { label: t.fields.source, value: licenceSourceLabel(status.source) },
    ...(licence
      ? [
          { label: t.fields.customer, value: licence.customer },
          { label: t.fields.licenceId, value: <span className="font-mono text-xs">{licence.id}</span> },
          { label: t.fields.keyId, value: <span className="font-mono text-xs">{licence.keyId}</span> },
          { label: t.fields.edition, value: licence.edition },
          { label: t.fields.seats, value: seatsText(status.seatsUsed, licence.seats) },
          { label: t.fields.modules, value: modulesText(licence.modules) },
          { label: t.fields.support, value: licence.support },
          { label: t.fields.lts, value: adminCopy().shared[licence.lts ? 'yes' : 'no'] },
          { label: t.fields.issuedAt, value: formatDateTime(licence.issuedAt) },
          { label: t.fields.validFrom, value: formatDateTime(licence.notBefore) },
          { label: t.fields.expiresAt, value: formatDateTime(licence.expiresAt) },
          { label: t.fields.readOnlyAt, value: formatDateTime(licence.readOnlyAt) },
          { label: t.fields.daysLeft, value: daysLeftText(status.daysLeft) },
        ]
      : []),
    ...(status.source === 'database' && status.updatedAt
      ? [
          { label: t.fields.appliedBy, value: status.updatedBy ?? '—' },
          { label: t.fields.appliedAt, value: formatDateTime(status.updatedAt) },
        ]
      : []),
  ];
  const alarming = status.state === 'grace' || status.state === 'expired';

  return (
    <Section title={t.sections.status}>
      <Card>
        <CardContent className="space-y-4 pt-6">
          <p
            role={alarming ? 'alert' : undefined}
            className={
              alarming
                ? 'flex items-start gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-sm'
                : 'text-sm text-muted-foreground'
            }
          >
            {alarming && <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden />}
            {stateHint(status)}
          </p>
          <FieldGrid fields={fields} />
        </CardContent>
      </Card>
    </Section>
  );
}

function ApplySection({ source, canWrite }: Readonly<{ source: LicenceStatus['source']; canWrite: boolean }>) {
  const t = adminCopy().licence.apply;
  const form = licenceFormState(source, canWrite);
  return (
    <Section title={t.title}>
      <Card>
        <CardContent className="space-y-4 pt-6">
          <p className="text-sm text-muted-foreground">{t.description}</p>
          {form === 'open' && <LicenceApplyForm />}
          {form === 'environment' && (
            <div role="note" className="rounded-md border border-dashed px-3 py-2 text-sm">
              <p className="font-medium">{t.environmentTitle}</p>
              <p className="mt-1 text-muted-foreground">{t.environmentText}</p>
            </div>
          )}
          {form === 'viewer' && <p className="rounded-md border border-dashed px-3 py-2 text-sm text-muted-foreground">{t.viewerText}</p>}
        </CardContent>
      </Card>
    </Section>
  );
}

/** The install licence: what it allows, how much is used, and a form to apply a new one. */
export function LicencePage({ canWrite, licence }: Readonly<LicencePageData>) {
  const t = adminCopy().licence;

  return (
    <PageContent>
      <PageBody className="space-y-8">
        <PageHeading
          title={
            <span className="flex items-center gap-2">
              <KeyRound className="h-6 w-6 text-primary" />
              {t.title}
            </span>
          }
          description={t.description}
        />

        {licence.kind === 'ok' ? (
          <>
            <StatusSection status={licence.data} />
            <ApplySection source={licence.data.source} canWrite={canWrite} />
          </>
        ) : (
          <p role="alert" className="rounded-md border border-dashed px-3 py-2 text-sm text-muted-foreground">
            {licence.kind === 'not_configured' ? t.notConfigured : fill(t.unavailable, { message: licence.message })}
          </p>
        )}
      </PageBody>
    </PageContent>
  );
}
