/**
 * WeldKnow settings (Settings > Apps > WeldKnow): what the assistant may do,
 * where each teamspace's pages may be used and who gets the questions. They
 * live here, not in WeldKnow itself (AGENTS.md, "App settings live in
 * Settings").
 */
import { AlertTriangle, Folder, FolderLock } from 'lucide-react';
import { toast } from 'sonner';
import { usePermissions } from '@weldsuite/permissions/react';
import type {
  KnowArea,
  KnowAssistantSettings,
  KnowSpaceUse,
  KnowTask,
  UpdateKnowAssistantSettingsInput,
} from '@weldsuite/app-api-client/schemas/know-assistant';
import { KNOW_AREAS, KNOW_TASKS } from '@weldsuite/app-api-client/schemas/know-assistant';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { SectionCardSkeleton } from '@weldsuite/ui/components/screen-skeleton';
import { Switch } from '@weldsuite/ui/components/switch';
import { useColleagues, useKnowFormat } from '@/app/weldknow/assistant/format';
import { AssistantPeopleCard, AssistantSettingsCard } from '@/components/app-assistant/settings-card';
import { fill } from '@/components/weldagent/visuals/fill';
import { useKnowAssistantSettings, useUpdateKnowAssistantSettings } from '@/hooks/queries/use-know-assistant-queries';
import { useI18n } from '@/lib/i18n/provider';

/** The days after which a colleague's question comes back to who asked; 0 is at once. */
const FALLBACK_DAYS = [0, 1, 2, 3, 5, 7];

function SpaceRow({ space, canEdit, onChange }: Readonly<{ space: KnowSpaceUse; canEdit: boolean; onChange: (use: { team: boolean; customers: boolean }) => void }>) {
  const copy = useI18n().t.weldknowAssistant.settings;
  const { plural } = useKnowFormat();
  const Icon = space.visibility === 'open' ? Folder : FolderLock;
  const who = space.visibility === 'open' ? copy.everyone : plural(space.memberCount, copy.members);
  return (
    <tr className="border-t">
      <th scope="row" className="px-4 py-3 text-left font-normal">
        <span className="flex items-center gap-3">
          <span aria-hidden="true" className="flex size-5 shrink-0 items-center justify-center text-muted-foreground">
            {space.icon ?? <Icon className="size-4" />}
          </span>
          <span className="min-w-0">
            <span className="block truncate text-[15px] font-medium">{space.name}</span>
            <span className="block text-[13px] text-muted-foreground">
              {plural(space.pageCount, copy.pages)}, {who}
            </span>
          </span>
        </span>
      </th>
      <td className="px-3 py-3 text-center">
        <Switch checked={space.team} disabled={!canEdit} aria-label={fill(copy.teamFor, { name: space.name })} onCheckedChange={(team) => onChange({ team, customers: space.customers })} />
      </td>
      <td className="px-3 py-3 text-center">
        <Switch checked={space.customers} disabled={!canEdit} aria-label={fill(copy.customersFor, { name: space.name })} onCheckedChange={(customers) => onChange({ team: space.team, customers })} />
      </td>
    </tr>
  );
}

