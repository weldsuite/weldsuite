import { SlidersHorizontal } from 'lucide-react';
import { Link } from '@tanstack/react-router';
import { Button } from '@weldsuite/ui/components/button';
import { useCurrentAccountingEntity } from '@/hooks/use-current-accounting-entity';
import { useI18n } from '@/lib/i18n/provider';
import { rememberSettingsReturn } from '@/lib/weldbooks/settings-links';

/** "What I may do": the assistant's settings live with the entity's other WeldBooks settings, outside the app. */
export function AssistantSettingsLink() {
  const { t } = useI18n();
  const { entityId } = useCurrentAccountingEntity();
  if (!entityId) return null;
  return (
    <Button variant="outline" size="sm" asChild>
      <Link to="/settings/entities/$id/edit" params={{ id: entityId }} search={{ tab: 'weldbooks' }} onClick={rememberSettingsReturn}>
        <SlidersHorizontal aria-hidden="true" />
        {t.weldbooksAssistant.today.settings}
      </Link>
    </Button>
  );
}
