import type { ReactNode } from 'react';
import { CopyButton } from '@weldsuite/ui/components/copy-button';
import { FormField } from '@weldsuite/ui/components/form-field';
import { InputGroup, InputGroupAddon, InputGroupInput } from '@weldsuite/ui/components/input-group';
import { useI18n } from '@/lib/i18n/provider';

/** A link to read, with a copy button in its field. What else to do with it (open it) goes beside the field. */
export function LinkField({
  id,
  label,
  url,
  placeholder,
  children,
}: Readonly<{
  id: string;
  label: string;
  /** Null while there is no link yet; the field then shows `placeholder`. */
  url: string | null;
  placeholder: string;
  children?: ReactNode;
}>) {
  const { t } = useI18n();
  const ts = t.weldformsResults.share.link;
  return (
    <FormField label={label} htmlFor={id}>
      <div className="flex flex-col gap-2 sm:flex-row">
        <InputGroup className="min-w-0 sm:flex-1">
          <InputGroupInput id={id} readOnly value={url ?? ''} placeholder={placeholder} className="min-w-0 text-ellipsis" onFocus={(e) => e.currentTarget.select()} />
          <InputGroupAddon align="inline-end" className="pr-1.5">
            <CopyButton value={url ?? ''} disabled={!url} label={ts.copy} copiedLabel={ts.copied} failedLabel={t.weldformsResults.common.copyFailed} />
          </InputGroupAddon>
        </InputGroup>
        {children}
      </div>
    </FormField>
  );
}
