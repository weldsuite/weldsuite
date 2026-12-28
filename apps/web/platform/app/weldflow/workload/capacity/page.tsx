import { useMemo, useState } from 'react';
import { useAtom } from 'jotai';
import { atomWithStorage } from 'jotai/utils';
import { PanelRight, Plus } from 'lucide-react';
import { Button } from '@weldsuite/ui/components/button';
import { FilterSelect } from '@weldsuite/ui/components/filter-select';
import { Label } from '@weldsuite/ui/components/label';
import { SegmentedControl } from '@weldsuite/ui/components/segmented-control';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@weldsuite/ui/components/select';
import { Switch } from '@weldsuite/ui/components/switch';
import { Skeleton } from '@weldsuite/ui/components/skeleton';
import { Toggle } from '@weldsuite/ui/components/toggle';
import { usePermissions } from '@weldsuite/permissions/react';
import { useI18n } from '@/lib/i18n/provider';
import { useCapacity, useMemberNames, useResourceRequests } from '@/hooks/queries/use-flow-portfolio-queries';
import { Heatmap } from './_components/heatmap';
import { ProfileDialog, RequestDialog } from './_components/dialogs';
import { RequestsPanel } from './_components/requests-panel';
import { allSkills, formatDay, intlLocaleOf, mondayOf, rangeOf, todayIso } from './_lib/capacity';
import { WorkloadShell, WorkloadViewSwitch } from '../workload-shell';

const WEEK_OPTIONS = [8, 14, 26] as const;

/** Whether the resource requests panel is shown beside the heatmap, remembered per browser. */
const showRequestsAtom = atomWithStorage('weldflow.capacity.showRequests', true, undefined, { getOnInit: true });

/**
 * Workload › Capacity: booked hours per person and week across projects
 * against contract hours, with the resource requests beside it.
 */
export default function CapacityPage() {
  const { t, format, language } = useI18n();
  const copy = t.flowPortfolio.capacity;
  const locale = intlLocaleOf(language);
  const { can } = usePermissions();
  const canManage = can('portfolio:manage');
  const canBook = canManage || can('projects:update');
  const [from] = useState(() => mondayOf(todayIso()));
  const [weeks, setWeeks] = useState<number>(14);
  const [groupBy, setGroupBy] = useState<'person' | 'skill'>('person');
  const [skill, setSkill] = useState<string | null>(null);
  const [tentative, setTentative] = useState(true);
  const [requesting, setRequesting] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [showRequests, setShowRequests] = useAtom(showRequestsAtom);

  const range = rangeOf(from, weeks);
  // The skill pills come from everyone, so the filter never hides its own options.
  const everyone = useCapacity({ ...range, tentative });
  const filtered = useCapacity({ ...range, tentative, skill: skill ?? undefined });
  const open = useResourceRequests('open');
  const { nameOf, pictureOf } = useMemberNames();
  const skills = useMemo(() => allSkills(everyone.data?.members ?? []), [everyone.data]);
  const load = skill ? filtered.data : everyone.data;
  const error = skill ? filtered.isError : everyone.isError;
  const retry = () => {
    (skill ? filtered : everyone).refetch().catch(() => undefined);
  };
  const requests = open.data ?? [];

  return (
    <WorkloadShell>
      {/* The same bar as the timeline's toolbar, so switching views keeps it in place, with the view's controls in it. */}
      <div className="flex shrink-0 items-center gap-2 border-b bg-background px-4 pt-[10px] pb-[10px] overflow-x-auto [&>*]:shrink-0">
        <WorkloadViewSwitch />
        <div className="flex items-center gap-2.5 [&>*]:shrink-0">
          <div className="flex items-center gap-2">
            <Label htmlFor="cap-weeks" className="text-[13px] font-normal">
              {copy.weeks}
            </Label>
            <Select value={String(weeks)} onValueChange={(value) => setWeeks(Number(value))}>
              <SelectTrigger id="cap-weeks" size="sm" className="w-auto text-[13px]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {WEEK_OPTIONS.map((count) => (
                  <SelectItem key={count} value={String(count)}>
                    {format(copy.weeksOption, { weeks: count, from: formatDay(from, locale) })}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <SegmentedControl
            ariaLabel={copy.groupBy}
            value={groupBy}
            onChange={setGroupBy}
            className="flex-nowrap"
            options={[
              { value: 'person', label: copy.person },
              { value: 'skill', label: copy.skill },
            ]}
          />
          <FilterSelect
            ariaLabel={copy.skill}
            allLabel={copy.allSkills}
            value={skill ?? undefined}
            onChange={(next) => setSkill(next ?? null)}
            options={skills.map((name) => ({ value: name, label: name }))}
            className="max-w-48 text-[13px]"
          />
          <div className="flex h-8 items-center gap-2 whitespace-nowrap text-[13px]">
            <Switch id="cap-tentative" checked={tentative} onCheckedChange={setTentative} />
            <Label htmlFor="cap-tentative" className="font-normal">
              {copy.showTentative}
            </Label>
          </div>
        </div>
        <div className="ml-auto flex shrink-0 items-center gap-2">
          <Toggle variant="outline" size="sm" className="h-8 px-2.5 text-[13px]" pressed={showRequests} onPressedChange={setShowRequests}>
            <PanelRight />
            {copy.requests.title}
          </Toggle>
          {canBook ? (
            <Button size="sm" className="h-8" onClick={() => setRequesting(true)}>
              <Plus className="size-4" />
              {copy.requestPerson}
            </Button>
          ) : null}
        </div>
      </div>

      {/* Edge to edge under the toolbar, like the timeline: the heatmap fills the page, the requests sit in a column on the right. */}
      <div className="@container flex min-h-0 flex-1">
        {/* Too narrow for two columns, on a phone: the requests go under the heatmap. */}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col @2xl:flex-row">
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          {error ? (
            <div role="alert" className="flex items-center gap-3 border-b px-4 py-3 text-sm">
              {t.flowPortfolio.common.loadFailed}
              <Button variant="outline" size="sm" onClick={retry}>
                {t.flowPortfolio.common.retry}
              </Button>
            </div>
          ) : null}
          {load ? (
            <Heatmap load={load} groupBy={groupBy} canEdit={canManage} nameOf={nameOf} pictureOf={pictureOf} onEdit={setEditing} />
          ) : (
            !error && <Skeleton className="m-4 h-72 rounded-lg" />
          )}
        </div>
        {showRequests ? <RequestsPanel requests={requests} isLoading={open.isLoading} canBook={canBook} nameOf={nameOf} /> : null}
        </div>
      </div>

      <RequestDialog open={requesting} onClose={() => setRequesting(false)} />
      <ProfileDialog memberId={editing} name={editing ? nameOf(editing) : ''} onClose={() => setEditing(null)} />
    </WorkloadShell>
  );
}
