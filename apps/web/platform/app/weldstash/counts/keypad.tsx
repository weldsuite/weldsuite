/** A big number pad for counting with a thumb; typing digits and Enter works too. */
import { Delete } from 'lucide-react';
import { Button } from '@weldsuite/ui/components/button';

const MAX = 1_000_000;

export function pushDigit(value: string, digit: string): string {
  const next = `${value}${digit}`.replace(/^0+(?=\d)/, '');
  return Number(next) > MAX ? value : next;
}

export function Keypad({
  value,
  onChange,
  onSubmit,
  labels,
  disabled,
}: Readonly<{
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  labels: { keypad: string; erase: string; value: string; submit: string };
  disabled?: boolean;
}>) {
  return (
    <form
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (value !== '') onSubmit();
      }}
    >
      <input
        aria-label={labels.value}
        // The pad below is the keyboard on a phone.
        inputMode="none"
        pattern="[0-9]*"
        autoComplete="off"
        value={value}
        onChange={(event) => {
          const digits = event.target.value.replace(/\D/g, '');
          if (Number(digits) <= MAX) onChange(digits);
        }}
        className="h-20 w-full rounded-2xl border bg-background text-center text-5xl font-semibold tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-ring"
      />
      <div role="group" aria-label={labels.keypad} className="grid grid-cols-3 gap-2">
        {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((digit) => (
          <Button key={digit} type="button" variant="outline" className="h-16 text-2xl" disabled={disabled} onClick={() => onChange(pushDigit(value, digit))}>
            {digit}
          </Button>
        ))}
        <Button type="button" variant="ghost" className="h-16" aria-label={labels.erase} disabled={disabled} onClick={() => onChange(value.slice(0, -1))}>
          <Delete className="size-6" aria-hidden="true" />
        </Button>
        <Button type="button" variant="outline" className="h-16 text-2xl" disabled={disabled} onClick={() => onChange(pushDigit(value, '0'))}>
          0
        </Button>
        <span />
      </div>
      <Button type="submit" className="h-14 w-full text-base" disabled={disabled || value === ''}>
        {labels.submit}
      </Button>
    </form>
  );
}
