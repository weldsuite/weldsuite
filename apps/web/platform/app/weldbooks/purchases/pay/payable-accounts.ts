import type { BankAccount } from '@/lib/api/domains/weldbooks';

/** Active euro accounts with an IBAN, the ones a SEPA file can be paid from: the company's default account first. */
export function payableAccounts(accounts: readonly BankAccount[]): BankAccount[] {
  return accounts
    .filter((account) => account.isActive !== false && (account.currency ?? 'EUR') === 'EUR' && !!account.iban)
    .sort((a, b) => Number(b.isDefault === true) - Number(a.isDefault === true));
}
