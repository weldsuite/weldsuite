import type { ReactNode } from 'react';
import { EntityDetailView } from '@weldsuite/ui/components/entity-detail-view';
import { cn } from '@weldsuite/ui/lib/utils';
import { getDesktop } from '@/lib/desktop';

/**
 * The page's own box. A record panel covers the whole viewport on a page this
 * narrow; `contain-layout` keeps it inside, so the line beside the website stays.
 */
export const PANEL_PAGE_CLASS = 'contain-layout flex h-dvh w-full flex-col overflow-hidden border-l bg-background';

export function closePanel(): void {
  void getDesktop()?.browser?.showPanel(null);
}

/** What the panel shows when it isn't a record, in the record panel's own shell: one header for all of it. */
export function PanelFrame({
  title,
  avatar,
  onBack,
  loading = false,
  bodyClassName,
  children,
}: Readonly<{
  title: ReactNode;
  avatar?: ReactNode;
  onBack?: () => void;
  /** A placeholder: no close button to press yet. */
  loading?: boolean;
  bodyClassName?: string;
  children: ReactNode;
}>) {
  return (
    <EntityDetailView
      mode="panel"
      showExpandButton={false}
      showCloseButton={!loading}
      onClose={closePanel}
      onBack={onBack}
      avatar={avatar}
      title={typeof title === 'string' ? <h1 className="truncate leading-6">{title}</h1> : title}
      contentClassName={cn('p-4', bodyClassName)}
    >
      {children}
    </EntityDetailView>
  );
}
