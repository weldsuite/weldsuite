/**
 * The first day: nothing is written down yet, so the assistant offers to read
 * what the person chooses and says what it thinks it knows. Every page waits
 * for a yes.
 */
import { useId, useState } from 'react';
import { FileUp, PenLine } from 'lucide-react';
import { usePermissions } from '@weldsuite/permissions/react';
import type { KnowReadInSource } from '@weldsuite/app-api-client/schemas/know-assistant';
import { Button } from '@weldsuite/ui/components/button';
import { Checkbox } from '@weldsuite/ui/components/checkbox';
import { AppIcon } from '@/components/app-icon';
import { isKnowAssistantAiAvailable, useKnowReadIn } from '@/hooks/queries/use-know-assistant-queries';
import { useKnowledgeSpaces } from '@/hooks/queries/use-knowledge-queries';
import { withCreateIntent } from '@/hooks/use-create-intent';
import { useInstalledApps } from '@/hooks/use-installed-apps';
import { useI18n } from '@/lib/i18n/provider';
import { Link, useRouter } from '@/lib/router';
import { CreateSpaceDialog } from '../components/create-space-dialog';

const SOURCES: ReadonlyArray<{ key: KnowReadInSource; app: string; permission: string; chosen: boolean }> = [
  { key: 'projects', app: 'weldflow', permission: 'projects:read', chosen: true },
  { key: 'meetings', app: 'weldmeet', permission: 'meetings:read', chosen: true },
  { key: 'tickets', app: 'welddesk', permission: 'tickets:read', chosen: true },
  // Mail is personal: only when they say so.
  { key: 'mail', app: 'weldmail', permission: 'messages:read', chosen: false },
];

function ReadChoice() {
  const { t, language } = useI18n();
  const copy = t.weldknowAssistant.firstDay;
  const router = useRouter();
  const { can } = usePermissions();
  const installed = new Set(useInstalledApps().data?.filter((app) => app.status === 'active').map((app) => app.appCode.toLowerCase()));
  const titleId = useId();
  const readIn = useKnowReadIn();
  const offered = SOURCES.filter((source) => can(source.permission) && installed.has(source.app));
  const [chosen, setChosen] = useState<ReadonlySet<KnowReadInSource>>(() => new Set(SOURCES.filter((source) => source.chosen).map((source) => source.key)));
  const picked = offered.filter((source) => chosen.has(source.key)).map((source) => source.key);
  if (offered.length === 0) return null;

  const start = () =>
    readIn.mutate({ sources: picked, locale: language }, {
      onSuccess: (result) => {
        if (result.questions.length > 0) router.push('/weldknow/questions');
      },
    });
  const nothing = readIn.data?.questions.length === 0;
  return (
    <section aria-labelledby={titleId}>
      <h2 id={titleId} className="mb-2 text-sm font-medium">{copy.choose}</h2>
      <ul className="overflow-hidden rounded-2xl border bg-card">
        {offered.map((source) => (
          <li key={source.key} className="border-t first:border-t-0">
            <label className="flex cursor-pointer items-center gap-3 px-4 py-3.5 hover:bg-accent/50">
              <span aria-hidden="true">
                <AppIcon icon={source.app} className="size-6" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[15px] font-medium">{copy.sources[source.key].title}</span>
                <span className="block text-[13px] text-muted-foreground">{copy.sources[source.key].hint}</span>
              </span>
              <Checkbox
                checked={chosen.has(source.key)}
                disabled={readIn.isPending}
                onCheckedChange={(on) => {
                  const next = new Set(chosen);
                  if (on === true) next.add(source.key);
                  else next.delete(source.key);
                  setChosen(next);
                }}
              />
            </label>
          </li>
        ))}
      </ul>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <Button disabled={picked.length === 0 || readIn.isPending} onClick={start}>
          {copy.start}
        </Button>
        <p role="status" className="min-w-0 flex-1 basis-60 text-sm text-muted-foreground">
          {readIn.isPending ? <span className="animate-pulse">{copy.busy}</span> : null}
          {nothing ? copy.nothing : null}
          {readIn.error ? <span className="text-destructive">{readIn.error.message || copy.failed}</span> : null}
          {readIn.isIdle ? copy.private : null}
        </p>
      </div>
    </section>
  );
}

/** A page needs a teamspace to be in, and there is none this person can write in. */
function NoSpace() {
  const copy = useI18n().t.weldknowAssistant.firstDay;
  const [open, setOpen] = useState(false);
  return (
    <section className="rounded-2xl border bg-card p-5">
      <h2 className="text-lg font-medium">{copy.noSpaceTitle}</h2>
      <p className="mb-4 mt-1 text-[15px] text-muted-foreground">{copy.noSpaceText}</p>
      <Button onClick={() => setOpen(true)}>{copy.noSpaceAction}</Button>
      <CreateSpaceDialog open={open} onOpenChange={setOpen} />
    </section>
  );
}

export function FirstDay() {
  const copy = useI18n().t.weldknowAssistant.firstDay;
  const { can } = usePermissions();
  const spaces = useKnowledgeSpaces().data?.data;
  const canCreate = can('knowledge:create');
  const noSpace = canCreate && !!spaces && !spaces.some((space) => space.kind === 'team' && space.isMember && space.canWrite);
  const reads = !noSpace && canCreate && isKnowAssistantAiAvailable();
  return (
    <div className="space-y-8">
      {noSpace ? <NoSpace /> : null}
      {reads ? (
        <div className="space-y-6">
          <div className="flex gap-3">
            <span aria-hidden="true" className="shrink-0">
              <AppIcon icon="weldagent" className="size-7" />
            </span>
            <div>
              <h2 className="text-xl font-medium leading-snug tracking-tight">{copy.title}</h2>
              <p className="mt-1 text-[15px] text-muted-foreground">{copy.text}</p>
            </div>
          </div>
          <ReadChoice />
        </div>
      ) : null}
      {canCreate ? (
        <section aria-label={copy.or} className="space-y-2">
          {reads || noSpace ? <h2 className="text-sm font-medium">{copy.or}</h2> : null}
          <div className="grid gap-3 sm:grid-cols-2">
            {[
              { href: withCreateIntent('/weldknow'), icon: PenLine, label: copy.write },
              { href: '/weldknow/import', icon: FileUp, label: copy.bring },
            ].map(({ href, icon: Icon, label }) => (
              <Link key={href} href={href} className="flex items-center gap-3 rounded-2xl border bg-card px-4 py-3.5 text-[15px] font-medium hover:bg-accent/50">
                <Icon className="size-[18px] shrink-0 text-muted-foreground" aria-hidden="true" />
                {label}
              </Link>
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}
