/**
 * Where a keyboard-wedge barcode scanner types: the scanner writes the code and
 * presses Enter. A person can type a code by hand the same way.
 */
import { useState, type KeyboardEvent } from 'react';
import { ScanBarcode } from 'lucide-react';
import { Input } from '@weldsuite/ui/components/input';
import { cn } from '@/lib/utils';

export function ScanField({
  label,
  placeholder = label,
  onScan,
  disabled,
  className,
}: Readonly<{ label: string; /** Empty where the label already stands above the field. */ placeholder?: string; onScan: (code: string) => void; disabled?: boolean; className?: string }>) {
  const [value, setValue] = useState('');
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    // An Enter that only confirms an input method's composition is not the scanner's.
    if (event.key !== 'Enter' || event.nativeEvent.isComposing || event.keyCode === 229) return;
    event.preventDefault();
    const code = value.trim();
    setValue('');
    if (code) onScan(code);
  };
  return (
    <div className={cn('relative', className)}>
      <ScanBarcode className="pointer-events-none absolute left-3 top-1/2 size-5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
      <Input
        aria-label={label}
        placeholder={placeholder}
        value={value}
        disabled={disabled}
        autoComplete="off"
        autoCapitalize="off"
        spellCheck={false}
        enterKeyHint="done"
        onChange={(event) => setValue(event.target.value)}
        onKeyDown={onKeyDown}
        className="h-12 pl-11 text-base"
      />
    </div>
  );
}

/** A scan equals a code when only case and outer spaces differ (the backend's rule). */
export function codeMatches(scanned: string, ...codes: Array<string | null | undefined>): boolean {
  const wanted = scanned.trim().toLowerCase();
  return codes.some((code) => code?.trim().toLowerCase() === wanted);
}
