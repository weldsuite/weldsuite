import { useEffect, useRef } from 'react';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { useConnectOutlookMailbox } from '@/hooks/queries/use-mail-queries';
import { useI18n } from '@/lib/i18n/provider';
import { useRouter } from '@/lib/router';
import { connectErrorMessage } from '../connect-error';

const ACCOUNTS_PAGE = '/settings/apps/weldmail';

/** Where the sign-in at Microsoft returns to: it connects the mailbox. */
export default function OutlookMailCallbackClient() {
  const { t, format } = useI18n();
  const copy = t.mail.outlook;
  const router = useRouter();
  const connect = useConnectOutlookMailbox();
  const processed = useRef(false);

  useEffect(() => {
    if (processed.current) return;
    processed.current = true;

    const params = new URLSearchParams(window.location.search);
    const code = params.get('code');
    const state = params.get('state');
    if (!code || !state) {
      toast.error(copy.cancelled);
      router.replace(ACCOUNTS_PAGE);
      return;
    }
    void (async () => {
      try {
        const { data } = await connect.mutateAsync({ code, state });
        toast.success(format(copy.connected, { email: data.email }));
        router.replace('/weldmail');
      } catch (err) {
        toast.error(connectErrorMessage(err, copy.connectFailed));
        router.replace(ACCOUNTS_PAGE);
      }
    })();
  }, [connect, copy, format, router]);

  return (
    <div className="w-full flex items-center justify-center h-full min-h-[calc(100vh-8rem)] pb-[60px]">
      <div role="status" className="flex items-center gap-3">
        <Loader2 aria-hidden className="h-5 w-5 animate-spin text-muted-foreground" />
        <p className="text-sm text-muted-foreground">{copy.connecting}</p>
      </div>
    </div>
  );
}
