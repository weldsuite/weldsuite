import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Link } from '@tanstack/react-router';
import { Loader2 } from 'lucide-react';
import { z } from 'zod';
import type { BoundImportError } from '@weldsuite/app-api-client/schemas/bound';
import { useCan } from '@weldsuite/permissions/react';
import { Button } from '@weldsuite/ui/components/button';
import { DatePicker } from '@weldsuite/ui/components/date-picker';
import { Dropzone, DropzoneContent, DropzoneEmptyState } from '@weldsuite/ui/components/dropzone';
import { EmptyState } from '@weldsuite/ui/components/empty-state';
import { FormField } from '@weldsuite/ui/components/form-field';
import { InfoBanner } from '@weldsuite/ui/components/info-banner';
import { DashboardPage } from '@weldsuite/ui/components/page-layout';
import { MultiSelect } from '@weldsuite/ui/components/multi-select';
import { Progress } from '@weldsuite/ui/components/progress';
import { SectionCard } from '@weldsuite/ui/components/section-card';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@weldsuite/ui/components/select';
import { Textarea } from '@weldsuite/ui/components/textarea';
import {
  useAddBoundImportRows,
  useBoundTopics,
  useCompleteBoundImport,
  useCreateBoundImport,
} from '@/hooks/queries/use-bound-queries';
import { useLists } from '@/hooks/queries/use-lists-queries';
import { isModuleOffered } from '@/lib/edition';
import { useI18n } from '@/lib/i18n/provider';
import { readTextFile } from '@/lib/read-text-file';
import { EMPTY_MAPPING, chunk, guessMapping, parseCsv, prepareImportRows, type ImportMapping } from '../lib/csv';
import { boundErrorMessage, fill, useBoundFormat } from '../lib/format';
import { MappingCard } from './mapping-card';

const MAX_FILE_BYTES = 25 * 1024 * 1024;
const NO_LIST = '__none__';
const SHOWN_REJECTED = 20;

interface ParsedFile {
  name: string;
  headers: string[];
  records: string[][];
}

interface ConsentValues {
  topicIds: string[];
  listId: string;
  attestation: string;
  collectedAt?: Date;
}

type Phase =
  | { kind: 'edit' }
  | { kind: 'running'; stage: 'creating' | 'sending' | 'completing'; done: number; total: number }
  | { kind: 'done' }
  | { kind: 'failed'; message: string };

interface Totals {
  created: number;
  updated: number;
  skipped: number;
  errors: BoundImportError[];
}

/**
 * New import. The CSV is read and parsed in the browser; the person maps the
 * columns, picks topics (and optionally a CRM list) and states how consent was
 * collected. Then the import is created and the rows go to the server in
 * batches of at most 1000, with progress and the rows that came back with an
 * error.
 */
