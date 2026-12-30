import { describe, expect, it } from 'vitest';
import { buildBankAccountPayload, type BankAccountFormValues } from './bank-account-model';

const emptied = {
  name: 'Savings', iban: '', bic: '', bankName: ' ', accountHolderName: '', currency: 'EUR',
  ledgerAccountId: '', isDefault: false, autoReconcile: false,
} as unknown as BankAccountFormValues;

describe('buildBankAccountPayload', () => {
  it('clears what an edit empties', () => {
    expect(buildBankAccountPayload(emptied, { isUs: false, isEdit: true })).toMatchObject({ iban: '', bic: '', bankName: '', accountHolderName: '' });
  });

  it('leaves empty fields out of a new account', () => {
    const payload = JSON.parse(JSON.stringify(buildBankAccountPayload(emptied, { isUs: false, isEdit: false })));
    expect(payload).not.toHaveProperty('iban');
    expect(payload).not.toHaveProperty('bankName');
  });
});
