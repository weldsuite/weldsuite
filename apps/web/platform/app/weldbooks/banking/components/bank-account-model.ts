/**
 * Bank account form model: which ledger accounts suit an account type, what
 * the form's values are worth, and the request they turn into. US entities
 * get an account type, routing and account number; every other entity keeps
 * the IBAN / BIC form.
 */
import type { Account } from '@/lib/api/domains/weldbooks';
import {
  isLiabilityAccountType,
  type BankAccountType,
  type SaveBankAccountInput,
} from '@/lib/api/domains/weldbooks-banking';
import { isValidIban } from '@/lib/weldbooks/identifiers';
import { normalizeAccountNumber, routingNumberProblem } from './routing-number';

/** Select value for "let WeldBooks create the ledger account". */
export const CREATE_LEDGER_ACCOUNT = '__create__';
/** Select value for "no ledger account yet". */
export const NO_LEDGER_ACCOUNT = '__none__';

export interface BankAccountFormValues {
  name: string;
  accountType: BankAccountType;
  iban: string;
  bic: string;
  bankName: string;
  accountHolderName: string;
  currency: string;
  /** An account id, `CREATE_LEDGER_ACCOUNT` or `NO_LEDGER_ACCOUNT`. */
  ledgerAccountId: string;
  isDefault: boolean;
  autoReconcile: boolean;
  routingNumber: string;
  /** A new account number; empty keeps the stored one. */
  accountNumber: string;
  /** Edit only: clear the stored account number. */
  removeAccountNumber: boolean;
  nextCheckNumber: string;
}

export type BankAccountFormProblem =
  | 'name'
  | 'iban'
  | 'routingFormat'
  | 'routingChecksum'
  | 'accountNumber'
  | 'nextCheckNumber';

/** Ledger accounts a bank account of this type can sit on: a liability for cards and lines of credit, else a bank or cash asset. */
export function ledgerAccountsFor(accounts: readonly Account[], accountType: BankAccountType | null): Account[] {
  const liability = isLiabilityAccountType(accountType);
  return accounts
    .filter((a) => a.isActive !== false)
    .filter((a) => (liability ? a.type === 'liability' : a.type === 'asset' && (a.subtype === 'bank' || a.subtype === 'cash')))
    .sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true }));
}

/** A credit card has no routing number or checks. */
export function hasRoutingNumber(accountType: BankAccountType): boolean {
  return accountType !== 'credit_card';
}

export function bankAccountProblems(values: BankAccountFormValues, options: { isUs: boolean }): BankAccountFormProblem[] {
  const problems: BankAccountFormProblem[] = [];
  if (!values.name.trim()) problems.push('name');
  if (!options.isUs) {
    // The same check the server makes: shape, length for the country and check digits.
    if (values.iban.trim() && !isValidIban(values.iban)) problems.push('iban');
    return problems;
  }

  if (hasRoutingNumber(values.accountType)) {
    const routing = routingNumberProblem(values.routingNumber);
    if (routing === 'format') problems.push('routingFormat');
    if (routing === 'checksum') problems.push('routingChecksum');
  }
  if (values.accountNumber.trim() && !normalizeAccountNumber(values.accountNumber)) problems.push('accountNumber');
  const next = values.nextCheckNumber.trim();
  if (next && !/^\d{1,9}$/.test(next)) problems.push('nextCheckNumber');
  return problems;
}

/** The ledger account that was picked, or '' for none or a new one. */
function chosenLedgerAccount(ledgerAccountId: string): string {
  return ledgerAccountId === CREATE_LEDGER_ACCOUNT || ledgerAccountId === NO_LEDGER_ACCOUNT ? '' : ledgerAccountId;
}

/** The fields every bank account has, whatever its country. */
function sharedFields(values: BankAccountFormValues, isEdit: boolean): SaveBankAccountInput {
  // Editing: '' (not undefined, which JSON drops) is what clears an emptied field.
  const blank = isEdit ? '' : undefined;
  return {
    name: values.name.trim(),
    iban: values.iban || blank,
    bic: values.bic || blank,
    bankName: values.bankName.trim() || blank,
    accountHolderName: values.accountHolderName.trim() || blank,
    currency: values.currency,
    isDefault: values.isDefault,
    autoReconcile: values.autoReconcile,
  };
}

/**
 * The request for the form's values. For a US entity: the account type, the
 * routing and account number and the next check number go along, and a ledger
 * account is created unless one is chosen. Other entities send the IBAN form.
 */
export function buildBankAccountPayload(
  values: BankAccountFormValues,
  options: { isUs: boolean; isEdit: boolean },
): SaveBankAccountInput {
  const base = sharedFields(values, options.isEdit);
  const chosenLedger = chosenLedgerAccount(values.ledgerAccountId);

  if (!options.isUs) {
    return { ...base, ledgerAccountId: chosenLedger || undefined };
  }

  const { iban: _iban, bic: _bic, ...us } = base;
  const routing = hasRoutingNumber(values.accountType) ? values.routingNumber.trim() : '';
  const nextCheck = hasRoutingNumber(values.accountType) ? Number.parseInt(values.nextCheckNumber, 10) : Number.NaN;
  const accountNumber = values.accountNumber.trim() ? normalizeAccountNumber(values.accountNumber) : null;

  const payload: SaveBankAccountInput = {
    ...us,
    accountType: values.accountType,
    ...(chosenLedger ? { ledgerAccountId: chosenLedger } : {}),
    ...(Number.isFinite(nextCheck) && nextCheck > 0 ? { nextCheckNumber: nextCheck } : {}),
  };

  if (options.isEdit) {
    payload.routingNumber = routing || null;
    if (accountNumber) payload.accountNumber = accountNumber;
    else if (values.removeAccountNumber) payload.accountNumber = null;
    return payload;
  }

  if (routing) payload.routingNumber = routing;
  if (accountNumber) payload.accountNumber = accountNumber;
  if (!chosenLedger && values.ledgerAccountId === NO_LEDGER_ACCOUNT) payload.createLedgerAccount = false;
  return payload;
}
