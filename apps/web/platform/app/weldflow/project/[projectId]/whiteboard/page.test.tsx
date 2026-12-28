import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { I18nProvider } from '@weldsuite/i18n/provider';

const toastError = vi.hoisted(() => vi.fn());
const access = vi.hoisted(() => ({ canWrite: false, isLoading: false }));
vi.mock('sonner', () => ({ toast: { error: toastError, success: vi.fn() } }));
vi.mock('@tanstack/react-router', async (original) => ({
  ...(await original<typeof import('@tanstack/react-router')>()),
  useSearch: () => ({ new: 1 }),
  useNavigate: () => vi.fn(),
}));
vi.mock('@/lib/router', () => ({ useRouter: () => ({ push: vi.fn() }), useParams: () => ({ projectId: 'prj_1' }) }));
vi.mock('@/contexts/breadcrumb-context', () => ({ useBreadcrumbs: vi.fn() }));
vi.mock('@/components/entity-list', () => ({ EntityList: () => null, EmptyStateIllustration: () => null }));
vi.mock('@/app/weldflow/contexts/project-permission-context', () => ({ useProjectPermissions: () => access }));
vi.mock('@/app/weldboard/store/use-board-store', () => ({
  useBoardList: () => ({ data: [] }),
  useBoardMutations: () => ({ create: {}, rename: {}, remove: {} }),
}));

import WhiteboardPage from './page';

function show() {
  render(<I18nProvider initialLanguage="en"><WhiteboardPage /></I18nProvider>);
}

beforeEach(() => {
  toastError.mockReset();
  access.canWrite = false;
  access.isLoading = false;
});

describe('project WhiteboardPage, opened to make a new whiteboard', () => {
  it('asks for the name when the user can write', () => {
    access.canWrite = true;
    show();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(toastError).not.toHaveBeenCalled();
  });

  it('tells someone who can only view the project why nothing opens', () => {
    show();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(toastError).toHaveBeenCalledWith(expect.stringContaining('only view this project'));
  });

  it('waits until the access is known', () => {
    access.isLoading = true;
    show();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(toastError).not.toHaveBeenCalled();
  });
});
