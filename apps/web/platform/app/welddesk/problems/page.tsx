/**
 * WeldDesk → Problems: the causes behind recurring tickets (TASK-1231), with
 * the known-error database one view away. Laid out as WeldFlow's My reviews:
 * the list on the left, the open problem in the reading pane. The problem is
 * in the address (`/welddesk/problems/$problemId`), and so are the list's
 * view, priority filter and search, so they stay put when a problem opens.
 */

import { useDeferredValue, useEffect, useMemo, useState } from 'react';
import { useCan } from '@weldsuite/permissions/react';
import { useBreadcrumbs } from '@/contexts/breadcrumb-context';
import { getTranslations } from '@/lib/i18n';
import { useI18n } from '@/lib/i18n/provider';
import { useParams, useRouter, useSearchParams } from '@/lib/router';
import { ListDetailLayout } from '@weldsuite/ui/components/list-detail-layout';
import { useDeskAttributeOptions } from '@/hooks/queries/use-desk-queries';
import { useDeskWorkspaceMembers } from '@/hooks/queries/use-desk-workspace-members';
import { useDeskProblems, type DeskProblemView } from '@/hooks/queries/use-desk-problem-queries';
import { DeskEmptyPane } from '../components/desk-empty-pane';
import { DeskProblemSkeleton, DeskProblemsSkeleton } from '../skeletons';
import { CreateProblemDialog } from './create-problem-dialog';
import { ProblemDetail } from './problem-detail';
import { PRIORITY_FILTERS, PROBLEM_VIEWS, ProblemList, priorityOf, problemGroups, type PriorityFilter } from './problem-list';

const toView = (value: string | null): DeskProblemView =>
  PROBLEM_VIEWS.includes(value as DeskProblemView) ? (value as DeskProblemView) : 'open';

const toPriority = (value: string | null): PriorityFilter | undefined =>
  PRIORITY_FILTERS.includes(value as PriorityFilter) ? (value as PriorityFilter) : undefined;

export default function DeskProblemsPage() {
  const t = getTranslations('deskProblems');
  const { t: i18n } = useI18n();
  const { problemId } = useParams<{ problemId?: string }>();
  const router = useRouter();
  const searchParams = useSearchParams();
  const canCreate = useCan('problems:create');
  const view = toView(searchParams.get('view'));
  const priority = toPriority(searchParams.get('priority'));
  const [search, setSearch] = useState(() => searchParams.get('q') ?? '');
  const [creating, setCreating] = useState(false);
  const q = useDeferredValue(search.trim());
  const problemsQuery = useDeskProblems({ view, q });
  const { data: members = [] } = useDeskWorkspaceMembers();
  const { data: options } = useDeskAttributeOptions();
  // The header names the page, as WeldFlow's "WeldFlow › My reviews": the page's own title is for screen readers only.
  useBreadcrumbs([{ label: i18n.helpdesk.dashboard.helpdeskBreadcrumb, href: '/welddesk/inbox' }, { label: t.list.title }]);

  /** The address of `path` with the list's state, changed by `patch`. */
  const hrefWith = (path: string, patch: Record<string, string | undefined> = {}) => {
    const params = new URLSearchParams(searchParams.toString());
    for (const [key, value] of Object.entries(patch)) {
      if (value) params.set(key, value);
      else params.delete(key);
    }
    const query = params.toString();
    return query ? `${path}?${query}` : path;
  };
  const here = problemId ? `/welddesk/problems/${problemId}` : '/welddesk/problems';

  // The search follows into the address once typing pauses, so it is still there when a problem opens.
  useEffect(() => {
    if (q === (searchParams.get('q') ?? '')) return;
    router.replace(hrefWith(here, { q: q || undefined }));
    // hrefWith and here derive from what is listed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, searchParams, here, router]);

  const problems = useMemo(() => problemsQuery.data?.pages.flatMap((page) => page.data) ?? [], [problemsQuery.data]);
  const member = (userId: string | null) => (userId ? (members.find((m) => m.userId === userId) ?? null) : null);
  const teamOf = (id: string | null) => (id ? (options?.teams.find((team) => team.id === id)?.name ?? null) : null);
  const filtered = priority ? problems.filter((problem) => priorityOf(problem) === priority) : problems;
  const groups = problemGroups(filtered, { t, member, teamOf });

  let empty: { title: string; description?: string } = { title: t.list.empty, description: t.list.emptyHint };
  if (q !== '' || priority) empty = { title: t.list.emptySearch };
  else if (view === 'known_errors') empty = { title: t.list.emptyKnownErrors };

  // The screen's own shape until the first rows arrive; later views and searches keep the rows on screen.
  if (problemsQuery.isLoading) return problemId ? <DeskProblemSkeleton /> : <DeskProblemsSkeleton />;

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden bg-white dark:bg-background" data-testid="desk-problems-page">
      <h1 className="sr-only">{t.list.title}</h1>
      <ListDetailLayout
        className="h-auto min-h-0 flex-1"
        isDetailSelected={Boolean(problemId)}
        listHiddenBelow="4xl"
        list={
          <ProblemList
            view={view}
            onViewChange={(next) => router.replace(hrefWith(here, { view: next === 'open' ? undefined : next }))}
            priority={priority}
            onPriorityChange={(next) => router.replace(hrefWith(here, { priority: next }))}
            problems={problems}
            groups={groups}
            search={search}
            onSearchChange={setSearch}
            state={problemsQuery}
            empty={empty}
            selectedId={problemId ?? null}
            onSelect={(id) => router.push(hrefWith(`/welddesk/problems/${id}`))}
            onCreate={canCreate ? () => setCreating(true) : undefined}
          />
        }
      >
        <div className="h-full min-w-0 flex-1 overflow-hidden">
          {problemId ? (
            <ProblemDetail key={problemId} problemId={problemId} onClose={() => router.push(hrefWith('/welddesk/problems'))} />
          ) : (
            <DeskEmptyPane title={t.list.selectTitle} description={t.list.selectDescription} />
          )}
        </div>
      </ListDetailLayout>

      <CreateProblemDialog
        open={creating}
        onOpenChange={setCreating}
        onCreated={(problem) => router.push(hrefWith(`/welddesk/problems/${problem.id}`))}
      />
    </div>
  );
}