export default function WeldBoundNewImportPage() {
  const { t } = useI18n();
  const tw = t.weldbound.imports.wizard;
  const format = useBoundFormat();
  const ids = useId();
  const canCreate = useCan('bound_contacts:create');

  const topics = useBoundTopics();
  const lists = useLists('person', undefined, isModuleOffered('crm'));
  const createImport = useCreateBoundImport();
  const addRows = useAddBoundImportRows();
  const completeImport = useCompleteBoundImport();

  const [file, setFile] = useState<ParsedFile | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  const [mapping, setMapping] = useState<ImportMapping>(EMPTY_MAPPING);
  const [phase, setPhase] = useState<Phase>({ kind: 'edit' });
  const [totals, setTotals] = useState<Totals>({ created: 0, updated: 0, skipped: 0, errors: [] });
  const resultRef = useRef<HTMLDivElement>(null);

  const schema = useMemo(
    () =>
      z.object({
        topicIds: z.array(z.string()).min(1, tw.consent.validation.topics),
        listId: z.string(),
        attestation: z.string().trim().min(1, tw.consent.validation.attestation).max(5000),
        collectedAt: z.date().optional(),
      }),
    [tw],
  );
  const form = useForm<ConsentValues>({
    resolver: zodResolver(schema),
    defaultValues: { topicIds: [], listId: NO_LIST, attestation: '', collectedAt: undefined },
  });
  const errors = form.formState.errors;

  const topicOptions = useMemo(
    () => (topics.data ?? []).filter((topic) => !topic.archivedAt).map((topic) => ({ value: topic.id, label: topic.name })),
    [topics.data],
  );
  const listOptions = (lists.data?.data ?? []).filter((list) => list.type === 'static');

  const prepared = useMemo(
    () => (file ? prepareImportRows(file.records, mapping) : { rows: [], rejected: [] }),
    [file, mapping],
  );

  useEffect(() => {
    if (phase.kind === 'done' || phase.kind === 'failed') resultRef.current?.focus();
  }, [phase.kind]);

  if (!canCreate) {
    return <EmptyState title={t.weldbound.noAccess} className="h-full" />;
  }

  const readFile = async (picked: File) => {
    setFileError(null);
    if (!/\.(csv|txt)$/i.test(picked.name)) {
      setFileError(tw.file.notCsv);
      return;
    }
    if (picked.size > MAX_FILE_BYTES) {
      setFileError(fill(tw.file.tooLarge, { size: MAX_FILE_BYTES / 1024 / 1024 }));
      return;
    }
    setReading(true);
    try {
      const rows = parseCsv(await readTextFile(picked));
      if (rows.length < 2) {
        setFile(null);
        setFileError(tw.file.noRows);
        return;
      }
      const [headers, ...records] = rows;
      setFile({ name: picked.name, headers, records });
      setMapping(guessMapping(headers));
    } catch {
      setFile(null);
      setFileError(tw.file.readFailed);
    } finally {
      setReading(false);
    }
  };

  const running = phase.kind === 'running';

  const start = form.handleSubmit(async (values) => {
    if (!file || prepared.rows.length === 0 || mapping.email === null) return;
    const collected: Totals = { created: 0, updated: 0, skipped: 0, errors: [] };
    const total = prepared.rows.length;
    setPhase({ kind: 'running', stage: 'creating', done: 0, total });
    try {
      const created = await createImport.mutateAsync({
        fileName: file.name,
        topicIds: values.topicIds,
        listId: values.listId === NO_LIST ? null : values.listId,
        attestation: values.attestation.trim(),
        consentCollectedAt: values.collectedAt ? values.collectedAt.toISOString() : null,
      });
      let done = 0;
      for (const batch of chunk(prepared.rows)) {
        setPhase({ kind: 'running', stage: 'sending', done, total });
        const res = await addRows.mutateAsync({ id: created.data.id, input: { rows: batch.map((item) => item.row) } });
        collected.created += res.data.created;
        collected.updated += res.data.updated;
        collected.skipped += res.data.skipped;
        for (const error of res.data.errors) {
          // The server numbers rows within the batch (from 1); show the line in the file.
          const line = batch[error.row - 1]?.line ?? error.row;
          collected.errors.push({ row: line, message: error.message });
        }
        done += batch.length;
        setTotals({ ...collected, errors: [...collected.errors] });
      }
      setPhase({ kind: 'running', stage: 'completing', done, total });
      await completeImport.mutateAsync(created.data.id);
      setTotals({ ...collected, errors: [...collected.errors] });
      setPhase({ kind: 'done' });
    } catch (error) {
      setTotals({ ...collected, errors: [...collected.errors] });
      setPhase({ kind: 'failed', message: boundErrorMessage(error, t.common.labels.error) });
    }
  });

  const reset = () => {
    setFile(null);
    setMapping(EMPTY_MAPPING);
    setTotals({ created: 0, updated: 0, skipped: 0, errors: [] });
    setPhase({ kind: 'edit' });
    form.reset();
  };

  const header = (
    <Button asChild variant="ghost" size="sm">
      <Link to="/weldbound/imports">{tw.back}</Link>
    </Button>
  );

  if (phase.kind === 'done' || phase.kind === 'failed') {
    const failed = phase.kind === 'failed';
    return (
      <DashboardPage title={t.weldbound.pages.newImport} actions={header}>
        <div ref={resultRef} tabIndex={-1} className="outline-none">
          <SectionCard
            title={failed ? tw.result.failedTitle : tw.result.title}
            description={failed ? phase.message : undefined}
            contentClassName="space-y-5"
          >
            {failed && <InfoBanner variant="warning">{tw.result.failedDescription}</InfoBanner>}
            <dl className="grid gap-4 sm:grid-cols-4">
              {(
                [
                  ['created', tw.result.created, totals.created],
                  ['updated', tw.result.updated, totals.updated],
                  ['skipped', tw.result.skipped, totals.skipped],
                  ['errors', tw.result.errors, totals.errors.length],
                ] as const
              ).map(([key, label, value]) => (
                <div key={key} className="rounded-md border p-3">
                  <dt className="text-sm text-muted-foreground">{label}</dt>
                  <dd className="text-2xl font-semibold tabular-nums">{format.number(value)}</dd>
                </div>
              ))}
            </dl>
            {totals.errors.length > 0 && (
              <div className="space-y-2">
                <h3 className="text-sm font-medium">{tw.result.errorsTitle}</h3>
                <ul className="max-h-72 divide-y overflow-y-auto rounded-md border text-sm">
                  {totals.errors.map((error, index) => (
                    <li key={`${error.row}-${index}`} className="flex gap-3 px-3 py-2">
                      <span className="w-20 shrink-0 tabular-nums text-muted-foreground">
                        {fill(tw.result.row, { row: error.row })}
                      </span>
                      <span className="min-w-0">{error.message}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <div className="flex flex-wrap gap-2">
              <Button asChild size="sm">
                <Link to="/weldbound/contacts">{tw.result.viewContacts}</Link>
              </Button>
              <Button asChild variant="outline" size="sm">
                <Link to="/weldbound/imports">{tw.result.viewImports}</Link>
              </Button>
              <Button variant="outline" size="sm" onClick={reset}>
                {tw.result.another}
              </Button>
            </div>
          </SectionCard>
        </div>
      </DashboardPage>
    );
  }

  const percent =
    phase.kind === 'running' && phase.total > 0 ? Math.round((phase.done / phase.total) * 100) : 0;
  const canStart = file !== null && mapping.email !== null && prepared.rows.length > 0 && !running;

  return (
    <DashboardPage title={t.weldbound.pages.newImport} description={t.weldbound.imports.description} actions={header}>
      <SectionCard title={tw.file.title} description={tw.file.description} contentClassName="space-y-3">
        <Dropzone
          accept={{ 'text/csv': ['.csv'], 'text/plain': ['.txt'] }}
          maxFiles={1}
          maxSize={MAX_FILE_BYTES}
          multiple={false}
          disabled={running || reading}
          src={file ? [new File([], file.name)] : undefined}
          onDrop={(accepted) => {
            if (accepted[0]) void readFile(accepted[0]);
          }}
        >
          <DropzoneEmptyState />
          <DropzoneContent>
            <p className="text-sm font-medium">{file?.name}</p>
            <p className="text-xs text-muted-foreground">
              {file && fill(tw.file.summary, { rows: format.number(file.records.length), columns: file.headers.length })}
            </p>
            <p className="text-xs text-muted-foreground">{tw.file.change}</p>
          </DropzoneContent>
        </Dropzone>
        <p className="text-sm text-muted-foreground">{tw.file.hint}</p>
        {reading && (
          <p role="status" className="flex items-center text-sm text-muted-foreground">
            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            {tw.file.reading}
          </p>
        )}
        {fileError && (
          <p role="alert" className="text-sm text-destructive">
            {fileError}
          </p>
        )}
      </SectionCard>

      {file && (
        <>
          <MappingCard
            headers={file.headers}
            records={file.records}
            mapping={mapping}
            onChange={setMapping}
            disabled={running}
          />

          <form onSubmit={start} noValidate className="space-y-6">
            <SectionCard title={tw.audience.title} description={tw.audience.description} contentClassName="space-y-4">
              <FormField
                label={tw.audience.topics}
                htmlFor={`${ids}-topics`}
                error={errors.topicIds?.message}
                helpText={topics.isSuccess && topicOptions.length === 0 ? tw.audience.noTopics : undefined}
                required
              >
                <Controller
                  control={form.control}
                  name="topicIds"
                  render={({ field }) => (
                    <MultiSelect
                      id={`${ids}-topics`}
                      options={topicOptions}
                      value={field.value}
                      onChange={field.onChange}
                      disabled={running}
                      placeholder={tw.audience.topicsPlaceholder}
                      searchPlaceholder={tw.audience.topicsSearch}
                      emptyText={tw.audience.topicsEmpty}
                    />
                  )}
                />
              </FormField>
              {isModuleOffered('crm') && (
                <FormField label={tw.audience.list} htmlFor={`${ids}-list`} helpText={tw.audience.listHelp}>
                  <Controller
                    control={form.control}
                    name="listId"
                    render={({ field }) => (
                      <Select value={field.value} onValueChange={field.onChange} disabled={running}>
                        <SelectTrigger id={`${ids}-list`}>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value={NO_LIST}>{tw.audience.listNone}</SelectItem>
                          {listOptions.map((list) => (
                            <SelectItem key={list.id} value={list.id}>
                              {list.name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    )}
                  />
                </FormField>
              )}
            </SectionCard>

            <SectionCard title={tw.consent.title} description={tw.consent.description} contentClassName="space-y-4">
              <FormField
                label={tw.consent.attestation}
                htmlFor={`${ids}-attestation`}
                helpText={tw.consent.attestationHelp}
                error={errors.attestation?.message}
                required
              >
                <Textarea
                  id={`${ids}-attestation`}
                  rows={4}
                  disabled={running}
                  aria-invalid={Boolean(errors.attestation)}
                  {...form.register('attestation')}
                />
              </FormField>
              <FormField label={tw.consent.collectedAt} htmlFor={`${ids}-date`} helpText={tw.consent.collectedAtHelp}>
                <Controller
                  control={form.control}
                  name="collectedAt"
                  render={({ field }) => (
                    <DatePicker
                      id={`${ids}-date`}
                      date={field.value}
                      onDateChange={field.onChange}
                      disabledDays={{ after: new Date() }}
                      disabled={running}
                      className="sm:w-64"
                    />
                  )}
                />
              </FormField>
            </SectionCard>

            <SectionCard
              title={fill(tw.summary.ready, { count: format.number(prepared.rows.length) })}
              contentClassName="space-y-4"
            >
              {prepared.rejected.length > 0 && (
                <div className="space-y-2">
                  <p className="text-sm text-muted-foreground">
                    {fill(tw.summary.rejected, { count: format.number(prepared.rejected.length) })}
                  </p>
                  <details className="rounded-md border">
                    <summary className="cursor-pointer px-3 py-2 text-sm font-medium">{tw.summary.rejectedTitle}</summary>
                    <ul className="max-h-60 divide-y overflow-y-auto border-t text-sm">
                      {prepared.rejected.slice(0, SHOWN_REJECTED).map((row) => (
                        <li key={row.line} className="flex flex-wrap gap-x-3 px-3 py-1.5">
                          <span className="w-20 shrink-0 tabular-nums text-muted-foreground">
                            {fill(tw.summary.line, { line: row.line })}
                          </span>
                          <span>{tw.summary.reasons[row.reason]}</span>
                          {row.value && <span className="truncate text-muted-foreground">{row.value}</span>}
                        </li>
                      ))}
                      {prepared.rejected.length > SHOWN_REJECTED && (
                        <li className="px-3 py-1.5 text-muted-foreground">
                          {fill(tw.summary.more, { count: format.number(prepared.rejected.length - SHOWN_REJECTED) })}
                        </li>
                      )}
                    </ul>
                  </details>
                </div>
              )}

              {phase.kind === 'running' && (
                <div className="space-y-2" role="status" aria-live="polite">
                  <Progress value={percent} aria-label={tw.progress.label} />
                  <p className="text-sm text-muted-foreground">
                    {phase.stage === 'creating' && tw.progress.creating}
                    {phase.stage === 'sending' &&
                      fill(tw.progress.sending, {
                        done: format.number(phase.done),
                        total: format.number(phase.total),
                      })}
                    {phase.stage === 'completing' && tw.progress.completing}
                  </p>
                </div>
              )}

              <Button type="submit" disabled={!canStart}>
                {running && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                {tw.start}
              </Button>
            </SectionCard>
          </form>
        </>
      )}
    </DashboardPage>
  );
}
