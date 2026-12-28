import { useMemo } from 'react';
import { Plus, Presentation } from 'lucide-react';
import { useTranslations } from '@weldsuite/i18n/client';
import { Button } from '@weldsuite/ui/components/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from '@weldsuite/ui/components/dropdown-menu';
import { withCreateIntent } from '@/hooks/use-create-intent';
import { useRouter } from '@/lib/router';
import { useBreadcrumbs } from '@/contexts/breadcrumb-context';
import { formatMediumDateNow } from '@/lib/i18n/date-locale';
import { useBoardList } from '@/app/weldboard/store/use-board-store';
import { useProjects } from '@/hooks/queries/use-projects-queries';
import { FlowWhiteboardsSkeleton } from '@/app/weldflow/skeletons';

/** A whiteboard belongs to a project, so making one starts with picking it; the project's page then asks for the name. */
function NewWhiteboardButton({ projects }: Readonly<{ projects: readonly { id: string; name: string }[] }>) {
  const st = useTranslations();
  const router = useRouter();
  if (projects.length === 0) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size="sm">
          <Plus aria-hidden />
          {st('sweep.weldflow.whiteboardListPage.newWhiteboard')}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="max-h-80 w-64 overflow-y-auto">
        <DropdownMenuLabel>{st('sweep.weldflow.whiteboardListPage.inProject')}</DropdownMenuLabel>
        {projects.map((project) => (
          <DropdownMenuItem key={project.id} onSelect={() => router.push(withCreateIntent(`/weldflow/project/${project.id}/whiteboard`))}>
            <span className="truncate">{project.name}</span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * Whiteboards across every project the user can access: the WeldBoard boards
 * that belong to a project (old WeldFlow whiteboards not opened since included),
 * each opened in its project. Boards of no project live in WeldBoard.
 */
export default function WhiteboardPage() {
  const st = useTranslations();
  const router = useRouter();

  useBreadcrumbs([
    { label: st('sweep.weldflow.whiteboardListPage.projects'), href: '/weldflow' },
    { label: st('sweep.weldflow.whiteboardListPage.whiteboards') },
  ]);

  const boards = useBoardList({ projects: true });
  const projects = useProjects({ pageSize: 100 });

  const projectNames = useMemo(() => {
    const names = new Map<string, string>();
    for (const project of projects.data?.data ?? []) names.set(project.id, project.name);
    return names;
  }, [projects.data]);

  if (boards.isLoading) return <FlowWhiteboardsSkeleton />;

  if (boards.isError) {
    return (
      <div className="flex flex-col items-center justify-center gap-3 py-20 text-center" role="alert">
        <p className="text-sm text-muted-foreground">{st('sweep.weldflow.whiteboardListPage.loadFailed')}</p>
        <Button variant="outline" size="sm" onClick={() => void boards.refetch()}>
          {st('sweep.weldflow.whiteboardListPage.retry')}
        </Button>
      </div>
    );
  }

  const items = boards.data ?? [];
  const createButton = <NewWhiteboardButton projects={projects.data?.data ?? []} />;

  if (items.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center gap-2 py-20 text-center">
        <Presentation className="h-10 w-10 text-muted-foreground" aria-hidden="true" />
        <p className="text-lg font-medium">{st('sweep.weldflow.whiteboardListPage.emptyTitle')}</p>
        <p className="text-sm text-muted-foreground">{st('sweep.weldflow.whiteboardListPage.emptyDescription')}</p>
        {createButton}
      </div>
    );
  }

  return (
    <div className="mx-auto w-full max-w-4xl p-4">
      <div className="mb-3 flex items-center justify-between gap-3">
        <h1 className="text-lg font-semibold">{st('sweep.weldflow.whiteboardListPage.allProjects')}</h1>
        {createButton}
      </div>
      <ul className="divide-y rounded-md border">
        {items.map((board) => {
          const projectName = board.projectId ? projectNames.get(board.projectId) : undefined;
          return (
            <li key={board.id}>
              <button
                type="button"
                disabled={!board.projectId}
                onClick={() => router.push(`/weldflow/project/${board.projectId}/whiteboard/${board.id}`)}
                className="flex w-full items-center gap-4 px-4 py-3 text-left hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-60"
              >
                <span className="min-w-0 flex-1 truncate text-sm font-medium">
                  {board.name || st('sweep.weldflow.whiteboardListPage.untitled')}
                </span>
                {projectName && (
                  <span className="hidden max-w-[220px] truncate text-sm text-muted-foreground sm:block">
                    {projectName}
                  </span>
                )}
                <span className="shrink-0 text-sm tabular-nums">{formatMediumDateNow(new Date(board.updatedAt).toISOString())}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
