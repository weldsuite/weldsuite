import type { ReactNode } from 'react';
import { useAppAccess } from '@/hooks/use-app-access';
import { getTranslations } from '@/lib/i18n';
import { useI18n } from '@/lib/i18n/provider';
import { useCan } from '@weldsuite/permissions/react';
import { DeskInboxSkeleton } from '@/app/welddesk/skeletons';
import { ListDetailLayout } from '@weldsuite/ui/components/list-detail-layout';

export function InboxLayout({ children }: Readonly<{ children: ReactNode }>) {
  const { t } = useI18n();
  const tInbox = getTranslations('deskInbox2');
  const { isInstalled, isLoading } = useAppAccess('welddesk');
  const canRead = useCan('welddesk:conversations:read');

  if (isLoading) return <DeskInboxSkeleton />;

  if (!isInstalled) {
    return (
      <div className="flex items-center justify-center h-full text-muted-foreground">
        {t.common.empty.appNotInstalled}
      </div>
    );
  }

  if (!canRead) {
    return (
      <div className="flex items-center justify-center h-full text-muted-foreground">
        {tInbox.list.loadError}
      </div>
    );
  }

  return <>{children}</>;
}

interface DeskSplitLayoutProps {
  list: ReactNode;
  detail: ReactNode;
  /** A conversation is open: while the two don't fit side by side (a phone, an upright tablet) it takes the list's place. */
  detailOpen: boolean;
}

export function DeskSplitLayout({ list, detail, detailOpen }: Readonly<DeskSplitLayoutProps>) {
  return (
    <ListDetailLayout
      list={list}
      listWidth={340}
      listClassName="2xl:w-[420px] 2xl:min-w-[420px] 2xl:max-w-[420px]"
      isDetailSelected={detailOpen}
      listHiddenBelow="4xl"
    >
      <div className="h-full min-w-0 flex-1 overflow-hidden">{detail}</div>
    </ListDetailLayout>
  );
}
