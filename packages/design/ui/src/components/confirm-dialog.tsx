import * as React from 'react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogFooter,
  DialogTitle,
  DialogDescription,
} from '@weldsuite/ui/components/dialog';
import { ErrorBanner } from '@weldsuite/ui/components/error-banner';
import { Button, buttonVariants } from '@weldsuite/ui/components/button';
import { cn } from '@weldsuite/ui/lib/utils';
import { Loader2 } from 'lucide-react';
import { useUiLabels } from '@weldsuite/ui/providers/ui-labels-provider';

export interface ConfirmDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: React.ReactNode;
  /** Defaults to the `confirm` label of `UiLabelsProvider`. */
  confirmLabel?: string;
  /** Defaults to the `cancel` label of `UiLabelsProvider`. */
  cancelLabel?: string;
  variant?: 'default' | 'destructive';
  loading?: boolean;
  /** Why the last try failed, shown in the dialog: a message on the page would sit behind it. */
  error?: string | null;
  /** Keeps Confirm disabled, e.g. until an acknowledgement in `description` is ticked. */
  confirmDisabled?: boolean;
  onConfirm: () => void | Promise<void>;
}

export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  cancelLabel,
  variant = 'default',
  loading = false,
  error,
  confirmDisabled = false,
  onConfirm,
}: Readonly<ConfirmDialogProps>) {
  const labels = useUiLabels();
  const [pending, setPending] = React.useState(false);
  const isLoading = loading || pending;

  const handleConfirm = async () => {
    setPending(true);
    try {
      await onConfirm();
    } finally {
      setPending(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={isLoading ? undefined : onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <ErrorBanner error={error} />
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            disabled={isLoading}
            onClick={() => onOpenChange(false)}
          >
            {cancelLabel ?? labels.cancel}
          </Button>
          <Button
            type="button"
            disabled={isLoading || confirmDisabled}
            onClick={handleConfirm}
            className={cn(variant === 'destructive' && buttonVariants({ variant: 'destructive' }))}
          >
            {isLoading && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
            {confirmLabel ?? labels.confirm}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
