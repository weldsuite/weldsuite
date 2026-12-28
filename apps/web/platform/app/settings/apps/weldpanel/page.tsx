/**
 * Settings → Apps → WeldPanel, for the whole workspace (`/settings/apps/weldpanel`). The
 * `tab` search param picks the tab: `usage` (the usage emails and the banner
 * link to `?tab=usage`), `exports` (raw data export of the current project;
 * the "export failing" email links to `?tab=exports`) and `api` (the public
 * API and MCP tools). Needs `panel_projects:manage`.
 */

import { useSearch } from '@tanstack/react-router';
import { Code, Download, Gauge } from 'lucide-react';
import { useCan } from '@weldsuite/permissions/react';
import { EmptyState } from '@weldsuite/ui/components/empty-state';
import { PageTabs, type PageTab } from '@weldsuite/ui/components/page-tabs';
import { useI18n } from '@/lib/i18n/provider';
import { useRouter } from '@/lib/router';
import { isHrefOffered } from '@/lib/edition-routes';
import { ExportsView } from '@/app/weldpanel/exports/exports-view';
import { ApiAccessView } from '@/app/weldpanel/settings/api-access-view';
import { UsageView } from '@/app/weldpanel/settings/usage-view';
import { ProjectPicker } from './project-picker';
import { SETTINGS_TABS, type SettingsTab } from './search';

export default function WeldPanelSettingsPage() {
  const { t } = useI18n();
  const ts = t.weldpanel.observe.settings;
  const canManage = useCan('panel_projects:manage');
  const router = useRouter();
  const search = useSearch({ strict: false }) as { tab?: string };
  // The API tab links to API keys, which editions without the public API do not serve.
  const apiOffered = isHrefOffered('/settings/api-keys');
  const requestedTab: SettingsTab = SETTINGS_TABS.includes(search.tab as SettingsTab) ? (search.tab as SettingsTab) : 'usage';
  const tab: SettingsTab = requestedTab === 'api' && !apiOffered ? 'usage' : requestedTab;

  const tabs: PageTab[] = [
    { id: 'usage', label: ts.tabs.usage, icon: Gauge },
    { id: 'exports', label: t.weldpanel.collab.exports.tab, icon: Download },
    ...(apiOffered ? [{ id: 'api', label: t.weldpanel.collab.api.tab, icon: Code }] : []),
  ];

  return (
    <div className="min-w-0 space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{ts.title}</h1>
        <p className="text-muted-foreground">{ts.description}</p>
      </div>
      {canManage ? (
        <>
          <PageTabs
            tabs={tabs}
            activeTab={tab}
            onTabChange={(id) => router.replace(`/settings/apps/weldpanel?tab=${id}`)}
            overflow="dropdown"
          />
          {tab === 'usage' && <UsageView />}
          {tab === 'exports' && (
            <div className="space-y-4">
              <ProjectPicker />
              <ExportsView />
            </div>
          )}
          {tab === 'api' && <ApiAccessView />}
        </>
      ) : (
        <EmptyState title={ts.title} description={ts.noPermission} />
      )}
    </div>
  );
}
