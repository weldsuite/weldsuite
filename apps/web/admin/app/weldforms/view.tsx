import Link from '@/components/link';
import { FileText } from 'lucide-react';
import { Badge } from '@weldsuite/ui/components/badge';
import { TableCell, TableRow } from '@weldsuite/ui/components/table';
import { PageBody, PageContent, PageHeading } from '@/components/shell/admin-shell';
import { FilterTabs } from '@/components/outbound-mail/parts';
import { ModerationActions } from '@/components/weldforms/actions';
import { EmptyRow, Section, TableFrame, Th } from '@/components/warmup/parts';
import { formatDateTime } from '@/lib/billing-format';
import { adminCopy, fill } from '@/lib/i18n';
import {
  REPORT_STATUSES,
  formState,
  reasonLabel,
  reportStatusLabels,
  weldformsHref,
  type FormState,
  type ReportStatus,
} from '@/lib/weldforms';
import type { FormLinkRow, ReportRow } from '@/lib/weldforms-data';
import type { WeldFormsPageData } from './data';

const STATE_VARIANT: Record<FormState, 'destructive' | 'warning' | 'secondary'> = {
  suspended: 'destructive',
  held: 'warning',
  live: 'secondary',
};

const REPORT_VARIANT: Record<ReportStatus, 'outline' | 'secondary' | 'destructive'> = {
  open: 'outline',
  dismissed: 'secondary',
  actioned: 'destructive',
};

function WorkspaceCell({ id, name }: Readonly<{ id: string; name: string | null }>) {
  return (
    <div className="min-w-0">
      <Link href={`/workspaces/${id}`} className="font-medium hover:underline">
        {name ?? adminCopy().weldforms.unknownWorkspace}
      </Link>
      <div className="font-mono text-xs text-muted-foreground">{id}</div>
    </div>
  );
}

function PublicLink({ url, publicId }: Readonly<{ url: string; publicId: string }>) {
  return (
    <a href={url} target="_blank" rel="noreferrer noopener" className="break-all font-mono text-xs hover:underline">
      {publicId}
    </a>
  );
}

function ReportTable({ rows, canWrite }: Readonly<{ rows: ReportRow[]; canWrite: boolean }>) {
  const t = adminCopy().weldforms;
  const statusNames = reportStatusLabels();
  return (
    <TableFrame
      head={
        <>
          <Th>{t.columns.form}</Th>
          <Th>{t.columns.workspace}</Th>
          <Th>{t.columns.report}</Th>
          <Th>{t.columns.reported}</Th>
          <Th>{t.columns.state}</Th>
          {canWrite && <Th right>{t.columns.actions}</Th>}
        </>
      }
    >
      {rows.length === 0 ? (
        <EmptyRow colSpan={canWrite ? 6 : 5}>{t.noReports}</EmptyRow>
      ) : (
        rows.map((row) => {
          const state = formState(row);
          return (
            <TableRow key={row.id} className="align-top">
              <TableCell>
                <PublicLink url={row.publicUrl} publicId={row.publicId} />
                <div className="break-all text-xs text-muted-foreground">{row.publicUrl}</div>
              </TableCell>
              <TableCell>
                <WorkspaceCell id={row.workspaceId} name={row.workspaceName} />
              </TableCell>
              <TableCell className="max-w-md space-y-1">
                <div className="flex items-center gap-2">
                  <Badge variant="outline">{reasonLabel(row.reason)}</Badge>
                  <Badge variant={REPORT_VARIANT[row.status]}>{statusNames[row.status]}</Badge>
                </div>
                {row.details && <p className="whitespace-pre-wrap break-words text-sm">{row.details}</p>}
                <p className="text-xs text-muted-foreground">
                  {fill(t.reporter, { email: row.reporterEmail ?? t.anonymous })}
                  {row.resolvedAt &&
                    fill(t.resolved, {
                      status: statusNames[row.status].toLowerCase(),
                      actor: row.resolvedBy ?? t.staff,
                      date: formatDateTime(row.resolvedAt),
                    })}
                </p>
              </TableCell>
              <TableCell className="whitespace-nowrap text-sm">{formatDateTime(row.createdAt)}</TableCell>
              <TableCell>
                {row.linkExists ? (
                  <Badge variant={STATE_VARIANT[state]}>{t.formStates[state]}</Badge>
                ) : (
                  <span className="text-xs text-muted-foreground">{t.linkRemoved}</span>
                )}
              </TableCell>
              {canWrite && (
                <TableCell className="text-right">
                  <div className="flex justify-end">
                    <ModerationActions
                      canWrite={canWrite}
                      publicId={row.publicId}
                      workspaceId={row.workspaceId}
                      workspaceName={row.workspaceName}
                      suspended={state === 'suspended'}
                      held={state === 'held'}
                      linkExists={row.linkExists}
                      reportId={row.id}
                      reportOpen={row.status === 'open'}
                    />
                  </div>
                </TableCell>
              )}
            </TableRow>
          );
        })
      )}
    </TableFrame>
  );
}

