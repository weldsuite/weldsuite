import { useId, type ReactNode } from 'react';
import { RadioGroup, RadioGroupItem } from '@weldsuite/ui/components/radio-group';
import { cn } from '@weldsuite/ui/lib/utils';

export interface RadioCardOption<T extends string> {
  value: T;
  label: string;
  /** A picture of the choice above its name. It is decorative: the label says what it is. */
  picture?: ReactNode;
}

export interface RadioCardsProps<T extends string> {
  /** Names the group for assistive tech. */
  label: string;
  value: T;
  onValueChange: (value: T) => void;
  options: ReadonlyArray<RadioCardOption<T>>;
  disabled?: boolean;
  /** The id of a hint about the picked choice, read with the group. */
  'aria-describedby'?: string;
  /** Sets the number of columns, such as `sm:grid-cols-5`; two by default. */
  className?: string;
}

/**
 * One choice out of a few, each a card with a picture and its name: for
 * choices people recognise by how they look (a theme, where a form shows on a
 * page). It is a radio group, so the arrow keys move the choice. Choices that
 * are only words are a `Select` or a `SegmentedControl`.
 */
export function RadioCards<T extends string>({
  label,
  value,
  onValueChange,
  options,
  disabled,
  'aria-describedby': describedBy,
  className,
}: Readonly<RadioCardsProps<T>>) {
  const id = useId();
  return (
    <RadioGroup
      aria-label={label}
      aria-describedby={describedBy}
      value={value}
      onValueChange={(next) => onValueChange(next as T)}
      disabled={disabled}
      className={cn('grid-cols-2', className)}
    >
      {options.map((option) => (
        <label
          key={option.value}
          htmlFor={`${id}-${option.value}`}
          className={cn(
            'relative flex min-w-0 cursor-pointer flex-col overflow-hidden rounded-lg border bg-background transition-colors',
            'hover:border-foreground/25 has-[[data-state=checked]]:border-primary has-[[data-state=checked]]:ring-1 has-[[data-state=checked]]:ring-primary',
            'has-[:focus-visible]:ring-[3px] has-[:focus-visible]:ring-ring/50 has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-50',
          )}
        >
          <RadioGroupItem id={`${id}-${option.value}`} value={option.value} className="sr-only" />
          {option.picture && (
            <span aria-hidden="true" className="block border-b bg-muted/40">
              {option.picture}
            </span>
          )}
          <span className="px-3 py-2 text-sm font-medium">{option.label}</span>
        </label>
      ))}
    </RadioGroup>
  );
}
