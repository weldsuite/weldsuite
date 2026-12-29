/**
 * The release picker in the Backlog's toolbar: all items, the items of one
 * release (its fix version) or those without one, and whether the list is
 * grouped by release instead of by sprint.
 */

import { ArrowUpRight, ChevronDown } from 'lucide-react';
import type { ProjectRelease } from '@weldsuite/app-api-client/schemas/flow-agile';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@weldsuite/ui/components/dropdown-menu';
import { FilterButton } from '@weldsuite/ui/components/filter-button';
import { NO_RELEASE } from '@/app/weldflow/lib/backlog';
import { releasePercent } from '@/app/weldflow/lib/releases';
import { useI18n } from '@/lib/i18n/provider';
import { useRouter } from '@/lib/router';
import { releasesHref } from '../../releases/_components/release-parts';

const ALL = '__all__';

export function ReleaseMenu({
  projectId,
  releases,
  selected,
  onSelect,
  grouped,
  onGroupedChange,
}: Readonly<{
  projectId: string;
  /** The releases the Backlog shows, in order. */
  releases: readonly ProjectRelease[];
  /** A release's id, `NO_RELEASE`, or null for all items. */
  selected: string | null;
  onSelect: (releaseId: string | null) => void;
  grouped: boolean;
  onGroupedChange: (grouped: boolean) => void;
}>) {
  const { t, format } = useI18n();
  const copy = t.flowReleases;
  const router = useRouter();
  let label = releases.find((release) => release.id === selected)?.name ?? copy.backlog.all;
  if (selected === NO_RELEASE) label = copy.backlog.without;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <FilterButton aria-label={`${copy.view}: ${label}`} className="max-w-56 gap-1.5">
          <span className="truncate">{label}</span>
          <ChevronDown className="size-3.5 shrink-0" aria-hidden />
        </FilterButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-72">
        <DropdownMenuRadioGroup value={selected ?? ALL} onValueChange={(value) => onSelect(value === ALL ? null : value)}>
          <DropdownMenuRadioItem value={ALL}>{copy.backlog.all}</DropdownMenuRadioItem>
          <DropdownMenuSeparator />
          <DropdownMenuLabel className="text-xs font-medium text-muted-foreground">{copy.view}</DropdownMenuLabel>
          {releases.length === 0 ? <p className="px-2 py-1.5 text-xs text-muted-foreground">{copy.backlog.empty}</p> : null}
          {releases.map((release) => {
            const percent = releasePercent(release.progress);
            return (
              <DropdownMenuRadioItem key={release.id} value={release.id}>
                <span className="min-w-0 flex-1 truncate">{release.name}</span>
                <span aria-label={format(copy.percentDone, { percent })} className="ml-auto pl-3 text-xs tabular-nums text-muted-foreground">
                  {percent}%
                </span>
              </DropdownMenuRadioItem>
            );
          })}
          <DropdownMenuRadioItem value={NO_RELEASE}>{copy.backlog.without}</DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DropdownMenuCheckboxItem checked={grouped} onCheckedChange={(checked) => onGroupedChange(checked === true)}>
          {copy.backlog.groupBy}
        </DropdownMenuCheckboxItem>
        <DropdownMenuItem onSelect={() => router.push(releasesHref(projectId))}>
          <ArrowUpRight className="size-4" />
          {copy.backlog.manage}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
