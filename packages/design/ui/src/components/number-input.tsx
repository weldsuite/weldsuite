import { forwardRef, type ChangeEvent, type ComponentProps } from 'react';
import { Minus, Plus } from 'lucide-react';
import { Input } from '@weldsuite/ui/components/input';
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from '@weldsuite/ui/components/input-group';
import { useUiLabels } from '@weldsuite/ui/providers/ui-labels-provider';
import { cn } from '@weldsuite/ui/lib/utils';

export interface NumberInputProps extends Omit<ComponentProps<typeof Input>, 'value' | 'onChange' | 'type'> {
  value: number | undefined;
  /** `undefined` while the field is empty, so a form can report it as missing instead of 0 or NaN. */
  onValueChange: (value: number | undefined) => void;
  /**
   * Puts a − and a + button on either side of the field, for a count people
   * nudge more than type (seats, quantities). Each press moves by `step` (1
   * when not set) and stays within `min` and `max`; the field can still be
   * typed in. `className` then sizes the whole control.
   */
  stepper?: boolean;
  /**
   * With `stepper`: called when + is pressed at `max` or − at `min`. Given,
   * the button at a limit stays pressable (and says it is unavailable to
   * assistive technology), so the caller can explain the limit, for example
   * in a popover anchored to the field.
   */
  onLimit?: (limit: 'min' | 'max') => void;
}

function toNumber(value: ComponentProps<'input'>['min']): number | undefined {
  if (value === undefined || value === '') return undefined;
  const number = Number(value);
  return Number.isFinite(number) ? number : undefined;
}

/** A whole-number field for react-hook-form: the form holds a number (or nothing), never a string or NaN. */
export const NumberInput = forwardRef<HTMLInputElement, NumberInputProps>(function NumberInput(
  { value, onValueChange, stepper = false, onLimit, ...props },
  ref,
) {
  const labels = useUiLabels().numberInput;
  const current = typeof value === 'number' && !Number.isNaN(value) ? value : undefined;
  const handleChange = (event: ChangeEvent<HTMLInputElement>) =>
    onValueChange(event.target.value === '' ? undefined : Number(event.target.value));

  if (!stepper) {
    return (
      <Input
        {...props}
        ref={ref}
        type="number"
        inputMode="numeric"
        value={current ?? ''}
        onChange={handleChange}
      />
    );
  }

  const { className, disabled, ...inputProps } = props;
  const min = toNumber(props.min);
  const max = toNumber(props.max);
  const step = toNumber(props.step) || 1;
  const clamp = (next: number) => Math.min(max ?? Infinity, Math.max(min ?? -Infinity, next));
  const stepBy = (direction: 1 | -1) => onValueChange(clamp((current ?? min ?? 0) + direction * step));
  const atMin = current !== undefined && min !== undefined && current <= min;
  const atMax = current !== undefined && max !== undefined && current >= max;
  // 32px buttons; on a touch screen an invisible ring makes the target 44px.
  const buttonClass =
    "relative pointer-coarse:after:absolute pointer-coarse:after:-inset-1.5 pointer-coarse:after:content-[''] aria-disabled:opacity-50";
  // At a limit a button is disabled, unless the caller explains the limit:
  // then it stays pressable and only reads as unavailable.
  const limitProps = (atLimit: boolean, limit: 'min' | 'max', direction: 1 | -1) =>
    onLimit && atLimit && !disabled
      ? { 'aria-disabled': true, onClick: () => onLimit(limit) }
      : { disabled: disabled || atLimit, onClick: () => stepBy(direction) };

  return (
    <InputGroup data-disabled={disabled ? 'true' : undefined} className={cn('w-auto', className)}>
      <InputGroupAddon align="inline-start">
        <InputGroupButton
          size="icon-sm"
          className={buttonClass}
          aria-label={labels.decrease}
          aria-controls={props.id}
          {...limitProps(atMin, 'min', -1)}
        >
          <Minus aria-hidden="true" />
        </InputGroupButton>
      </InputGroupAddon>
      <InputGroupInput
        {...inputProps}
        ref={ref}
        type="number"
        inputMode="numeric"
        disabled={disabled}
        value={current ?? ''}
        onChange={handleChange}
        className="w-12 px-0 text-center tabular-nums [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
      />
      <InputGroupAddon align="inline-end">
        <InputGroupButton
          size="icon-sm"
          className={buttonClass}
          aria-label={labels.increase}
          aria-controls={props.id}
          {...limitProps(atMax, 'max', 1)}
        >
          <Plus aria-hidden="true" />
        </InputGroupButton>
      </InputGroupAddon>
    </InputGroup>
  );
});
