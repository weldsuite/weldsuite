import { useState } from 'react';
import { ArrowUpRight, KeyRound } from 'lucide-react';
import { toast } from 'sonner';
import { isApiError } from '@weldsuite/api-client/client';
import { hostsMatch } from '@weldsuite/app-api-client/schemas/weldpass-passwords';
import type { WeldPassItem } from '@weldsuite/app-api-client/domains/weldpass-passwords';
import { Button } from '@weldsuite/ui/components/button';
import { EmptyState, EmptyText } from '@weldsuite/ui/components/empty-state';
import { useRevealWeldPassItem, useWeldPassItems, useWeldPassTotp } from '@/hooks/queries/use-weldpass-passwords-queries';
import { useInstalledApps } from '@/hooks/use-installed-apps';
import { copyText } from '@/lib/clipboard';
import { getDesktop } from '@/lib/desktop';
import { useI18n } from '@/lib/i18n/provider';
import { publicLink } from '@/lib/workspace-url-rewrite';
import { fillOrigin, hostOf } from './lib';
import { PanelRowsSkeleton } from './skeletons';
import type { PanelPage } from './use-panel';

/**
 * The WeldPass logins saved for the website on screen, to fill in with one
 * click. Only what belongs to its address is listed, and the shell checks that
 * the page is still there at the moment of filling.
 */
export function PasswordsSection({ page }: Readonly<{ page: PanelPage }>) {
  const { t } = useI18n();
  const texts = t.browserPanel.passwords;
  const { data: installedApps } = useInstalledApps();
  const origin = fillOrigin(page.url);
  const host = hostOf(page.url);

  if (!installedApps) return <PanelRowsSkeleton />;
  if (!installedApps.some((app) => app.appCode === 'weldpass')) return <EmptyText>{texts.unavailable}</EmptyText>;
  if (!origin || !host) return <EmptyText>{texts.insecure}</EmptyText>;
  return <Logins origin={origin} host={host} tabId={page.tabId} />;
}

function Logins({ origin, host, tabId }: Readonly<{ origin: string; host: string; tabId: number }>) {
  const { t, format } = useI18n();
  const texts = t.browserPanel.passwords;
  const { data: items, isLoading, error } = useWeldPassItems();
  if (isLoading) return <PanelRowsSkeleton />;
  if (error) {
    const forbidden = isApiError(error) && error.status === 403;
    return <EmptyText>{forbidden ? texts.unavailable : texts.failed}</EmptyText>;
  }
  const logins = (items ?? [])
    .filter((item) => item.type === 'login' && item.host && hostsMatch(item.host, host))
    // The login of this very address before one of the domain above it.
    .sort((a, b) => Number(b.host === host) - Number(a.host === host) || a.title.localeCompare(b.title));

  const open = (
    <Button asChild variant="outline" size="sm">
      <a href={publicLink('/weldpass/passwords')} target="_blank" rel="noreferrer">
        {texts.openWeldPass}
        <ArrowUpRight />
      </a>
    </Button>
  );
  if (logins.length === 0) {
    return (
      <EmptyState
        icon={KeyRound}
        title={<span className="wrap-anywhere">{format(texts.none, { host })}</span>}
        description={texts.noneBody}
        action={open}
      />
    );
  }
  return (
    <div className="space-y-4">
      <p className="text-xs wrap-anywhere text-muted-foreground">{format(texts.hint, { host })}</p>
      <ul className="space-y-3">
        {logins.map((login) => (
          <Login key={`${login.vaultId}/${login.id}`} login={login} origin={origin} tabId={tabId} />
        ))}
      </ul>
      {open}
    </div>
  );
}

function Login({ login, origin, tabId }: Readonly<{ login: WeldPassItem; origin: string; tabId: number }>) {
  const { t } = useI18n();
  const texts = t.browserPanel.passwords;
  const reveal = useRevealWeldPassItem();
  const totp = useWeldPassTotp();
  const [filling, setFilling] = useState(false);
  const ref = { vaultId: login.vaultId, itemId: login.id };

  const fill = async () => {
    const panel = getDesktop()?.browser?.panel;
    if (!panel) return;
    setFilling(true);
    try {
      // The password is only fetched for a page that asks for one.
      const probe = await panel.probeLogin(tabId, origin);
      if (probe.status !== 'probed') {
        toast.error(probe.status === 'origin-mismatch' ? texts.changed : texts.noFields);
        return;
      }
      const { fields } = await reveal.mutateAsync(ref);
      if (!('username' in fields)) throw new Error('not a login');
      const result = await panel.fillLogin(tabId, origin, {
        username: fields.username,
        password: fields.password || null,
      });
      if (result.status === 'filled') toast.success(result.password ? texts.filled : texts.filledUsername);
      else toast.error(result.status === 'origin-mismatch' ? texts.changed : texts.noFields);
    } catch {
      toast.error(texts.fillFailed);
    } finally {
      reveal.reset();
      setFilling(false);
    }
  };

  const copyCode = () =>
    totp.mutate(ref, {
      onSuccess: ({ code }) => {
        copyText(code, () => toast.success(texts.codeCopied));
        totp.reset();
      },
      onError: () => toast.error(texts.codeFailed),
    });

  return (
    <li className="rounded-lg border p-3">
      <p className="truncate text-sm font-medium">{login.title}</p>
      <p className="truncate text-xs text-muted-foreground">{login.subtitle || texts.noUsername}</p>
      <div className="mt-3 flex gap-2">
        <Button size="sm" disabled={filling} onClick={() => void fill()}>
          {texts.fillIn}
        </Button>
        {login.hasTotp && (
          <Button size="sm" variant="outline" disabled={totp.isPending} onClick={copyCode}>
            {texts.copyCode}
          </Button>
        )}
      </div>
    </li>
  );
}
