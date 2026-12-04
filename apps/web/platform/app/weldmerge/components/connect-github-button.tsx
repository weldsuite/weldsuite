import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@weldsuite/ui/components/button';
import { useMergeAccountAuthorizeUrl } from '@/hooks/queries/use-weldmerge-sync-queries';
import { useI18n } from '@/lib/i18n/provider';
import { fill } from '../lib/format';
import { ProviderLogo } from './provider-logo';

/**
 * Sends the member to GitHub to sign in, so WeldMerge links the GitHub account
 * GitHub vouches for instead of a typed username nobody checked. GitHub comes
 * back to the OAuth callback page, which returns to `returnTo`.
 */
export function ConnectGithubButton({
  returnTo,
  label,
  variant = 'default',
}: Readonly<{ returnTo: string; label?: string; variant?: 'default' | 'outline' }>) {
  const { t } = useI18n();
  const tm = t.weldmerge;
  const authorize = useMergeAccountAuthorizeUrl();
  const [starting, setStarting] = useState(false);

  const start = async () => {
    setStarting(true);
    try {
      const { url } = await authorize.mutateAsync({ provider: 'github', returnTo });
      window.location.assign(url);
    } catch {
      toast.error(fill(tm.sync.accounts.linkFailed, { provider: tm.provider.github }));
      setStarting(false);
    }
  };

  return (
    <Button size="sm" variant={variant} disabled={starting} onClick={() => void start()}>
      {starting ? <Loader2 className="animate-spin" /> : <ProviderLogo provider="github" />}
      {label ?? tm.sync.accounts.signInWithGithub}
    </Button>
  );
}
