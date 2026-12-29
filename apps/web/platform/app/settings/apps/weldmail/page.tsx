import { Users, UsersRound, Globe, Signature, Gauge, Tags, ListFilter, FileText, ShieldCheck } from 'lucide-react';
import { useRouter, useSearchParams } from '@/lib/router';
import EmailAccountsSettingsPage from './accounts/page';
import MailDomainsSettingsPage from './domains/page';
import MailSignaturesSettingsPage from './signatures/page';
import MailTemplatesSettingsPage from './templates/page';
import MailGroupsSettingsPage from './groups/page';
import MailSendingLimitsSettingsPage from './limits/page';
import MailLabelsSettingsPage from './labels/page';
import MailRulesSettingsPage from './rules/page';
import MailSecuritySettingsPage from './security/page';
import { usePermissions } from '@weldsuite/permissions/react';
import { usePersonalWorkspace } from '@/hooks/use-personal-workspace';
import { useOwnMailDomainsAllowed } from '@/hooks/queries/use-mail-queries';
import { useMailSendingUsage } from '@/hooks/queries/use-mail-sending-queries';
import { PageTabs, type PageTab } from '@weldsuite/ui/components/page-tabs';
import { getTranslations } from '@/lib/i18n';
import { isFeatureAvailable } from '@/lib/edition';

const TAB_VALUES = ['accounts', 'groups', 'signatures', 'templates', 'labels', 'rules', 'security', 'domains', 'limits'] as const;
type TabValue = (typeof TAB_VALUES)[number];

export default function WeldMailSettingsPage() {
  const ts = getTranslations('settings');
  const router = useRouter();
  const searchParams = useSearchParams();
  // The outbound guard's usage. A workspace it does not apply to (no data) gets no tab.
  const sendingUsage = useMailSendingUsage();
  const showLimits = sendingUsage.isLoading || Boolean(sendingUsage.data);
  // Custom domains need `/mail-domains`, which the Kubernetes editions lack.
  // Plans for private people have none, and a group address needs members.
  const { isPersonal, hasMembers } = usePersonalWorkspace();
  const ownDomainsAllowed = useOwnMailDomainsAllowed();
  const showDomains = isFeatureAvailable('mail-domains') && (!isPersonal || ownDomainsAllowed);
  const showGroups = hasMembers;
  const { can } = usePermissions();
  const showTemplates = can('weldmail:templates:read');

  const tabs: PageTab[] = [
    { id: 'accounts', label: ts.weldmail.tabs.accounts, icon: Users },
    ...(showGroups ? [{ id: 'groups', label: ts.weldmail.tabs.groups, icon: UsersRound }] : []),
    { id: 'signatures', label: ts.weldmail.tabs.signatures, icon: Signature },
    ...(showTemplates ? [{ id: 'templates', label: ts.weldmail.tabs.templates, icon: FileText }] : []),
    { id: 'labels', label: ts.weldmail.tabs.labels, icon: Tags },
    { id: 'rules', label: ts.weldmail.tabs.rules, icon: ListFilter },
    { id: 'security', label: ts.weldmail.tabs.security, icon: ShieldCheck },
    ...(showDomains ? [{ id: 'domains', label: ts.weldmail.tabs.domains, icon: Globe }] : []),
    ...(showLimits ? [{ id: 'limits', label: ts.weldmail.tabs.limits, icon: Gauge }] : []),
  ];
  const tabParam = searchParams.get('tab');
  const isOpenTab =
    TAB_VALUES.includes(tabParam as TabValue) &&
    (showDomains || tabParam !== 'domains') &&
    (showGroups || tabParam !== 'groups') &&
    (showTemplates || tabParam !== 'templates');
  const activeTab: TabValue = isOpenTab ? (tabParam as TabValue) : 'accounts';

  const handleTabChange = (value: string) => {
    const params = new URLSearchParams(searchParams.toString());
    if (value === 'accounts') {
      params.delete('tab');
    } else {
      params.set('tab', value);
    }
    const qs = params.toString();
    const query = qs ? `?${qs}` : '';
    router.push(`/settings/apps/weldmail${query}`);
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{ts.weldmail.title}</h1>
        <p className="text-muted-foreground">
          {ts.weldmail.description}
        </p>
      </div>
      <PageTabs tabs={tabs} activeTab={activeTab} onTabChange={handleTabChange} overflow="dropdown" />
      <div className="mt-6">
        {activeTab === 'accounts' && <EmailAccountsSettingsPage />}
        {activeTab === 'groups' && <MailGroupsSettingsPage />}
        {activeTab === 'signatures' && <MailSignaturesSettingsPage />}
        {activeTab === 'templates' && <MailTemplatesSettingsPage />}
        {activeTab === 'labels' && <MailLabelsSettingsPage />}
        {activeTab === 'rules' && <MailRulesSettingsPage />}
        {activeTab === 'security' && <MailSecuritySettingsPage />}
        {activeTab === 'domains' && <MailDomainsSettingsPage />}
        {activeTab === 'limits' && <MailSendingLimitsSettingsPage />}
      </div>
    </div>
  );
}
