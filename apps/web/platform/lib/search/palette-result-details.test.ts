import { describe, expect, it } from 'vitest';
import { en } from '@weldsuite/i18n/locales/en';
import { nl } from '@weldsuite/i18n/locales/nl';
import { humanizeState, paletteItemDetail, stateLabel } from './palette-result-details';

describe('paletteItemDetail', () => {
  it('words a task status instead of showing the raw value', () => {
    expect(paletteItemDetail({ subtitle: '6', status: 'todo' }, en, 'en-US')).toBe('6 · To do');
    expect(paletteItemDetail({ subtitle: '6', status: 'todo' }, nl, 'nl-NL')).toBe('6 · Te doen');
  });

  it('words a domain status after its registrar', () => {
    expect(paletteItemDetail({ subtitle: 'External', status: 'pending' }, en, 'en-US')).toBe('External · Pending');
  });

  it('formats an order total as money in the locale', () => {
    const detail = paletteItemDetail({ subtitle: 'Ann', amount: '31.15', currency: 'EUR' }, nl, 'nl-NL') ?? '';
    expect(detail.startsWith('Ann · ')).toBe(true);
    expect(detail).toContain('31,15');
    expect(detail).not.toContain('EUR');
  });

  it('shows a kind before the status', () => {
    expect(paletteItemDetail({ kind: 'purchase_invoice', status: 'processed' }, en, 'en-US')).toBe(
      'Purchase invoice · Processed',
    );
  });

  it('is empty without any text', () => {
    expect(paletteItemDetail({}, en, 'en-US')).toBeUndefined();
  });

  it('humanizes a state without a translation', () => {
    expect(stateLabel(en, 'waiting_for_customer')).toBe('Waiting for customer');
    expect(humanizeState('in_progress')).toBe('In progress');
  });

  it('keeps en and nl states in step', () => {
    expect(Object.keys(nl.sweep.shared.commandPalette.states).sort()).toEqual(
      Object.keys(en.sweep.shared.commandPalette.states).sort(),
    );
  });
});
