import { useEffect, useId, useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Loader2, Plus, ShieldOff, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { z } from 'zod';
import type { BoundSuppression } from '@weldsuite/app-api-client/schemas/bound';
import { useCan } from '@weldsuite/permissions/react';
import { Button } from '@weldsuite/ui/components/button';
import { ConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@weldsuite/ui/components/dialog';
import { EmptyState } from '@weldsuite/ui/components/empty-state';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { FormField } from '@weldsuite/ui/components/form-field';
import { Input } from '@weldsuite/ui/components/input';
import { BoundImportsBodySkeleton } from '@/app/weldbound/skeletons';
import { SoftBadge } from '@weldsuite/ui/components/soft-badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@weldsuite/ui/components/table';
import { Textarea } from '@weldsuite/ui/components/textarea';
import {
  useBoundSuppressions,
  useCreateBoundSuppression,
  useDeleteBoundSuppression,
} from '@/hooks/queries/use-bound-queries';
import { useI18n } from '@/lib/i18n/provider';
import { boundErrorMessage, fill, useBoundFormat } from '../lib/format';

/**
 * The suppression list: addresses WeldBound never emails. They are stored
 * hashed, so the list shows a masked hint, the reason and the note.
 */
export function SuppressionsSection() {
  const { t } = useI18n();
  const ts = t.weldbound.suppressions;
  const format = useBoundFormat();
  const canCreate = useCan('bound_contacts:create');
  const canDelete = useCan('bound_contacts:delete');
  const suppressions = useBoundSuppressions();
  const remove = useDeleteBoundSuppression();
  const [filter, setFilter] = useState('');
  const [addOpen, setAddOpen] = useState(false);
  const [toRemove, setToRemove] = useState<BoundSuppression | null>(null);

  const rows = useMemo(() => {
    const needle = filter.trim().toLowerCase();
    const all = suppressions.data ?? [];
    if (needle === '') return all;
    return all.filter((row) => `${row.emailHint ?? ''} ${row.note ?? ''}`.toLowerCase().includes(needle));
  }, [suppressions.data, filter]);

  const confirmRemove = async () => {
    if (!toRemove) return;
    try {
      await remove.mutateAsync(toRemove.id);
      toast.success(ts.removed);
    } catch (error) {
      toast.error(boundErrorMessage(error, t.common.labels.error));
    }
    setToRemove(null);
  };

  return (
    <section aria-labelledby="bound-suppressions-title" className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <h2 id="bound-suppressions-title" className="text-base font-semibold">
            {ts.title}
          </h2>
          <p className="max-w-3xl text-sm text-muted-foreground">{ts.description}</p>
        </div>
        {canCreate && (
          <Button size="sm" onClick={() => setAddOpen(true)}>
            <Plus className="mr-1.5 h-4 w-4" />
            {ts.add}
          </Button>
        )}
      </div>

      {suppressions.isPending && <BoundImportsBodySkeleton />}
      {suppressions.isError && <ErrorState message={ts.loadFailed} onRetry={() => void suppressions.refetch()} />}
      {suppressions.isSuccess && suppressions.data.length === 0 && (
        <EmptyState icon={ShieldOff} title={ts.empty.title} description={ts.empty.description} />
      )}
      {suppressions.isSuccess && suppressions.data.length > 0 && (
        <>
          <Input
            type="search"
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
            placeholder={ts.searchPlaceholder}
            aria-label={ts.searchPlaceholder}
            className="sm:max-w-xs"
          />
          <div className="overflow-x-auto rounded-md border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{ts.columns.address}</TableHead>
                  <TableHead>{ts.columns.reason}</TableHead>
                  <TableHead>{ts.columns.note}</TableHead>
                  <TableHead>{ts.columns.added}</TableHead>
                  {canDelete && (
                    <TableHead className="w-12">
                      <span className="sr-only">{ts.remove}</span>
                    </TableHead>
                  )}
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((row) => (
                  <TableRow key={row.id}>
                    <TableCell className="whitespace-nowrap font-mono text-sm">{row.emailHint ?? ts.noHint}</TableCell>
                    <TableCell>
                      <SoftBadge tone={row.reason === 'erased' ? 'danger' : 'neutral'}>{ts.reasons[row.reason]}</SoftBadge>
                    </TableCell>
                    <TableCell className="max-w-sm truncate text-muted-foreground" title={row.note ?? undefined}>
                      {row.note ?? ''}
                    </TableCell>
                    <TableCell className="whitespace-nowrap tabular-nums">{format.date(row.createdAt)}</TableCell>
                    {canDelete && (
                      <TableCell>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8 text-muted-foreground hover:text-destructive"
                          aria-label={ts.remove}
                          title={ts.remove}
                          onClick={() => setToRemove(row)}
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </TableCell>
                    )}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </>
      )}

      <AddSuppressionDialog open={addOpen} onOpenChange={setAddOpen} />

      <ConfirmDialog
        open={toRemove !== null}
        onOpenChange={(open) => {
          if (!open) setToRemove(null);
        }}
        title={fill(ts.removeTitle, { address: toRemove?.emailHint ?? ts.noHint })}
        description={ts.removeDescription}
        confirmLabel={ts.remove}
        variant="destructive"
        loading={remove.isPending}
        onConfirm={confirmRemove}
      />
    </section>
  );
}

interface AddValues {
  email: string;
  note: string;
}

function AddSuppressionDialog({
  open,
  onOpenChange,
}: Readonly<{ open: boolean; onOpenChange: (open: boolean) => void }>) {
  const { t } = useI18n();
  const ts = t.weldbound.suppressions;
  const ids = useId();
  const create = useCreateBoundSuppression();
  const schema = useMemo(
    () =>
      z.object({
        email: z.string().trim().max(320).pipe(z.email(ts.validation.email)),
        note: z.string().trim().max(2000),
      }),
    [ts],
  );
  const form = useForm<AddValues>({ resolver: zodResolver(schema), defaultValues: { email: '', note: '' } });
  const { reset } = form;

  useEffect(() => {
    if (open) reset({ email: '', note: '' });
  }, [open, reset]);

  const submit = form.handleSubmit(async (values) => {
    try {
      await create.mutateAsync({ email: values.email, note: values.note || undefined });
      toast.success(ts.added);
      onOpenChange(false);
    } catch (error) {
      toast.error(boundErrorMessage(error, t.common.labels.error));
    }
  });

  return (
    <Dialog open={open} onOpenChange={(next) => (create.isPending ? undefined : onOpenChange(next))}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{ts.addTitle}</DialogTitle>
          <DialogDescription>{ts.addDescription}</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} noValidate className="space-y-4">
          <FormField label={ts.email} htmlFor={`${ids}-email`} error={form.formState.errors.email?.message} required>
            <Input
              id={`${ids}-email`}
              type="email"
              inputMode="email"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              aria-invalid={Boolean(form.formState.errors.email)}
              {...form.register('email')}
            />
          </FormField>
          <FormField label={ts.note} htmlFor={`${ids}-note`}>
            <Textarea id={`${ids}-note`} rows={3} placeholder={ts.notePlaceholder} {...form.register('note')} />
          </FormField>
          <DialogFooter>
            <Button type="button" variant="outline" disabled={create.isPending} onClick={() => onOpenChange(false)}>
              {t.common.actions.cancel}
            </Button>
            <Button type="submit" disabled={create.isPending}>
              {create.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {ts.submit}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
