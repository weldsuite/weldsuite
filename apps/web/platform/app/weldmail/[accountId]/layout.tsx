
import { useEffect, useRef } from 'react';
import { useParams } from '@/lib/router';
import {
  useUserPreferences,
  useUpdateMailLastAccount,
} from '@/hooks/queries/use-settings-queries';

export default function MailAccountLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const params = useParams<{ accountId: string }>();
  const { data: preferences } = useUserPreferences();
  const updateLastAccount = useUpdateMailLastAccount();

  // Remember the last account the user opened so /weldmail can land here next
  // time when no explicit default is pinned. Only writes when it actually
  // changed, to avoid a request on every navigation.
  const accountId = params.accountId;
  const storedLast = preferences?.uiPreferences?.mailLastAccountId;
  // Once per opened account: a save that fails puts the old value back, and
  // answering that with another save would never end.
  const savedForRef = useRef<string | null>(null);
  useEffect(() => {
    if (!accountId || !preferences) return;
    if (savedForRef.current === accountId) return;
    savedForRef.current = accountId;
    if (storedLast === accountId) return;
    updateLastAccount.mutate(accountId);
    // updateLastAccount is stable from react-query; intentionally not a dep.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accountId, storedLast, preferences]);

  if (!params.accountId) {
    return null;
  }

  return <>{children}</>;
}
