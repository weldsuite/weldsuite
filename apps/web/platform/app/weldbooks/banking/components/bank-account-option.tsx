import { maskedAccountNumber } from './routing-number';

interface NamedAccount {
  name: string;
  iban?: string | null;
  accountNumberLast4?: string | null;
}

/** A bank account in a picker: a long name is cut with dots, its number, which tells two accounts apart, never is. */
export function BankAccountOption({ account }: Readonly<{ account: NamedAccount }>) {
  const number = account.accountNumberLast4 ? maskedAccountNumber(account.accountNumberLast4) : account.iban;
  return (
    <span className="flex min-w-0">
      <span className="truncate" title={account.name}>
        {account.name}
      </span>
      {number ? <span className="shrink-0 whitespace-pre">{` — ${number}`}</span> : null}
    </span>
  );
}
