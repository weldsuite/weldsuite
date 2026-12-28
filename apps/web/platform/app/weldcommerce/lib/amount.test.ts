import { afterEach, describe, expect, it, vi } from 'vitest';
import { MONEY_PATTERN, amountHint, amountOrNull, amountText } from './amount';

const env = vi.hoisted(() => ({ moneyLocale: 'nl-NL' as string | undefined }));
vi.mock('@/lib/weldbooks/workspace-format', () => ({ getWorkspaceFormat: () => ({ moneyLocale: env.moneyLocale }) }));

afterEach(() => {
  env.moneyLocale = 'nl-NL';
});

describe('amountText', () => {
  it('writes an amount with a point, whichever separator was typed', () => {
    expect(amountText(' 12,50 ')).toBe('12.50');
    expect(amountText('12.50')).toBe('12.50');
  });

  it('reads thousands in the notation of the workspace', () => {
    expect(amountText('1.234,50')).toBe('1234.5');
    env.moneyLocale = 'en-US';
    expect(amountText('1,234.50')).toBe('1234.5');
  });

  it('does not guess whether one separator before three digits means thousands', () => {
    expect(MONEY_PATTERN.test(amountText('1,555'))).toBe(false);
    expect(MONEY_PATTERN.test(amountText('1.555'))).toBe(false);
  });

  it('leaves what is not an amount for the field to refuse', () => {
    expect(amountText('abc')).toBe('abc');
    expect(amountOrNull('  ')).toBeNull();
  });
});

it('shows a hint in the notation of the amounts on screen', () => {
  expect(amountHint('6.95')).toBe('6,95');
  env.moneyLocale = 'en-US';
  expect(amountHint(6.95)).toBe('6.95');
});
