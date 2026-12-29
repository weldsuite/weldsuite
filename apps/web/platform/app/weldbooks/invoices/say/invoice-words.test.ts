import { describe, expect, it } from 'vitest';
import { en } from '@weldsuite/i18n/locales/en';
import { reasonText, storedCalculation } from './invoice-words';

const copy = en.weldbooksAssistant.say;
const format = { date: (date: string) => date.slice(5), number: String };

describe('the words about an invoice', () => {
  it('says where the hours come from', () => {
    const reason = { lineId: 'l', kind: 'hours', name: 'Bakker kitchen', from: '2027-01-04', to: '2027-01-08' } as const;
    expect(reasonText(reason, '14', copy, format)).toBe('14 hours from Bakker kitchen, 01-04 to 01-08.');
    expect(reasonText({ ...reason, to: reason.from }, '2', copy, format)).toBe('2 hours from Bakker kitchen, 01-04.');
  });

  it('names the invoice a price is from', () => {
    expect(reasonText({ lineId: 'l', kind: 'earlier', name: '2026-0131' }, null, copy, format)).toBe('The price is from invoice 2026-0131.');
  });

  it('shows the amounts as they were saved', () => {
    const invoice = { subtotal: '100.00', taxTotal: '21.00', total: '121.00', items: [{ lineTotal: '100.00', taxAmount: '21.00', taxRate: '21' }] };
    const result = storedCalculation(invoice as never);
    expect(result.total).toBe('121.00');
    expect(result.lines[0]).toMatchObject({ index: 0, taxAmount: '21.00' });
  });
});