function WhereUsed({ settings, canEdit, save }: Readonly<{ settings: KnowAssistantSettings; canEdit: boolean; save: (patch: UpdateKnowAssistantSettingsInput) => void }>) {
  const copy = useI18n().t.weldknowAssistant.settings;
  const { locale } = useKnowFormat();
  const told = settings.spaces.filter((space) => space.customers).map((space) => space.name);
  return (
    <section aria-labelledby="know-where" className="space-y-3">
      <div className="space-y-1">
        <h3 id="know-where" className="text-[15px] font-medium">{copy.whereTitle}</h3>
        <p className="text-sm text-muted-foreground">{copy.whereText}</p>
      </div>
      {settings.spaces.length === 0 ? (
        <p className="rounded-2xl border px-4 py-3 text-sm text-muted-foreground">{copy.noSpaces}</p>
      ) : (
        <div className="overflow-x-auto rounded-2xl border bg-card">
          <table className="w-full text-sm">
            <thead className="text-xs text-muted-foreground">
              <tr>
                <th scope="col" className="px-4 py-3 text-left font-medium">{copy.colSpace}</th>
                <th scope="col" className="w-28 px-3 py-3 font-medium">{copy.colTeam}</th>
                <th scope="col" className="w-28 px-3 py-3 font-medium">{copy.colCustomers}</th>
              </tr>
            </thead>
            <tbody>
              {settings.spaces.map((space) => (
                <SpaceRow key={space.id} space={space} canEdit={canEdit} onChange={(use) => save({ spaces: { [space.id]: use } })} />
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div role="status">
        {told.length > 0 ? (
          <p className="flex gap-2.5 rounded-2xl border px-4 py-3 text-sm">
            <AlertTriangle className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            {fill(copy.customersWarning, { names: new Intl.ListFormat(locale).format(told) })}
          </p>
        ) : null}
      </div>
    </section>
  );
}

function AssistantSection() {
  const { t } = useI18n();
  const copy = t.weldknowAssistant.settings;
  const { plural } = useKnowFormat();
  const canEdit = usePermissions().can('knowledge:manage');
  const query = useKnowAssistantSettings();
  const update = useUpdateKnowAssistantSettings();
  const { members } = useColleagues();

  if (!query.data) {
    if (query.isError) return <ErrorState message={t.weldknowAssistant.common.loadFailed} onRetry={() => void query.refetch()} />;
    return <SectionCardSkeleton />;
  }
  const settings = query.data;
  const save = (patch: UpdateKnowAssistantSettingsInput) =>
    update.mutate(patch, {
      onSuccess: () => toast.success(copy.saved),
      onError: (error) => toast.error(copy.saveFailed, { description: error.message }),
    });
  const days = [...new Set([...FALLBACK_DAYS, settings.fallbackDays])].sort((a, b) => a - b);

  return (
    <div className="space-y-6">
      <AssistantSettingsCard
        title={copy.title}
        description={copy.description}
        canEdit={canEdit}
        labels={{ justDoIt: copy.justDoIt, askMe: copy.askMe, alwaysTitle: copy.alwaysTitle, asksEveryTime: copy.asksEveryTime }}
        tasks={KNOW_TASKS.map((key) => ({ key, title: copy.tasks[key].title, hint: copy.tasks[key].hint, mode: settings.tasks[key] }))}
        onModeChange={(key, mode) => save({ tasks: { [key as KnowTask]: mode } })}
        always={[
          { key: 'conflict', ...copy.always.conflict },
          { key: 'customers', ...copy.always.customers },
        ]}
      />
      <WhereUsed settings={settings} canEdit={canEdit} save={save} />
      <AssistantPeopleCard
        title={copy.peopleTitle}
        areas={KNOW_AREAS.map((key) => ({ key, label: copy.areas[key] }))}
        people={settings.people}
        members={members.map((member) => ({ value: member.userId, label: member.name }))}
        placeholder={copy.everyonePeople}
        searchPlaceholder={copy.pickPeople}
        canEdit={canEdit}
        onPeopleChange={(key, ids) => save({ people: { [key as KnowArea]: ids } })}
        fallback={{
          label: copy.fallback,
          value: settings.fallbackDays,
          options: days.map((count) => ({ value: count, label: count === 0 ? copy.fallbackSame : plural(count, copy.fallbackDays) })),
          onChange: (value) => save({ fallbackDays: value }),
        }}
      />
    </div>
  );
}

export default function WeldKnowSettingsPage() {
  const copy = useI18n().t.weldknowAssistant.settings;
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{copy.pageTitle}</h1>
        <p className="text-muted-foreground">{copy.pageDescription}</p>
      </div>
      <AssistantSection />
    </div>
  );
}
