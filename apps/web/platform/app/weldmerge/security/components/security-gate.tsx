import type { ReactNode } from 'react';
import { ShieldOff } from 'lucide-react';
import { useCan } from '@weldsuite/permissions/react';
import { EmptyState } from '@weldsuite/ui/components/empty-state';
import { MatchedScreenSkeleton } from '@/components/route-pending-skeleton';
import { useFeatureFlagStatus } from '@/hooks/queries/use-feature-flags-queries';
import { useI18n } from '@/lib/i18n/provider';

/**
 * Wraps a security screen: nothing shows while the `weldmerge-security` flag
 * is off, and without `merge_security:read` the screen says so instead of
 * loading data the API would refuse.
 */
export function SecurityGate({ children }: Readonly<{ children: ReactNode }>) {
  const { t } = useI18n();
  const flag = useFeatureFlagStatus('weldmerge-security');
  const canRead = useCan('merge_security:read');

  if (flag === undefined) return <MatchedScreenSkeleton />;
  if (!flag) {
    return (
      <div className="p-6">
        <EmptyState icon={ShieldOff} title={t.weldmerge.security.title} description={t.weldmerge.security.settings.flagOff} />
      </div>
    );
  }
  if (!canRead) {
    return (
      <div className="p-6">
        <EmptyState icon={ShieldOff} title={t.weldmerge.security.title} description={t.weldmerge.security.noAccess} />
      </div>
    );
  }
  return <>{children}</>;
}
