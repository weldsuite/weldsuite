import { useId, type ReactNode, type Ref } from 'react';
import type { LucideIcon } from 'lucide-react';
import { FieldError } from '@weldsuite/ui/components/field';
import { Label } from '@weldsuite/ui/components/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@weldsuite/ui/components/select';
import { Switch } from '@weldsuite/ui/components/switch';

const LABEL = 'text-xs font-medium text-gray-700 dark:text-muted-foreground';

/** A titled block of settings in the builder's right column. */
export function BuilderSection({ title, children }: Readonly<{ title: string; children: ReactNode }>) {
  return (
    <section className="space-y-4">
      <h3 className="text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-muted-foreground">{title}</h3>
      <div className="space-y-5">{children}</div>
    </section>
  );
}

/** A label above its control, with the error of a required field that was left empty under it. */
export function BuilderField({
  label,
  error,
  children,
}: Readonly<{
  label: string;
  error?: string | false;
  children: (control: { id: string; 'aria-invalid': boolean; 'aria-describedby': string | undefined }) => ReactNode;
}>) {
  const id = useId();
  const errorId = `${id}-error`;
  return (
    <div>
      <Label htmlFor={id} className={`${LABEL} mb-1.5 block`}>
        {label}
      </Label>
      {children({ id, 'aria-invalid': Boolean(error), 'aria-describedby': error ? errorId : undefined })}
      {error && (
        <FieldError id={errorId} className="mt-1.5 text-xs">
          {error}
        </FieldError>
      )}
    </div>
  );
}

export interface BuilderOption {
  value: string;
  label: string;
  icon?: LucideIcon;
  /** A colour to show in front of the label. */
  swatch?: string;
}

interface BuilderSelectProps {
  label: string;
  value: string;
  options: readonly BuilderOption[];
  onChange: (value: string) => void;
  placeholder?: string;
  error?: string | false;
  ref?: Ref<HTMLButtonElement>;
}

/** One choice out of a list. */
export function BuilderSelect({ label, value, options, onChange, placeholder, error, ref }: Readonly<BuilderSelectProps>) {
  return (
    <BuilderField label={label} error={error}>
      {(control) => (
        <Select value={value} onValueChange={onChange}>
          <SelectTrigger ref={ref} {...control} className="bg-white shadow-none dark:bg-background">
            <SelectValue placeholder={placeholder} />
          </SelectTrigger>
          <SelectContent className="max-h-[300px]">
            {options.map(({ value: option, label: name, icon: Icon, swatch }) => (
              <SelectItem key={option} value={option}>
                {Icon && <Icon className="size-3.5 text-gray-500" aria-hidden="true" />}
                {swatch && <span className="size-3.5 rounded border border-gray-300" style={{ backgroundColor: swatch }} aria-hidden="true" />}
                {name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
    </BuilderField>
  );
}

export function BuilderSwitch({ label, checked, onChange }: Readonly<{ label: string; checked: boolean; onChange: (checked: boolean) => void }>) {
  const id = useId();
  return (
    <div className="flex items-center justify-between">
      <Label htmlFor={id} className={LABEL}>
        {label}
      </Label>
      <Switch id={id} checked={checked} onCheckedChange={onChange} />
    </div>
  );
}