function FormTable({
  rows,
  canWrite,
  kind,
}: Readonly<{ rows: FormLinkRow[]; canWrite: boolean; kind: 'held' | 'suspended' }>) {
  const t = adminCopy().weldforms;
  return (
    <TableFrame
      head={
        <>
          <Th>{t.columns.form}</Th>
          <Th>{t.columns.workspace}</Th>
          <Th>{t.columns.reason}</Th>
          <Th>{kind === 'held' ? t.columns.held : t.columns.suspended}</Th>
          {canWrite && <Th right>{t.columns.actions}</Th>}
        </>
      }
    >
      {rows.length === 0 ? (
        <EmptyRow colSpan={canWrite ? 5 : 4}>{kind === 'held' ? t.noHeld : t.noSuspended}</EmptyRow>
      ) : (
        rows.map((row) => (
          <TableRow key={row.id} className="align-top">
            <TableCell>
              <PublicLink url={row.publicUrl} publicId={row.publicId} />
              <div className="break-all text-xs text-muted-foreground">{row.publicUrl}</div>
            </TableCell>
            <TableCell>
              <WorkspaceCell id={row.workspaceId} name={row.workspaceName} />
            </TableCell>
            <TableCell className="max-w-md whitespace-pre-wrap break-words text-sm">
              {(kind === 'held' ? row.heldReason : row.suspendedReason) ?? '—'}
            </TableCell>
            <TableCell className="whitespace-nowrap text-sm">
              {formatDateTime(kind === 'held' ? row.heldAt : row.suspendedAt)}
            </TableCell>
            {canWrite && (
              <TableCell className="text-right">
                <div className="flex justify-end">
                  <ModerationActions
                    canWrite={canWrite}
                    publicId={row.publicId}
                    workspaceId={row.workspaceId}
                    workspaceName={row.workspaceName}
                    suspended={kind === 'suspended'}
                    held={kind === 'held'}
                  />
                </div>
              </TableCell>
            )}
          </TableRow>
        ))
      )}
    </TableFrame>
  );
}

export function WeldFormsPage({
  status,
  canWrite,
  reports,
  counts,
  held,
  suspended,
  reportListLimit,
  formListLimit,
}: Readonly<WeldFormsPageData>) {
  const t = adminCopy().weldforms;
  const total = REPORT_STATUSES.reduce((sum, s) => sum + counts[s], 0);
  return (
    <PageContent>
      <PageBody className="space-y-8">
        <PageHeading
          title={
            <span className="flex items-center gap-2">
              <FileText className="h-6 w-6 text-primary" />
              {t.title}
            </span>
          }
          description={t.description}
        />

        <Section
          title={t.heldTitle}
          note={held.length >= formListLimit ? fill(t.heldShowing, { limit: formListLimit }) : t.heldNote}
        >
          <FormTable rows={held} canWrite={canWrite} kind="held" />
        </Section>

        <Section
          title={t.reportsTitle}
          note={reports.length >= reportListLimit ? fill(t.reportsShowing, { limit: reportListLimit }) : t.newestFirst}
        >
          <FilterTabs
            label={t.status}
            selected={status}
            tabs={[
              ...REPORT_STATUSES.map((s) => ({
                key: s,
                label: reportStatusLabels()[s],
                count: counts[s],
                href: weldformsHref(s),
              })),
              { key: 'all', label: t.all, count: total, href: weldformsHref('all') },
            ]}
          />
          <ReportTable rows={reports} canWrite={canWrite} />
        </Section>

        <Section
          title={t.suspendedTitle}
          note={suspended.length >= formListLimit ? fill(t.suspendedShowing, { limit: formListLimit }) : t.suspendedNote}
        >
          <FormTable rows={suspended} canWrite={canWrite} kind="suspended" />
        </Section>
      </PageBody>
    </PageContent>
  );
}
