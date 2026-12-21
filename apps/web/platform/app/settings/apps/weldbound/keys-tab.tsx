import { useEffect, useId, useMemo, useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Loader2, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { z } from 'zod';
import type { BoundPublishableKey } from '@weldsuite/app-api-client/schemas/bound';
import { useCan } from '@weldsuite/permissions/react';
import { Button } from '@weldsuite/ui/components/button';
import { ConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';
import { CopyButton } from '@weldsuite/ui/components/copy-button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@weldsuite/ui/components/dialog';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { FormField } from '@weldsuite/ui/components/form-field';
import { Input } from '@weldsuite/ui/components/input';
import { MultiSelect } from '@weldsuite/ui/components/multi-select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@weldsuite/ui/components/table';
import { Textarea } from '@weldsuite/ui/components/textarea';
import {
  useBoundKeys,
  useBoundTopics,
  useCreateBoundKey,
  useDeleteBoundKey,
} from '@/hooks/queries/use-bound-queries';
import { boundErrorMessage, useBoundFormat } from '@/app/weldbound/lib/format';
import { useI18n } from '@/lib/i18n/provider';
import { SettingsTabListSkeleton } from '../skeletons';

/** Publishable keys for signup forms on a website: create, copy, revoke. */
export function KeysTab() {
  const { t } = useI18n();
  const tk = t.weldbound.settings.keys;
  const format = useBoundFormat();
  const canCreate = useCan('bound_settings:create');
  const canDelete = useCan('bound_settings:delete');
  const keys = useBoundKeys();
  const topics = useBoundTopics();
  const revoke = useDeleteBoundKey();
  const [createOpen, setCreateOpen] = useState(false);
  const [created, setCreated] = useState<BoundPublishableKey | null>(null);
  const [toRevoke, setToRevoke] = useState<BoundPublishableKey | null>(null);

  const topicNames = useMemo(() => new Map((topics.data ?? []).map((topic) => [topic.id, topic.name])), [topics.data]);

  const confirmRevoke = async () => {
    if (!toRevoke) return;
    try {
      await revoke.mutateAsync(toRevoke.id);
      toast.success(tk.revoked);
    } catch (error) {
      toast.error(boundErrorMessage(error, t.common.labels.error));
    }
    setToRevoke(null);
  };

  return (
    <section aria-labelledby="bound-keys-title" className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <h2 id="bound-keys-title" className="text-base font-semibold">
            {tk.title}
          </h2>
          <p className="max-w-3xl text-sm text-muted-foreground">{tk.description}</p>
        </div>
        {canCreate && (
          <Button size="sm" onClick={() => setCreateOpen(true)}>
            <Plus />
            {tk.add}
          </Button>
        )}
      </div>

      {keys.isPending && <SettingsTabListSkeleton header={false} />}
      {keys.isError && <ErrorState message={t.weldbound.settings.loadFailed} onRetry={() => void keys.refetch()} />}
      {keys.isSuccess && (
        <div className="overflow-x-auto rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{tk.columns.label}</TableHead>
                <TableHead>{tk.columns.key}</TableHead>
                <TableHead>{tk.columns.topics}</TableHead>
                <TableHead>{tk.columns.origins}</TableHead>
                <TableHead>{tk.columns.created}</TableHead>
                {canDelete && (
                  <TableHead className="w-12">
                    <span className="sr-only">{tk.revoke}</span>
                  </TableHead>
                )}
              </TableRow>
            </TableHeader>
            <TableBody>
              {keys.data.length === 0 && (
                <TableRow>
                  <TableCell colSpan={5 + (canDelete ? 1 : 0)} className="h-24 text-center text-sm text-muted-foreground">
                    {tk.empty.title}
                  </TableCell>
                </TableRow>
              )}
              {keys.data.map((item) => (
                <TableRow key={item.id}>
                  <TableCell className="font-medium">{item.label ?? tk.noLabel}</TableCell>
                  <TableCell>
                    <div className="flex items-center gap-1">
                      <code className="font-mono text-xs">{item.key}</code>
                      <CopyButton
                        value={item.key}
                        label={tk.copy}
                        copiedLabel={tk.copied}
                        failedLabel={tk.copyFailed}
                        variant="ghost"
                        size="icon"
                      />
                    </div>
                  </TableCell>
                  <TableCell>
                    {item.topicIds.map((id) => topicNames.get(id) ?? t.weldbound.contacts.unknownTopic).join(', ')}
                  </TableCell>
                  <TableCell className="max-w-xs break-all text-sm text-muted-foreground">
                    {item.allowedOrigins && item.allowedOrigins.length > 0
                      ? item.allowedOrigins.join(', ')
                      : tk.anyOrigin}
                  </TableCell>
                  <TableCell className="whitespace-nowrap tabular-nums">{format.date(item.createdAt)}</TableCell>
                  {canDelete && (
                    <TableCell>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8 text-muted-foreground hover:text-destructive"
                        aria-label={tk.revoke}
                        title={tk.revoke}
                        onClick={() => setToRevoke(item)}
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
      )}

      <CreateKeyDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        onCreated={(item) => {
          setCreateOpen(false);
          setCreated(item);
        }}
      />

      <Dialog open={created !== null} onOpenChange={(open) => !open && setCreated(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{tk.createdTitle}</DialogTitle>
            <DialogDescription>{tk.createdDescription}</DialogDescription>
          </DialogHeader>
          {created && (
            <div className="flex items-center justify-between gap-2 rounded-md border bg-muted/40 p-3">
              <code className="min-w-0 break-all font-mono text-sm">{created.key}</code>
              <CopyButton
                value={created.key}
                label={tk.copy}
                copiedLabel={tk.copied}
                failedLabel={tk.copyFailed}
                variant="outline"
                size="icon"
              />
            </div>
          )}
          <DialogFooter>
            <Button type="button" onClick={() => setCreated(null)}>
              {tk.done}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={toRevoke !== null}
        onOpenChange={(open) => {
          if (!open) setToRevoke(null);
        }}
        title={tk.revokeTitle}
        description={tk.revokeDescription}
        confirmLabel={tk.revoke}
        variant="destructive"
        loading={revoke.isPending}
        onConfirm={confirmRevoke}
      />
    </section>
  );
}

interface KeyValues {
  label: string;
  topicIds: string[];
  origins: string;
}

const ORIGIN_PATTERN = /^https?:\/\/[^\s/?#]+$/i;

/** `text` without the slashes it ends in (a loop: a `/\/+$/` regex backtracks on long runs). */
function trimTrailingSlashes(text: string): string {
  let end = text.length;
  while (end > 0 && text[end - 1] === '/') end--;
  return text.slice(0, end);
}

/** One allowed website per line, trailing slashes dropped. */
function parseOrigins(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => trimTrailingSlashes(line.trim()))
    .filter(Boolean);
}

function CreateKeyDialog({
  open,
  onOpenChange,
  onCreated,
}: Readonly<{
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: (key: BoundPublishableKey) => void;
}>) {
  const { t } = useI18n();
  const tk = t.weldbound.settings.keys;
  const ids = useId();
  const topics = useBoundTopics(open);
  const create = useCreateBoundKey();

  const schema = useMemo(
    () =>
      z.object({
        label: z.string().trim().max(255),
        topicIds: z.array(z.string()).min(1, tk.validation.topics),
        origins: z
          .string()
          .refine((text) => parseOrigins(text).every((origin) => ORIGIN_PATTERN.test(origin)), tk.validation.origins),
      }),
    [tk],
  );
  const form = useForm<KeyValues>({
    resolver: zodResolver(schema),
    defaultValues: { label: '', topicIds: [], origins: '' },
  });
  const { reset } = form;

  useEffect(() => {
    if (open) reset({ label: '', topicIds: [], origins: '' });
  }, [open, reset]);

  const options = useMemo(
    () => (topics.data ?? []).filter((topic) => !topic.archivedAt).map((topic) => ({ value: topic.id, label: topic.name })),
    [topics.data],
  );

  const submit = form.handleSubmit(async (values) => {
    const origins = parseOrigins(values.origins);
    try {
      const res = await create.mutateAsync({
        topicIds: values.topicIds,
        allowedOrigins: origins.length > 0 ? origins : null,
        label: values.label || null,
      });
      onCreated(res.data);
    } catch (error) {
      toast.error(boundErrorMessage(error, t.common.labels.error));
    }
  });

  const errors = form.formState.errors;

  return (
    <Dialog open={open} onOpenChange={(next) => (create.isPending ? undefined : onOpenChange(next))}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{tk.createTitle}</DialogTitle>
          <DialogDescription>{tk.createDescription}</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} noValidate className="space-y-4">
          <FormField label={tk.label} htmlFor={`${ids}-label`}>
            <Input
              id={`${ids}-label`}
              autoComplete="off"
              placeholder={tk.labelPlaceholder}
              {...form.register('label')}
            />
          </FormField>
          <FormField label={tk.topics} htmlFor={`${ids}-topics`} error={errors.topicIds?.message} required>
            <Controller
              control={form.control}
              name="topicIds"
              render={({ field }) => (
                <MultiSelect
                  id={`${ids}-topics`}
                  modal
                  options={options}
                  value={field.value}
                  onChange={field.onChange}
                  placeholder={tk.topicsPlaceholder}
                  searchPlaceholder={tk.topicsSearch}
                  emptyText={tk.topicsEmpty}
                />
              )}
            />
          </FormField>
          <FormField label={tk.origins} htmlFor={`${ids}-origins`} helpText={tk.originsHelp} error={errors.origins?.message}>
            <Textarea
              id={`${ids}-origins`}
              rows={3}
              autoCapitalize="none"
              spellCheck={false}
              placeholder={tk.originsPlaceholder}
              aria-invalid={Boolean(errors.origins)}
              {...form.register('origins')}
            />
          </FormField>
          <DialogFooter>
            <Button type="button" variant="outline" disabled={create.isPending} onClick={() => onOpenChange(false)}>
              {t.common.actions.cancel}
            </Button>
            <Button type="submit" disabled={create.isPending}>
              {create.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {tk.submit}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
