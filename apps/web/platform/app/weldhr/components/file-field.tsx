/** A file input with the app's own button and words; the browser's own shows them in the browser's language. */

import type { Ref } from 'react';
import { FileUp } from 'lucide-react';
import { buttonVariants } from '@weldsuite/ui/components/button';
import { useTranslations } from '@weldsuite/i18n/client';
import { cn } from '@/lib/utils';

export function FileField({
  id,
  fileName,
  accept,
  onPick,
  invalid,
  describedBy,
  ref,
}: Readonly<{
  /** The input's id, for the field's `<Label htmlFor>`. */
  id: string;
  /** The chosen file's name, or null when there is none. */
  fileName: string | null;
  accept: string;
  onPick: (file: File) => void;
  invalid?: boolean;
  /** The id of the field's hint or error. */
  describedBy?: string;
  /** The input itself, to give it back the focus. */
  ref?: Ref<HTMLInputElement>;
}>) {
  const t = useTranslations();
  return (
    <div className="relative flex min-w-0 flex-1 items-center gap-2">
      {/* Hidden from sight only: it still takes the focus and opens with the keyboard. */}
      <input
        ref={ref}
        id={id}
        type="file"
        accept={accept}
        aria-invalid={invalid}
        aria-describedby={cn(`${id}-name`, describedBy)}
        className="peer sr-only"
        onChange={(event) => {
          const file = event.target.files?.[0];
          // So that picking the same file again counts as a change.
          event.target.value = '';
          if (file) onPick(file);
        }}
      />
      <label
        htmlFor={id}
        className={cn(
          buttonVariants({ variant: 'outline' }),
          'shrink-0 cursor-pointer peer-focus-visible:border-ring peer-focus-visible:ring-[3px] peer-focus-visible:ring-ring/50 peer-aria-invalid:border-destructive',
        )}
      >
        <FileUp />
        {t('weldhr.common.chooseFile')}
      </label>
      <span id={`${id}-name`} className="min-w-0 truncate text-sm text-muted-foreground" title={fileName ?? undefined}>
        {fileName ?? t('weldhr.common.noFileChosen')}
      </span>
    </div>
  );
}
