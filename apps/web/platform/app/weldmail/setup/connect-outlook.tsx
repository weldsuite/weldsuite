import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@weldsuite/ui/components/button';
import { connectErrorMessage } from '@/app/settings/integrations/connect-error';
import { useAuthorizeOutlookMailbox } from '@/hooks/queries/use-mail-queries';
import { useI18n } from '@/lib/i18n/provider';

/** The page Microsoft returns to; the install's app registration names it. */
const CALLBACK_PATH = '/settings/integrations/outlook-mail/callback';

/** Sends the person to Microsoft to connect an Outlook mailbox, for the first time or again. */
export function useOutlookSignIn() {
  const { t } = useI18n();
  const authorize = useAuthorizeOutlookMailbox();
  const [leaving, setLeaving] = useState(false);

  const signIn = async () => {
    setLeaving(true);
    try {
      const { data } = await authorize.mutateAsync(`${window.location.origin}${CALLBACK_PATH}`);
      window.location.assign(data.authorizeUrl);
    } catch (err) {
      toast.error(connectErrorMessage(err, t.mail.outlook.connectFailed));
      setLeaving(false);
    }
  };

  return { signIn, leaving };
}

/** "Outlook" among the ways to add a mailbox. */
export function ConnectOutlookButton() {
  const { t } = useI18n();
  const { signIn, leaving } = useOutlookSignIn();
  return (
    <Button
      type="button"
      variant="outline"
      className="w-full h-14 px-3 justify-start gap-3 text-left font-normal rounded-lg"
      disabled={leaving}
      onClick={() => void signIn()}
    >
      {leaving ? (
        <Loader2 className="size-5 mx-1 shrink-0 animate-spin text-muted-foreground" />
      ) : (
        <img
          src="https://api.iconify.design/logos/microsoft-icon.svg"
          className="size-5 mx-1 shrink-0"
          alt=""
        />
      )}
      <div className="flex flex-col items-start">
        <span className="font-medium">{t.mail.outlook.title}</span>
        <span className="text-xs text-muted-foreground">{t.mail.outlook.description}</span>
      </div>
    </Button>
  );
}
