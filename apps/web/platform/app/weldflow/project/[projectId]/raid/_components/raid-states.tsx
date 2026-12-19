import { AlertCircle, Plus, ShieldAlert } from 'lucide-react';
import { Button } from '@weldsuite/ui/components/button';
import type { RaidKind } from '@weldsuite/app-api-client/domains/project-control';
import { useI18n } from '@/lib/i18n/provider';
import { useRaid } from './raid-context';

/** The register could not be loaded. */
export function RaidErrorState() {
  const { t } = useI18n();
  const { retry } = useRaid();
  const copy = t.projects.raid.states;
  return (
    <div role="alert" className="m-3 flex flex-col items-center justify-center gap-3 rounded-lg border border-dashed px-6 py-16 text-center md:m-4">
      <div className="rounded-full bg-muted p-3">
        <AlertCircle aria-hidden className="size-6 text-muted-foreground" />
      </div>
      <h2 className="text-base font-semibold">{copy.loadFailedTitle}</h2>
      <p className="max-w-sm text-sm text-muted-foreground">{copy.loadFailedDescription}</p>
      <Button type="button" variant="outline" onClick={retry}>
        {copy.retry}
      </Button>
    </div>
  );
}

/** A register with nothing in it yet. */
export function RaidEmptyState({ kind }: Readonly<{ kind: RaidKind }>) {
  const { t } = useI18n();
  const { abilities, openCreate } = useRaid();
  const copy = t.projects.raid;
  return (
    <div className="m-3 flex flex-col items-center justify-center gap-3 rounded-lg border border-dashed px-6 py-16 text-center md:m-4">
      <div className="rounded-full bg-muted p-3">
        <ShieldAlert aria-hidden className="size-6 text-muted-foreground" />
      </div>
      <h2 className="text-base font-semibold">{copy.states.emptyTitle[kind]}</h2>
      <p className="max-w-sm text-sm text-muted-foreground">
        {abilities.create ? copy.states.emptyDescription[kind] : copy.states.emptyReadOnly}
      </p>
      {abilities.create ? (
        <Button type="button" onClick={() => openCreate(kind)}>
          <Plus aria-hidden />
          {copy.newItem[kind]}
        </Button>
      ) : null}
    </div>
  );
}
