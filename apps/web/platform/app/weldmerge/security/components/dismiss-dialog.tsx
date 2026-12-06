import { useEffect, useMemo } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Loader2 } from 'lucide-react';
import { z } from 'zod';
import { Button } from '@weldsuite/ui/components/button';
import { DatePicker } from '@weldsuite/ui/components/date-picker';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@weldsuite/ui/components/dialog';
import { Form, FormControl, FormDescription, FormField, FormItem, FormLabel, FormMessage } from '@weldsuite/ui/components/form';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@weldsuite/ui/components/select';
import { Textarea } from '@weldsuite/ui/components/textarea';
import {
  MERGE_FINDING_RESOLUTIONS,
  type MergeFindingKind,
  type MergeFindingResolution,
} from '@weldsuite/app-api-client/schemas/weldmerge-security';
import { useI18n } from '@/lib/i18n/provider';
import { fill } from '../../lib/format';

export interface DismissValues {
  resolution: MergeFindingResolution;
  note: string | null;
  /** ISO timestamp the finding opens again, or null. */
  dismissedUntil: string | null;
}

interface FormValues {
  resolution: string;
  note: string;
  until?: Date;
}

/** Midnight at the end of the picked day, in UTC, so the finding stays dismissed through that day. */
export function endOfDayIso(date: Date): string {
  return new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate(), 23, 59, 59)).toISOString();
}

/**
 * Dismisses one finding or a selection: a reason (required), a note and an
 * optional date the finding opens again. `onSubmit` rejects to keep the dialog
 * open; the caller shows the error.
 */
export function DismissDialog({
  open,
  onOpenChange,
  count = 1,
  defaultResolution,
  kinds,
  onSubmit,
}: Readonly<{
  open: boolean;
  onOpenChange: (open: boolean) => void;
  count?: number;
  defaultResolution?: MergeFindingResolution;
  /** The kinds of the finding(s) being dismissed; `revoked` is offered only when all are secrets. */
  kinds: readonly MergeFindingKind[];
  onSubmit: (values: DismissValues) => Promise<void>;
}>) {
  const { t } = useI18n();
  const td = t.weldmerge.security.dismiss;
  const tr = t.weldmerge.security;

  const schema = useMemo(
    () =>
      z.object({
        resolution: z.string().min(1, td.resolutionRequired),
        note: z.string().max(2000),
        until: z.date().optional(),
      }),
    [td.resolutionRequired],
  );

  const resolutions = useMemo(
    () => MERGE_FINDING_RESOLUTIONS.filter((resolution) => resolution !== 'revoked' || (kinds.length > 0 && kinds.every((kind) => kind === 'secret'))),
    [kinds],
  );

  const form = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: { resolution: defaultResolution ?? '', note: '', until: undefined },
  });

  useEffect(() => {
    if (open) form.reset({ resolution: defaultResolution ?? '', note: '', until: undefined });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reset on open only
  }, [open]);

  const submit = form.handleSubmit(async (values) => {
    const note = values.note.trim();
    try {
      await onSubmit({
        resolution: values.resolution as MergeFindingResolution,
        note: note === '' ? null : note,
        dismissedUntil: values.until ? endOfDayIso(values.until) : null,
      });
      onOpenChange(false);
    } catch {
      // The caller has told the person; the dialog stays so nothing typed is lost.
    }
  });

  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  tomorrow.setHours(0, 0, 0, 0);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{count > 1 ? fill(td.titleBulk, { count }) : td.title}</DialogTitle>
          <DialogDescription>{td.description}</DialogDescription>
        </DialogHeader>
        <Form {...form}>
          <form onSubmit={submit} className="space-y-4">
            <FormField
              control={form.control}
              name="resolution"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{td.resolution}</FormLabel>
                  <Select value={field.value} onValueChange={field.onChange}>
                    <FormControl>
                      <SelectTrigger className="w-full">
                        <SelectValue placeholder={td.selectResolution} />
                      </SelectTrigger>
                    </FormControl>
                    <SelectContent>
                      {resolutions.map((resolution) => (
                        <SelectItem key={resolution} value={resolution}>
                          {tr.resolution[resolution]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {field.value !== '' && (
                    <FormDescription>{tr.resolutionHint[field.value as MergeFindingResolution]}</FormDescription>
                  )}
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="note"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{td.note}</FormLabel>
                  <FormControl>
                    <Textarea {...field} rows={3} maxLength={2000} placeholder={td.notePlaceholder} />
                  </FormControl>
                  <FormDescription>{td.noteHint}</FormDescription>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="until"
              render={({ field }) => (
                <FormItem className="flex flex-col">
                  <FormLabel>{td.until}</FormLabel>
                  <FormControl>
                    <DatePicker date={field.value} onDateChange={field.onChange} disabledDays={{ before: tomorrow }} className="w-full justify-start" />
                  </FormControl>
                  <FormDescription>{td.untilHint}</FormDescription>
                </FormItem>
              )}
            />
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
                {td.cancel}
              </Button>
              <Button type="submit" disabled={form.formState.isSubmitting}>
                {form.formState.isSubmitting && <Loader2 className="animate-spin" />}
                {td.submit}
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}
