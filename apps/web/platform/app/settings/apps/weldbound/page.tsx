import { Globe, KeyRound, Settings2, Tag, Gauge } from 'lucide-react';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { useCan } from '@weldsuite/permissions/react';
import { EmptyState } from '@weldsuite/ui/components/empty-state';
import { PageTabs, type PageTab } from '@weldsuite/ui/components/page-tabs';
import { useI18n } from '@/lib/i18n/provider';
import { DomainsTab } from './domains-tab';
import { GeneralTab } from './general-tab';
import { KeysTab } from './keys-tab';
import { SendingTab } from './sending-tab';
import { TopicsTab } from './topics-tab';

const TABS = ['general', 'topics', 'domains', 'keys', 'sending'] as const;
type SettingsTab = (typeof TABS)[number];
const DEFAULT_TAB: SettingsTab = 'general';

function isSettingsTab(value: string | undefined): value is SettingsTab {
  return (TABS as readonly (string | undefined)[]).includes(value);
}

/**
 * Settings → Apps → WeldBound. The app's settings live only here, in tabs
 * selected with `?tab=`: sender and defaults, topics, sender domains, signup
 * keys and the sending status.
 */
export default function WeldBoundSettingsPage() {
  const { t } = useI18n();
  const ts = t.weldbound.settings;
  const canRead = useCan('bound_settings:read');
  const search = useSearch({ from: '/settings/apps/weldbound' });
  const navigate = useNavigate();
  const activeTab: SettingsTab = isSettingsTab(search.tab) ? search.tab : DEFAULT_TAB;

  function setTab(tab: string) {
    void navigate({ to: '/settings/apps/weldbound', search: tab === DEFAULT_TAB ? {} : { tab } });
  }

  const tabs: PageTab[] = [
    { id: 'general', label: ts.tabs.general, icon: Settings2 },
    { id: 'topics', label: ts.tabs.topics, icon: Tag },
    { id: 'domains', label: ts.tabs.domains, icon: Globe },
    { id: 'keys', label: ts.tabs.keys, icon: KeyRound },
    { id: 'sending', label: ts.tabs.sending, icon: Gauge },
  ];

  if (!canRead) {
    return <EmptyState title={t.weldbound.noAccess} />;
  }

  return (
    // `min-w-0`: never wider than the settings column, so the tables scroll inside it.
    <div className="min-w-0 space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{ts.title}</h1>
        <p className="text-muted-foreground">{ts.description}</p>
      </div>
      <PageTabs tabs={tabs} activeTab={activeTab} onTabChange={setTab} overflow="dropdown" />
      {activeTab === 'general' && <GeneralTab />}
      {activeTab === 'topics' && <TopicsTab />}
      {activeTab === 'domains' && <DomainsTab />}
      {activeTab === 'keys' && <KeysTab />}
      {activeTab === 'sending' && <SendingTab />}
    </div>
  );
}
