import type { ComponentProps } from 'react';
import { NativeSelect } from '@weldsuite/ui/components/native-select';
import { getLocale } from '@/lib/i18n';
import { currencyOptions } from '@/lib/weldbooks/currencies';

function currencyNames(): Intl.DisplayNames | null {
  try {
    return new Intl.DisplayNames([getLocale()], { type: 'currency' });
  } catch {
    return null;
  }
}

/** Every currency the browser knows that `listed` doesn't have, by code. */
function otherCurrencies(listed: readonly string[]): string[] {
  const all = typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('currency') : [];
  return all.filter((code) => !listed.includes(code));
}

/**
 * Picks a currency: the common ones first, then every other. Typing a code
 * jumps to it. A value that is on neither list stays selectable, and an empty
 * value shows an empty choice until one is picked.
 */
export function CurrencySelect({
  value,
  ...props
}: Readonly<Omit<ComponentProps<typeof NativeSelect>, 'children' | 'value'> & { value: string }>) {
  const names = currencyNames();
  const common = currencyOptions(value);
  const option = (code: string) => {
    const name = names?.of(code);
    return (
      <option key={code} value={code}>
        {name && name !== code ? `${code} · ${name}` : code}
      </option>
    );
  };

  return (
    <NativeSelect value={value} {...props}>
      {value === '' && <option value="" />}
      {common.map(option)}
      <hr />
      {otherCurrencies(common).map(option)}
    </NativeSelect>
  );
}
