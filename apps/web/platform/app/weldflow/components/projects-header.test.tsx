import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { I18nProvider } from '@weldsuite/i18n/provider';

const state = vi.hoisted(() => ({
  pathname: '/weldflow',
  crumbs: undefined as { label: string }[] | undefined,
  segments: [] as { label: string; href?: string }[],
}));
vi.mock('@/lib/router', () => ({ usePathname: () => state.pathname }));
vi.mock('@/components/breadcrumb-header', () => ({
  BreadcrumbHeader: ({ segments }: { segments: typeof state.segments }) => {
    state.segments = segments;
    return null;
  },
}));
vi.mock('@/lib/api/use-app-api', () => ({ useAppApi: () => ({ boards: { get: vi.fn() } }) }));
vi.mock('@/hooks/queries/use-projects-queries', () => ({
  useProject: (id: string) => ({ data: id ? { data: { name: 'Website Relaunch' } } : undefined }),
}));
vi.mock('@/hooks/queries/use-flow-agile-queries', () => ({
  useSprint: (_projectId: string, id: string) => ({ data: id ? { name: 'Sprint 4' } : undefined }),
}));
vi.mock('@/contexts/breadcrumb-context', () => ({ useCurrentBreadcrumbsMaybe: () => state.crumbs }));

import { ProjectsHeader } from './projects-header';

function labels(pathname: string) {
  state.pathname = pathname;
  render(
    <QueryClientProvider client={new QueryClient()}>
      <I18nProvider initialLanguage="en">
        <ProjectsHeader />
      </I18nProvider>
    </QueryClientProvider>,
  );
  return state.segments.map((segment) => segment.label);
}

beforeEach(() => {
  state.crumbs = undefined;
});

describe('ProjectsHeader', () => {
  it('names the start page and the project tabs as the menu and the tab bar do', () => {
    expect(labels('/weldflow')).toEqual(['WeldFlow', 'My Tasks']);
    expect(labels('/weldflow/projects')).toEqual(['WeldFlow', 'All Projects']);
    expect(labels('/weldflow/project/prj_1/table')).toEqual(['WeldFlow', 'Website Relaunch', 'Sheets']);
  });

  it('names a sprint instead of showing its id', () => {
    expect(labels('/weldflow/project/prj_1/sprints/spr_1/report')).toEqual(['WeldFlow', 'Website Relaunch', 'Sprints', 'Sprint 4', 'Report']);
  });

  it('takes the name of a sheet or document from its page, never its id', () => {
    expect(labels('/weldflow/project/prj_1/table/file_01HX3')).toEqual(['WeldFlow', 'Website Relaunch', 'Sheets', '...']);
    state.crumbs = [{ label: 'Sheets' }, { label: 'Budget 2027' }];
    expect(labels('/weldflow/project/prj_1/table/file_01HX3')).toEqual(['WeldFlow', 'Website Relaunch', 'Sheets', 'Budget 2027']);
  });

  it('writes an unknown page with a capital', () => {
    expect(labels('/weldflow/my-reviews')).toEqual(['WeldFlow', 'My reviews']);
  });
});
