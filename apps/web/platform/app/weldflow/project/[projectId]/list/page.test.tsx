import { expect, it, vi } from 'vitest';
import { render } from '@testing-library/react';

const Navigate = vi.hoisted(() => vi.fn(() => null));
vi.mock('@tanstack/react-router', () => ({ Navigate }));
vi.mock('@/lib/router', () => ({ useParams: () => ({ projectId: 'prj_1' }) }));

import ProjectListPage from './page';

it('sends the old address of the task list to the Tasks tab', () => {
  render(<ProjectListPage />);
  expect(Navigate).toHaveBeenCalledWith(
    { to: '/weldflow/project/$projectId/tasks', params: { projectId: 'prj_1' }, replace: true },
    undefined,
  );
});
