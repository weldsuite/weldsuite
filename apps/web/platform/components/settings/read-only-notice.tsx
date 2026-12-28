import { InfoBanner } from '@weldsuite/ui/components/info-banner';
import { useI18n } from '@/lib/i18n/provider';

/** At the top of a settings page that someone may look at but not change. */
export function ReadOnlyNotice() {
  const { t } = useI18n();
  return <InfoBanner variant="info">{t.settings.readOnlyNotice}</InfoBanner>;
}
