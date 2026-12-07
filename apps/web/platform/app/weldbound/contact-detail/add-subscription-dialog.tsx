import { useEffect, useId, useMemo } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { z } from 'zod';
import type { BoundTopic } from '@weldsuite/app-api-client/schemas/bound';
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
import { Label } from '@weldsuite/ui/components/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@weldsuite/ui/components/select';
import { Switch } from '@weldsuite/ui/components/switch';
import { Textarea } from '@weldsuite/ui/components/textarea';
import { useAddBoundSubscription, useBoundSettings } from '@/hooks/queries/use-bound-queries';
import { useI18n } from '@/lib/i18n/provider';
import { boundErrorMessage } from '../lib/format';

interface AddSubscriptionValues {
  topicId: string;
  note: string;
  doubleOptIn: boolean;
}

/** Subscribes an existing contact to another topic, with a note on how consent was given. */
export function AddSubscriptionDialog({
  open,
  onOpenChange,
  personId,
  availableTopics,
}: Readonly<{
  open: boolean;
  onOpenChange: (open: boolean) => void;
  personId: string;
  /** Topics the contact is not subscribed to (or waiting on) yet. */
  availableTopics: readonly BoundTopic[];
}>) {
  const { t } = useI18n();
  const ta = t.weldbound.contacts.detail.addSubscription;
  const ids = useId();
  const settings = useBoundSettings(open);
  const add = useAddBoundSubscription();

  const schema = useMemo(
    () =>
      z.object({
        topicId: z.string().min(1, ta.validation.topic),
        note: z.string().trim().min(1, ta.validation.note).max(2000),
        doubleOptIn: z.boolean(),
      }),
    [ta],
  );
  const defaultDoubleOptIn = settings.data?.doubleOptIn ?? true;
  const form = useForm<AddSubscriptionValues>({
    resolver: zodResolver(schema),
    defaultValues: { topicId: '', note: '', doubleOptIn: true },
  });
  const { reset } = form;

  useEffect(() => {
    if (open) reset({ topicId: '', note: '', doubleOptIn: defaultDoubleOptIn });
  }, [open, defaultDoubleOptIn, reset]);

  const submit = form.handleSubmit(async (values) => {
    try {
      await add.mutateAsync({
        personId,
        input: { topicId: values.topicId, note: values.note, doubleOptIn: values.doubleOptIn },
      });
      toast.success(ta.added);
      onOpenChange(false);
    } catch (error) {
      toast.error(boundErrorMessage(error, t.common.labels.error));
    }
  });

  const errors = form.formState.errors;

  return (
    <Dialog open={open} onOpenChange={(next) => (add.isPending ? undefined : onOpenChange(next))}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{ta.title}</DialogTitle>
          <DialogDescription>{availableTopics.length === 0 ? ta.noTopicsLeft : ta.description}</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} noValidate className="space-y-4">
          <FormField label={ta.topic} htmlFor={`${ids}-topic`} error={errors.topicId?.message} required>
            <Controller
              control={form.control}
              name="topicId"
              render={({ field }) => (
                <Select value={field.value} onValueChange={field.onChange} disabled={availableTopics.length === 0}>
                  <SelectTrigger id={`${ids}-topic`} aria-invalid={Boolean(errors.topicId)}>
                    <SelectValue placeholder={ta.topicPlaceholder} />
                  </SelectTrigger>
                  <SelectContent>
                    {availableTopics.map((topic) => (
                      <SelectItem key={topic.id} value={topic.id}>
                        {topic.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            />
          </FormField>
          <FormField label={ta.note} htmlFor={`${ids}-note`} helpText={ta.noteHelp} error={errors.note?.message} required>
            <Textarea id={`${ids}-note`} rows={3} aria-invalid={Boolean(errors.note)} {...form.register('note')} />
          </FormField>
          <div className="flex items-center justify-between gap-4 rounded-md border p-3">
            <Label htmlFor={`${ids}-doi`}>{ta.doubleOptIn}</Label>
            <Controller
              control={form.control}
              name="doubleOptIn"
              render={({ field }) => (
                <Switch id={`${ids}-doi`} checked={field.value} onCheckedChange={field.onChange} />
              )}
            />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" disabled={add.isPending} onClick={() => onOpenChange(false)}>
              {t.common.actions.cancel}
            </Button>
            <Button type="submit" disabled={add.isPending || availableTopics.length === 0}>
              {add.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {ta.submit}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
