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
  /** Left out when the title is the whole question ("Delete list Dealers?"). */
  description?: React.ReactNode;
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
      <DialogContent className="sm:max-w-md" {...(description ? {} : { 'aria-describedby': undefined })}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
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

export type ConfirmOptions = Pick<ConfirmDialogProps, 'title' | 'description' | 'confirmLabel' | 'cancelLabel' | 'variant'>;

/**
 * `ConfirmDialog` as a question to await, in place of the browser's
 * `confirm()`: render `confirmDialog` and ask with
 * `if (!(await confirm({ title }))) return;`. Closing the dialog is a no.
 */
export function useConfirmDialog(): {
  confirm: (options: ConfirmOptions) => Promise<boolean>;
  confirmDialog: React.ReactNode;
} {
  const [options, setOptions] = React.useState<ConfirmOptions | null>(null);
  const [open, setOpen] = React.useState(false);
  const answer = React.useRef<((confirmed: boolean) => void) | null>(null);

  const settle = React.useCallback((confirmed: boolean) => {
    answer.current?.(confirmed);
    answer.current = null;
    // The options stay, so the text doesn't vanish while the dialog fades out.
    setOpen(false);
  }, []);

  const confirm = React.useCallback(
    (next: ConfirmOptions) =>
      new Promise<boolean>((resolve) => {
        answer.current?.(false);
        answer.current = resolve;
        setOptions(next);
        setOpen(true);
      }),
    [],
  );

  // A page that goes away takes its question with it.
  React.useEffect(() => () => answer.current?.(false), []);

  const confirmDialog = options && (
    <ConfirmDialog
      {...options}
      open={open}
      onOpenChange={(next) => {
        if (!next) settle(false);
      }}
      onConfirm={() => settle(true)}
    />
  );
  return { confirm, confirmDialog };
}
