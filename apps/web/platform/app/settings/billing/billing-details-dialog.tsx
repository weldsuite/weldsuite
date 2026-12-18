import { useEffect } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@weldsuite/ui/components/button';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@weldsuite/ui/components/dialog';
import { Form } from '@weldsuite/ui/components/form';
import { useI18n } from '@/lib/i18n/provider';
import { useUpdateWorkspaceSettings } from '@/hooks/queries/use-settings-queries';
import { toBillingDetailsPayload, type BillingDetails } from './billing-details';
import { BillingDetailsFields, getBillingDetailsSchema } from './billing-details-fields';

interface BillingDetailsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The persisted details; the form edits its own copy and only saves on submit. */
  details: BillingDetails;
  /** Called after the details were saved (a checkout waiting on them continues). */
  onSaved?: () => void;
}

export function BillingDetailsDialog({ open, onOpenChange, details, onSaved }: Readonly<BillingDetailsDialogProps>) {
  const { t, format } = useI18n();
  const ts = t.settings.billing;
  const updateMutation = useUpdateWorkspaceSettings();
  const isSaving = updateMutation.isPending;

  const form = useForm<BillingDetails>({
    resolver: zodResolver(getBillingDetailsSchema({ t, format })),
    defaultValues: details,
  });

  // Every time the dialog opens it starts from what is saved, so a cancelled
  // edit never lingers.
  useEffect(() => {
    if (open) form.reset(details);
  }, [open, details, form]);

  const onSubmit = async (values: BillingDetails) => {
    try {
      await updateMutation.mutateAsync(toBillingDetailsPayload(values));
      toast.success(ts.messages.updateSuccess);
      onSaved?.();
      onOpenChange(false);
    } catch {
      toast.error(ts.messages.updateFailed);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[500px]" aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{ts.updateBillingDetails}</DialogTitle>
        </DialogHeader>

        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} noValidate className="space-y-4">
            <BillingDetailsFields form={form} />

            <DialogFooter className="gap-2 sm:gap-2 pt-2">
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={isSaving}>
                {t.common.actions.cancel}
              </Button>
              <Button type="submit" disabled={isSaving}>
                {isSaving ? (
                  <>
                    <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
                    {t.settings.actions.saving}
                  </>
                ) : (
                  ts.updateBillingDetails
                )}
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}
