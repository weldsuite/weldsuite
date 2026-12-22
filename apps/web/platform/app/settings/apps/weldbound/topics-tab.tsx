import { useEffect, useId, useMemo, useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { ArrowDown, ArrowUp, Archive, Loader2, Pencil, Plus } from 'lucide-react';
import { toast } from 'sonner';
import { z } from 'zod';
import type { BoundTopic } from '@weldsuite/app-api-client/schemas/bound';
import { useCan } from '@weldsuite/permissions/react';
import { Button } from '@weldsuite/ui/components/button';
import { ConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';
import { CopyButton } from '@weldsuite/ui/components/copy-button';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@weldsuite/ui/components/dialog';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { FormField } from '@weldsuite/ui/components/form-field';
import { Input } from '@weldsuite/ui/components/input';
import { Label } from '@weldsuite/ui/components/label';
import { SoftBadge } from '@weldsuite/ui/components/soft-badge';
import { Switch } from '@weldsuite/ui/components/switch';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@weldsuite/ui/components/table';
import { Textarea } from '@weldsuite/ui/components/textarea';
import {
  useBoundTopics,
  useCreateBoundTopic,
  useDeleteBoundTopic,
  useUpdateBoundTopic,
} from '@/hooks/queries/use-bound-queries';
import { boundErrorMessage, fill, useBoundFormat } from '@/app/weldbound/lib/format';
import { useI18n } from '@/lib/i18n/provider';
import { SettingsTabListSkeleton } from '../skeletons';

/** Topics: subscriber counts, create, rename, order and archive. The default topic stays. */
export function TopicsTab() {
  const { t } = useI18n();
  const tt = t.weldbound.settings.topics;
  const ts = t.weldbound.settings;
  const format = useBoundFormat();
  const canCreate = useCan('bound_settings:create');
  const canUpdate = useCan('bound_settings:update');
  const canDelete = useCan('bound_settings:delete');
  const topics = useBoundTopics();
  const updateTopic = useUpdateBoundTopic();
  const archive = useDeleteBoundTopic();
  const [dialog, setDialog] = useState<{ topic: BoundTopic | null } | null>(null);
  const [toArchive, setToArchive] = useState<BoundTopic | null>(null);
  const [reordering, setReordering] = useState(false);

  const rows = useMemo(
    () =>
      (topics.data ?? [])
        .filter((topic) => !topic.archivedAt)
        .sort((a, b) => a.position - b.position || a.name.localeCompare(b.name)),
    [topics.data],
  );

  const move = async (index: number, direction: -1 | 1) => {
    const target = index + direction;
    if (target < 0 || target >= rows.length) return;
    const order = [...rows];
    [order[index], order[target]] = [order[target], order[index]];
    setReordering(true);
    try {
      await Promise.all(
        order.map((topic, position) =>
          topic.position === position ? undefined : updateTopic.mutateAsync({ id: topic.id, input: { position } }),
        ),
      );
      toast.success(tt.moved);
    } catch (error) {
      toast.error(boundErrorMessage(error, t.common.labels.error));
    } finally {
      setReordering(false);
    }
  };

  const confirmArchive = async () => {
    if (!toArchive) return;
    try {
      await archive.mutateAsync(toArchive.id);
      toast.success(tt.archived);
    } catch (error) {
      toast.error(boundErrorMessage(error, t.common.labels.error));
    }
    setToArchive(null);
  };

  return (
    <section aria-labelledby="bound-topics-title" className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <h2 id="bound-topics-title" className="text-base font-semibold">
            {tt.title}
          </h2>
          <p className="max-w-3xl text-sm text-muted-foreground">{tt.description}</p>
        </div>
        {canCreate && (
          <Button size="sm" onClick={() => setDialog({ topic: null })}>
            <Plus />
            {tt.add}
          </Button>
        )}
      </div>

      {topics.isPending && <SettingsTabListSkeleton header={false} />}
      {topics.isError && <ErrorState message={ts.loadFailed} onRetry={() => void topics.refetch()} />}
      {topics.isSuccess && (
        <div className="overflow-x-auto rounded-md border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{tt.columns.name}</TableHead>
                <TableHead className="text-right">{tt.columns.subscribers}</TableHead>
                {canUpdate && (
                  <TableHead className="text-right">
                    <span className="sr-only">{tt.columns.actions}</span>
                  </TableHead>
                )}
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.length === 0 && (
                <TableRow>
                  <TableCell colSpan={2 + (canUpdate ? 1 : 0)} className="h-24 text-center text-sm text-muted-foreground">
                    {tt.empty.title}
                  </TableCell>
                </TableRow>
              )}
              {rows.map((topic, index) => (
                <TableRow key={topic.id}>
                  <TableCell>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium">{topic.name}</span>
                      {topic.isDefault && <SoftBadge tone="neutral">{tt.defaultBadge}</SoftBadge>}
                      {!topic.visible && <SoftBadge tone="warning">{tt.hiddenBadge}</SoftBadge>}
                    </div>
                    {topic.description && <p className="text-sm text-muted-foreground">{topic.description}</p>}
                    <div className="mt-1 flex items-center gap-1 text-xs text-muted-foreground">
                      <span>{tt.idLabel}</span>
                      <code className="font-mono">{topic.id}</code>
                      <CopyButton
                        value={topic.id}
                        label={tt.copyId}
                        copiedLabel={tt.idCopied}
                        failedLabel={tt.idCopyFailed}
                        variant="ghost"
                        size="icon"
                      />
                    </div>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{format.number(topic.subscriberCount ?? 0)}</TableCell>
                  {canUpdate && (
                    <TableCell>
                      <div className="flex items-center justify-end gap-1">
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8"
                          disabled={index === 0 || reordering}
                          aria-label={fill(tt.moveUp, { name: topic.name })}
                          title={fill(tt.moveUp, { name: topic.name })}
                          onClick={() => void move(index, -1)}
                        >
                          <ArrowUp className="h-4 w-4" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8"
                          disabled={index === rows.length - 1 || reordering}
                          aria-label={fill(tt.moveDown, { name: topic.name })}
                          title={fill(tt.moveDown, { name: topic.name })}
                          onClick={() => void move(index, 1)}
                        >
                          <ArrowDown className="h-4 w-4" />
                        </Button>
                        <Button variant="ghost" size="sm" onClick={() => setDialog({ topic })}>
                          <Pencil className="mr-1.5 h-4 w-4" />
                          {tt.edit}
                        </Button>
                        {canDelete && !topic.isDefault && (
                          <Button
                            variant="ghost"
                            size="sm"
                            className="text-muted-foreground hover:text-destructive"
                            onClick={() => setToArchive(topic)}
                          >
                            <Archive className="mr-1.5 h-4 w-4" />
                            {tt.archive}
                          </Button>
                        )}
                      </div>
                    </TableCell>
                  )}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      <TopicDialog state={dialog} onClose={() => setDialog(null)} nextPosition={rows.length} />

      <ConfirmDialog
        open={toArchive !== null}
        onOpenChange={(open) => {
          if (!open) setToArchive(null);
        }}
        title={fill(tt.archiveTitle, { name: toArchive?.name ?? '' })}
        description={tt.archiveDescription}
        confirmLabel={tt.archive}
        variant="destructive"
        loading={archive.isPending}
        onConfirm={confirmArchive}
      />
    </section>
  );
}

interface TopicValues {
  name: string;
  description: string;
  visible: boolean;
}

function TopicDialog({
  state,
  onClose,
  nextPosition,
}: Readonly<{ state: { topic: BoundTopic | null } | null; onClose: () => void; nextPosition: number }>) {
  const { t } = useI18n();
  const tt = t.weldbound.settings.topics;
  const ids = useId();
  const create = useCreateBoundTopic();
  const update = useUpdateBoundTopic();
  const editing = state?.topic ?? null;
  const pending = create.isPending || update.isPending;

  const schema = useMemo(
    () =>
      z.object({
        name: z.string().trim().min(1, tt.validation.name).max(255),
        description: z.string().trim().max(2000),
        visible: z.boolean(),
      }),
    [tt],
  );
  const form = useForm<TopicValues>({
    resolver: zodResolver(schema),
    defaultValues: { name: '', description: '', visible: true },
  });
  const { reset } = form;

  useEffect(() => {
    if (state) {
      reset({
        name: state.topic?.name ?? '',
        description: state.topic?.description ?? '',
        visible: state.topic?.visible ?? true,
      });
    }
  }, [state, reset]);

  const submit = form.handleSubmit(async (values) => {
    try {
      if (editing) {
        await update.mutateAsync({
          id: editing.id,
          input: { name: values.name, description: values.description || null, visible: values.visible },
        });
        toast.success(tt.saved);
      } else {
        await create.mutateAsync({
          name: values.name,
          description: values.description || null,
          visible: values.visible,
          position: nextPosition,
        });
        toast.success(tt.created);
      }
      onClose();
    } catch (error) {
      toast.error(boundErrorMessage(error, t.common.labels.error));
    }
  });

  return (
    <Dialog open={state !== null} onOpenChange={(open) => (!open && !pending ? onClose() : undefined)}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{editing ? tt.editTitle : tt.createTitle}</DialogTitle>
        </DialogHeader>
        <form onSubmit={submit} noValidate className="space-y-4">
          <FormField label={tt.name} htmlFor={`${ids}-name`} error={form.formState.errors.name?.message} required>
            <Input
              id={`${ids}-name`}
              autoComplete="off"
              aria-invalid={Boolean(form.formState.errors.name)}
              {...form.register('name')}
            />
          </FormField>
          <FormField label={tt.descriptionLabel} htmlFor={`${ids}-description`}>
            <Textarea
              id={`${ids}-description`}
              rows={3}
              placeholder={tt.descriptionPlaceholder}
              {...form.register('description')}
            />
          </FormField>
          <div className="flex items-start justify-between gap-4 rounded-md border p-3">
            <div className="min-w-0 space-y-0.5">
              <Label htmlFor={`${ids}-visible`}>{tt.visible}</Label>
              <p className="text-sm text-muted-foreground">{tt.visibleHelp}</p>
            </div>
            <Controller
              control={form.control}
              name="visible"
              render={({ field }) => (
                <Switch id={`${ids}-visible`} checked={field.value} onCheckedChange={field.onChange} />
              )}
            />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" disabled={pending} onClick={onClose}>
              {t.common.actions.cancel}
            </Button>
            <Button type="submit" disabled={pending}>
              {pending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {editing ? tt.submitEdit : tt.submitCreate}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
