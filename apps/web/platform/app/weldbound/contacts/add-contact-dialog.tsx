import { useEffect, useId, useMemo } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { z } from 'zod';
import { Button } from '@weldsuite/ui/components/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@weldsuite/ui/components/dialog';
import { FormField } from '@weldsuite/ui/components/form-field';
import { Input } from '@weldsuite/ui/components/input';
import { Label } from '@weldsuite/ui/components/label';
import { MultiSelect } from '@weldsuite/ui/components/multi-select';
import { Switch } from '@weldsuite/ui/components/switch';
import { Textarea } from '@weldsuite/ui/components/textarea';
import { useBoundSettings, useBoundTopics, useCreateBoundContact } from '@/hooks/queries/use-bound-queries';
import { useI18n } from '@/lib/i18n/provider';
import { boundErrorMessage } from '../lib/format';

interface AddContactValues {
  email: string;
  firstName: string;
  lastName: string;
  topicIds: string[];
  note: string;
  doubleOptIn: boolean;
}

/**
 * Adds a contact by hand. WeldBound only holds people who agreed to receive
 * email, so the note on how consent was given is required and goes into the
 * consent log. Double opt-in starts from the workspace setting.
 */
export function AddContactDialog({
  open,
  onOpenChange,
}: Readonly<{ open: boolean; onOpenChange: (open: boolean) => void }>) {
  const { t } = useI18n();
  const ta = t.weldbound.contacts.add;
  const ids = useId();
  const topics = useBoundTopics(open);
  const settings = useBoundSettings(open);
  const create = useCreateBoundContact();

  const schema = useMemo(
    () =>
      z.object({
        email: z.string().trim().max(320).pipe(z.email(ta.validation.email)),
        firstName: z.string().trim().max(255),
        lastName: z.string().trim().max(255),
        topicIds: z.array(z.string()).min(1, ta.validation.topics),
        note: z.string().trim().min(1, ta.validation.note).max(2000),
        doubleOptIn: z.boolean(),
      }),
    [ta],
  );

  const defaultDoubleOptIn = settings.data?.doubleOptIn ?? true;
  const form = useForm<AddContactValues>({
    resolver: zodResolver(schema),
    defaultValues: { email: '', firstName: '', lastName: '', topicIds: [], note: '', doubleOptIn: true },
  });
  const { reset } = form;

  useEffect(() => {
    if (open) {
      reset({ email: '', firstName: '', lastName: '', topicIds: [], note: '', doubleOptIn: defaultDoubleOptIn });
    }
  }, [open, defaultDoubleOptIn, reset]);

  const options = useMemo(
    () => (topics.data ?? []).filter((topic) => !topic.archivedAt).map((topic) => ({ value: topic.id, label: topic.name })),
    [topics.data],
  );

  const submit = form.handleSubmit(async (values) => {
    try {
      const res = await create.mutateAsync({
        email: values.email,
        firstName: values.firstName || undefined,
        lastName: values.lastName || undefined,
        topicIds: values.topicIds,
        note: values.note,
        doubleOptIn: values.doubleOptIn,
      });
      const pending = res.data.subscriptions.some((subscription) => subscription.status === 'pending');
      toast.success(pending ? ta.createdPending : ta.created);
      onOpenChange(false);
    } catch (error) {
      toast.error(boundErrorMessage(error, t.common.labels.error));
    }
  });

  const errors = form.formState.errors;

  return (
    <Dialog open={open} onOpenChange={(next) => (create.isPending ? undefined : onOpenChange(next))}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{ta.title}</DialogTitle>
          <DialogDescription>{ta.description}</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} noValidate className="space-y-4">
          <FormField label={ta.email} htmlFor={`${ids}-email`} error={errors.email?.message} required>
            <Input
              id={`${ids}-email`}
              type="email"
              inputMode="email"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              aria-invalid={Boolean(errors.email)}
              {...form.register('email')}
            />
          </FormField>
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField label={ta.firstName} htmlFor={`${ids}-first`}>
              <Input id={`${ids}-first`} autoComplete="off" {...form.register('firstName')} />
            </FormField>
            <FormField label={ta.lastName} htmlFor={`${ids}-last`}>
              <Input id={`${ids}-last`} autoComplete="off" {...form.register('lastName')} />
            </FormField>
          </div>
          <FormField
            label={ta.topics}
            htmlFor={`${ids}-topics`}
            error={errors.topicIds?.message}
            helpText={topics.isSuccess && options.length === 0 ? ta.noTopics : undefined}
            required
          >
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
                  placeholder={ta.topicsPlaceholder}
                  searchPlaceholder={ta.topicsSearch}
                  emptyText={ta.topicsEmpty}
                />
              )}
            />
          </FormField>
          <FormField
            label={ta.note}
            htmlFor={`${ids}-note`}
            helpText={ta.noteHelp}
            error={errors.note?.message}
            required
          >
            <Textarea
              id={`${ids}-note`}
              rows={3}
              aria-invalid={Boolean(errors.note)}
              {...form.register('note')}
            />
          </FormField>
          <div className="flex items-start justify-between gap-4 rounded-md border p-3">
            <div className="min-w-0 space-y-0.5">
              <Label htmlFor={`${ids}-doi`}>{ta.doubleOptIn}</Label>
              <p className="text-sm text-muted-foreground">{ta.doubleOptInHelp}</p>
            </div>
            <Controller
              control={form.control}
              name="doubleOptIn"
              render={({ field }) => (
                <Switch id={`${ids}-doi`} checked={field.value} onCheckedChange={field.onChange} />
              )}
            />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" disabled={create.isPending} onClick={() => onOpenChange(false)}>
              {t.common.actions.cancel}
            </Button>
            <Button type="submit" disabled={create.isPending}>
              {create.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {ta.submit}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
