import { useState } from 'react';
import { X } from 'lucide-react';
import { Button } from '@weldsuite/ui/components/button';
import { EmptyText } from '@weldsuite/ui/components/empty-state';
import { createChatStore } from '@/hooks/queries/use-ai-chat';
import { getDesktop } from '@/lib/desktop';
import { useI18n } from '@/lib/i18n/provider';
import type { BrowserPanelState } from '@/types/weldsuite-desktop';
import { AgentSection } from './agent-section';
import { CustomerSection } from './customer-section';
import { GroupsSection } from './groups-section';
import { PasswordsSection } from './passwords-section';
import { SaveSection } from './save-section';
import { BrowserPanelSkeleton } from './skeletons';
import { usePanelState } from './use-panel';

/**
 * The panel next to a website in the desktop app: a page of its own, 380 px
 * wide, that the shell shows beside the site. It never sees the site itself,
 * only what the shell tells it (`weldsuiteDesktop.browser.panel`).
 */
export default function BrowserPanelPage() {
  const { t } = useI18n();
  const texts = t.browserPanel;
  const state = usePanelState();
  if (!getDesktop()?.browser) return <EmptyText className="p-6">{texts.notInDesktop}</EmptyText>;
  if (!state) return <BrowserPanelSkeleton />;
  const { section } = state;

  return (
    <main className="flex h-full w-full flex-col overflow-hidden border-l bg-background [&_input]:text-sm [&_textarea]:text-sm">
      <header className="flex h-12 shrink-0 items-center justify-between border-b pr-2 pl-4">
        <h1 className="truncate text-sm font-medium">{section && texts.sections[section]}</h1>
        <Button
          variant="ghost"
          size="icon"
          className="size-8"
          aria-label={texts.close}
          onClick={() => void getDesktop()?.browser?.showPanel(null)}
        >
          <X />
        </Button>
      </header>
      <PanelSection state={state} />
    </main>
  );
}

function PanelSection({ state }: Readonly<{ state: BrowserPanelState }>) {
  const { t } = useI18n();
  // The conversation stays while another section is open.
  const [chat] = useState(() => createChatStore());
  const { section, page } = state;

  if (section === 'agent' && page) {
    return (
      <div className="min-h-0 flex-1">
        <AgentSection page={page} tabs={state.tabs} store={chat} />
      </div>
    );
  }
  return (
    <div className="min-h-0 flex-1 overflow-y-auto p-4">
      {section === 'groups' && <GroupsSection state={state} />}
      {section !== null && section !== 'groups' && !page && <EmptyText>{t.browserPanel.openPage}</EmptyText>}
      {section === 'save' && page && <SaveSection key={page.tabId} page={page} />}
      {section === 'customer' && page && <CustomerSection page={page} />}
      {section === 'passwords' && page && <PasswordsSection page={page} />}
    </div>
  );
}
