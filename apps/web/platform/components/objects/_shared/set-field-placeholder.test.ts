import { afterEach, describe, expect, it, vi } from 'vitest';
import { setFieldPlaceholder } from './set-field-placeholder';

const env = vi.hoisted(() => ({ locale: 'en' }));
vi.mock('@weldsuite/i18n', () => ({ getLocale: () => env.locale }));

const translate = (template: string) => (_path: string, params?: Record<string, string | number>) =>
  template.replace('{label}', String(params?.label));
const english = translate('Set {label}…');

afterEach(() => {
  env.locale = 'en';
});

describe('setFieldPlaceholder', () => {
  it('writes the label without a capital inside the sentence', () => {
    expect(setFieldPlaceholder(english, 'Job title')).toBe('Set job title…');
    expect(setFieldPlaceholder(english, 'Phone')).toBe('Set phone…');
  });

  it('ends an abbreviation with one ellipsis', () => {
    expect(setFieldPlaceholder(english, 'Emp. no.')).toBe('Set emp. no…');
  });

  it.each(['VAT number', 'LinkedIn URL', 'T-shirt size'])('keeps the capitals of %s', (label) => {
    expect(setFieldPlaceholder(english, label)).toBe(`Set ${label}…`);
  });

  it('keeps the capital of a label that starts the sentence', () => {
    expect(setFieldPlaceholder(translate('{label} instellen…'), 'Functietitel')).toBe('Functietitel instellen…');
  });

  it('keeps the capital of German nouns', () => {
    env.locale = 'de';
    expect(setFieldPlaceholder(translate('Lege {label} fest…'), 'Abteilung')).toBe('Lege Abteilung fest…');
  });
});
