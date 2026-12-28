import { AssetRegisterCard } from '../asset-register-card';
import { useI18n } from '@/lib/i18n/provider';
import { IntuneSection } from './intune-section';

/**
 * Settings → Apps → WeldDesk → Asset register: the register's state (set up /
 * open assets) and the device import from Microsoft Intune.
 */
export default function AssetRegisterSettingsPage() {
  const { t } = useI18n();
  const ta = t.helpdesk.assets;
  return (
    <div className="min-w-0 space-y-8" data-testid="asset-register-settings">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{ta.settingsTitle}</h1>
        <p className="text-muted-foreground">{ta.settingsDescription}</p>
      </div>
      <AssetRegisterCard />
      <IntuneSection />
    </div>
  );
}
