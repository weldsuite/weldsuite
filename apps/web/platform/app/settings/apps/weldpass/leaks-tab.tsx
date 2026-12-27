/**
 * Settings → Apps → WeldPass → Leaked passwords (ADR PASS-014): how many
 * teammates have a login with a leaked password, for people who manage
 * passwords. Counts only: never which login, or whose.
 */

import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { FigureRow } from '@weldsuite/ui/components/figure-row';
import { InfoBanner } from '@weldsuite/ui/components/info-banner';
import { InlineSpinner } from '@weldsuite/ui/components/page-loader';
import { SettingsSection } from '@weldsuite/ui/components/settings-layout';
import { OutsideEuNotice } from '@/components/outside-eu/outside-eu-notice';
import { useWeldPassWorkspaceLeaks } from '@/hooks/queries/use-weldpass-passwords-queries';
import { useI18n } from '@/lib/i18n/provider';

export function LeaksTab() {
  const { t } = useI18n();
  const tl = t.settings.weldpass.leaks;
  const { data, isLoading, isError, refetch } = useWeldPassWorkspaceLeaks();

  return (
    <div className="space-y-6">
      <OutsideEuNotice services={['haveibeenpwned']} />
      <SettingsSection title={tl.title} description={tl.description}>
        {isLoading && <InlineSpinner />}
        {!isLoading && (isError || !data) && <ErrorState message={tl.loadFailed} onRetry={() => void refetch()} />}
        {data?.leakCheck === 'off' && <p className="text-sm text-muted-foreground">{tl.off}</p>}
        {data && data.leakCheck !== 'off' && (
          <div className="space-y-4">
            {data.leakCheck === 'incomplete' && <InfoBanner variant="warning">{tl.incomplete}</InfoBanner>}
            <FigureRow
              columns={2}
              items={[
                {
                  key: 'members',
                  label: tl.members,
                  value: data.affectedMembers,
                  note: tl.ofMembers.replace('{count}', String(data.members)),
                  tone: data.affectedMembers > 0 ? 'destructive' : undefined,
                },
                {
                  key: 'logins',
                  label: tl.logins,
                  value: data.leaked,
                  note: tl.ofLogins.replace('{count}', String(data.checked)),
                  tone: data.leaked > 0 ? 'destructive' : undefined,
                },
              ]}
            />
          </div>
        )}
      </SettingsSection>
    </div>
  );
}
