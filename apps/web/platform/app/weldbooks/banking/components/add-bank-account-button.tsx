import { useState } from 'react';
import { usePermissions } from '@weldsuite/permissions/react';
import { Button } from '@weldsuite/ui/components/button';
import { useI18n } from '@/lib/i18n/provider';
import { BankAccountFormDialog } from './bank-account-form-dialog';

/** "Add bank account" with its form, for the empty state of a page that needs one. Nothing without the right to add one. */
export function AddBankAccountButton() {
  const { t } = useI18n();
  const { can } = usePermissions();
  const [open, setOpen] = useState(false);
  if (!can('banking:create')) return null;
  return (
    <>
      <Button type="button" onClick={() => setOpen(true)}>
        {t.accounting.bankingPages.addBankAccount}
      </Button>
      <BankAccountFormDialog open={open} onOpenChange={setOpen} />
    </>
  );
}
