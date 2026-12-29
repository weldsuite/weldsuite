
import { useState } from 'react';
import { useParams } from '@/lib/router';
import { useI18n } from '@/lib/i18n/provider';
import { useMailAccounts } from '@/hooks/queries/use-mail-queries';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@weldsuite/ui/components/select';
import { MailLoadError } from '../../../components/mail-load-error';
import { MailComposeSkeleton } from '../../../skeletons';
import ComposePage from '../../../[accountId]/[labelSlug]/compose/page';

export default function UnifiedComposePage() {
  const { t } = useI18n();
  const params = useParams();
  const labelSlug = params?.labelSlug as string;
  const { data, isPending, isError, refetch } = useMailAccounts();
  const accounts = data?.data ?? [];
  const [pickedAccountId, setPickedAccountId] = useState<string>('');
  // With one mailbox there is nothing to choose.
  const selectedAccountId = pickedAccountId || (accounts.length === 1 ? accounts[0].id : '');

  if (isPending) return <MailComposeSkeleton />;

  if (isError && !data) return <MailLoadError onRetry={() => void refetch()} />;

  if (selectedAccountId) {
    return (
      <ComposePage
        accountId={selectedAccountId}
        labelSlug={labelSlug}
        returnUrl={`/weldmail/unified/${labelSlug}`}
      />
    );
  }

  return (
    <div className="flex flex-col items-center justify-center h-full gap-4 p-8">
      <p className="text-sm text-muted-foreground">{t.mail.unifiedCompose.selectAccountToCompose}</p>
      <Select onValueChange={setPickedAccountId}>
        <SelectTrigger className="w-[300px]">
          <SelectValue placeholder={t.mail.unifiedCompose.chooseAccount} />
        </SelectTrigger>
        <SelectContent>
          {accounts.map((acc) => (
            <SelectItem key={acc.id} value={acc.id}>
              {acc.displayName || acc.email}
              {acc.displayName && <span className="ml-2 text-muted-foreground">{acc.email}</span>}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
