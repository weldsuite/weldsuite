import { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@weldsuite/ui/components/button';
import { EmptyState } from '@weldsuite/ui/components/empty-state';
import { decodeSharedTabs } from '@/app/browser-panel/lib';
import { GroupDot, recordPath } from '@/app/browser-panel/groups-section';
import { BreadcrumbHeader } from '@/components/breadcrumb-header';
import { ModuleContent } from '@/components/layout/module-content';
import { getDesktop } from '@/lib/desktop';
import { plural } from '@/lib/i18n/plural';
import { useI18n } from '@/lib/i18n/provider';
import { Link } from '@/lib/router';

/** The part of the address after `#`, also when another shared link is opened in this tab. */
function useHash(): string {
  const [hash, setHash] = useState(() => window.location.hash);
  useEffect(() => {
    const read = () => setHash(window.location.hash);
    window.addEventListener('hashchange', read);
    return () => window.removeEventListener('hashchange', read);
  }, []);
  return hash;
}

/** The tabs a colleague shared: to look over, and in the desktop app to open all at once as a group. */
export default function SharedTabsPage() {
  const { t, format, language } = useI18n();
  const texts = t.browserPanel.sharedTabs;
  const hash = useHash();
  const shared = useMemo(() => decodeSharedTabs(hash), [hash]);
  const browser = getDesktop()?.browser;
  const [opening, setOpening] = useState(false);

  const openAll = async () => {
    if (!browser || !shared) return;
    setOpening(true);
    const result = await browser.openShared(shared).catch(() => null);
    setOpening(false);
    if (!result) {
      toast.error(texts.failed);
      return;
    }
    if (result.opened > 0) toast.success(plural(result.opened, texts.opened, language));
    if (result.skipped > 0) toast.warning(plural(result.skipped, texts.skipped, language));
  };

  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-background">
      <BreadcrumbHeader segments={[{ label: texts.title }]} />
      <ModuleContent className="overflow-auto">
        <div className="mx-auto w-full max-w-2xl px-6 py-12">
          {!shared && <EmptyState title={texts.invalidTitle} description={texts.invalidBody} />}
          {shared && (
            <div className="space-y-6">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="min-w-0 flex-1 basis-64 space-y-1">
                  <h1 className="flex items-center gap-2.5 text-lg font-semibold">
                    <GroupDot color={shared.color ?? 'blue'} />
                    <span className="min-w-0 wrap-anywhere">{shared.name}</span>
                  </h1>
                  <p className="text-sm text-muted-foreground">{browser ? texts.intro : texts.inBrowser}</p>
                  {shared.record && (
                    <Link href={recordPath(shared.record)} className="text-sm underline underline-offset-4">
                      {format(t.browserPanel.groups.openRecord, { name: shared.record.name })}
                    </Link>
                  )}
                </div>
                {browser && (
                  <Button disabled={opening} onClick={() => void openAll()}>
                    {texts.openAll}
                  </Button>
                )}
              </div>
              <ul className="divide-y rounded-lg border">
                {shared.tabs.map((tab, index) => (
                  <li key={`${index}-${tab.url}`}>
                    <a
                      href={tab.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="block px-4 py-3 outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <span className="block truncate text-sm font-medium">{tab.title || tab.url}</span>
                      <span className="block truncate text-xs text-muted-foreground">{tab.url}</span>
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </ModuleContent>
    </div>
  );
}
