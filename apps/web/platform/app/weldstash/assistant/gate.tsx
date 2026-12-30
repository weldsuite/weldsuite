/** The states every assistant screen has: no access, failed, loading (its skeleton) and then the content. */
import type { ReactNode } from 'react';
import { ShieldAlert } from 'lucide-react';
import { usePermissions } from '@weldsuite/permissions/react';
import { EmptyState } from '@weldsuite/ui/components/empty-state';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { useI18n } from '@/lib/i18n/provider';

interface Loaded<T> {
  data: T | undefined;
  isError: boolean;
  refetch: () => unknown;
}

export function StashGate<T>({
  permission,
  query,
  skeleton,
  children,
}: Readonly<{
  /** `object:action` a person needs to see the screen. */
  permission: string;
  query: Loaded<T>;
  skeleton: ReactNode;
  children: (data: T) => ReactNode;
}>) {
  const copy = useI18n().t.weldstashAssistant.common;
  const { can, isLoading } = usePermissions();
  if (isLoading) return <>{skeleton}</>;
  if (!can(permission)) {
    return <EmptyState className="m-6 border-0" icon={ShieldAlert} title={copy.noAccessTitle} description={copy.noAccessText} />;
  }
  if (query.data === undefined) {
    if (!query.isError) return <>{skeleton}</>;
    return (
      <div className="p-6">
        <ErrorState message={copy.loadFailed} onRetry={() => void query.refetch()} />
      </div>
    );
  }
  return <>{children(query.data)}</>;
}
