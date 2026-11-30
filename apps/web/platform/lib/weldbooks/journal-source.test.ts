import { describe, expect, it } from 'vitest';
import { en } from '@weldsuite/i18n/locales/en';
import { nl } from '@weldsuite/i18n/locales/nl';
import { journalEntryLabel, journalEntryTitle, journalSourceLabel } from './journal-source';

const labels = en.accounting.statusLabels.journalEntrySource;

describe('journalSourceLabel', () => {
  it('names a known source in words', () => {
    expect(journalSourceLabel('bank_reconciliation', labels)).toBe('Bank reconciliation');
    expect(journalSourceLabel('invoice', labels)).toBe('Invoice');
  });

  it('calls an entry without a source manual', () => {
    expect(journalSourceLabel(null, labels)).toBe('Manual entry');
    expect(journalSourceLabel('', labels)).toBe('Manual entry');
  });

  it('shows a source the dictionary does not know yet as plain words, never as the code', () => {
    expect(journalSourceLabel('credit_card_fee', labels)).toBe('credit card fee');
  });

  it('has the same sources in Dutch', () => {
    expect(Object.keys(nl.accounting.statusLabels.journalEntrySource).sort()).toEqual(Object.keys(labels).sort());
    expect(journalSourceLabel('invoice', nl.accounting.statusLabels.journalEntrySource)).toBe('Factuur');
  });
});

describe('journal entry title and label', () => {
  it('titles an entry by its number, not by the internal transaction id in its reference', () => {
    const entry = { entryNumber: 'JE-0002', reference: 'tr_yKZT2k6zZd6TPh4CybuZJ', description: 'Invoice INV-0002 - WeldSuite' };
    expect(journalEntryTitle(entry)).toBe('JE-0002');
    expect(journalEntryLabel(entry)).toBe('JE-0002 - Invoice INV-0002 - WeldSuite');
    expect(journalEntryLabel(entry)).not.toContain('tr_');
  });

  it('falls back to a typed reference, never to an id', () => {
    expect(journalEntryTitle({ entryNumber: null, reference: 'Opening balance' })).toBe('Opening balance');
    expect(journalEntryTitle({ entryNumber: null, reference: 'tr_yKZT2k6zZd6TPh4CybuZJ' })).toBeNull();
    expect(journalEntryLabel({ entryNumber: null, reference: 'tr_yKZT2k6zZd6TPh4CybuZJ' })).toBe('—');
  });
});
