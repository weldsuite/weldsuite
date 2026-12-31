import { useState } from 'react';
import { EmptyText } from '@weldsuite/ui/components/empty-state';
import { cn } from '@weldsuite/ui/lib/utils';
import { createChatStore } from '@/hooks/queries/use-ai-chat';
import { getDesktop } from '@/lib/desktop';
import { useI18n } from '@/lib/i18n/provider';
import type { BrowserPanelState } from '@/types/weldsuite-desktop';
import { AgentSection } from './agent-section';
import { CustomerSection } from './customer-section';
import { GroupsSection } from './groups-section';
import { PANEL_PAGE_CLASS, PanelFrame } from './panel-frame';
import { PasswordsSection } from './passwords-section';
import { SaveSection } from './save-section';
import { BrowserPanelSkeleton } from './skeletons';
import { useLinksOpenInTabs, usePanelState } from './use-panel';

/**
 * The panel next to a website in the desktop app: a page of its own, 380 px
 * wide, that the shell shows beside the site. It never sees the site itself,
 * only what the shell tells it (`weldsuiteDesktop.browser.panel`).
 */
export default function BrowserPanelPage() {
  const { t } = useI18n();
  const state = usePanelState();
  useLinksOpenInTabs();
  if (!getDesktop()?.browser) return <EmptyText className="p-6">{t.browserPanel.notInDesktop}</EmptyText>;
  if (!state) return <BrowserPanelSkeleton />;

  return (
    <main className={cn(PANEL_PAGE_CLASS, '[&_input]:text-sm [&_textarea]:text-sm')}>
      <PanelSection state={state} />
    </main>
  );
}

function PanelSection({ state }: Readonly<{ state: BrowserPanelState }>) {
  const { t } = useI18n();
  const texts = t.browserPanel;
  // The conversation stays while another section is open.
  const [chat] = useState(() => createChatStore());
  const { section, page } = state;

  // A customer is a record: it brings the record panel's own header.
  if (section === 'customer' && page) return <CustomerSection page={page} />;
  if (section === 'agent' && page) {
    return (
      <PanelFrame title={texts.sections.agent} bodyClassName="overflow-hidden p-0">
        <AgentSection page={page} tabs={state.tabs} store={chat} />
      </PanelFrame>
    );
  }
  return (
    <PanelFrame title={section && texts.sections[section]}>
      {section === 'groups' && <GroupsSection state={state} />}
      {section !== null && section !== 'groups' && !page && <EmptyText>{texts.openPage}</EmptyText>}
      {section === 'save' && page && <SaveSection key={page.tabId} page={page} />}
      {section === 'passwords' && page && <PasswordsSection page={page} />}
    </PanelFrame>
  );
}
