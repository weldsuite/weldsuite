import { useI18n } from '@/lib/i18n/provider';
import { BlockedNameWords } from './blocked-name-words';

export default function WeldMeetSettingsPage() {
  const { t } = useI18n();
  const ts = t.settings.weldmeet;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{ts.title}</h1>
        <p className="text-muted-foreground">{ts.description}</p>
      </div>
      <BlockedNameWords />
    </div>
  );
}
