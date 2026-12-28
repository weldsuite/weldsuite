import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@weldsuite/ui/components/select';
import { cn } from '@/lib/utils';

/** A plain list to choose one value from, in the app's own style; '' is nothing chosen yet and shows the placeholder. */
export function ChoiceSelect<T extends string>({
  id,
  value,
  options,
  onChange,
  placeholder,
  ariaLabel,
  disabled,
  size,
  className,
}: Readonly<{
  id?: string;
  value: T | '';
  options: readonly { value: T; label: string }[];
  onChange: (value: T) => void;
  placeholder?: string;
  ariaLabel?: string;
  disabled?: boolean;
  size?: 'sm' | 'default';
  className?: string;
}>) {
  return (
    <Select value={value} disabled={disabled} onValueChange={(next) => onChange(next as T)}>
      <SelectTrigger id={id} size={size} aria-label={ariaLabel} className={cn('bg-background [&>span]:min-w-0', className)}>
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent>
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
