/** A pipeline page: its own board per pipeline, and a retry when the pipeline could not be read. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useState } from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ApiError } from '@weldsuite/api-client';

const env = vi.hoisted(() => ({ id: 'pipe_1', query: {} as Record<string, unknown> }));
vi.mock('@/lib/router', () => ({ useParams: () => ({ id: env.id }) }));
vi.mock('@weldsuite/i18n/client', () => ({ useTranslations: () => (key: string) => key }));
vi.mock('@/hooks/queries/use-pipelines-queries', () => ({ usePipeline: () => env.query }));
vi.mock('@/app/weldcrm/skeletons', () => ({ CrmPipelineSkeleton: () => null }));
vi.mock('@/components/weldcrm/pipeline/server-pipeline-kanban', () => ({
  ServerPipelineKanban: () => {
    const [search, setSearch] = useState('');
    return <input aria-label="search" value={search} onChange={(e) => setSearch(e.target.value)} />;
  },
}));

import DynamicPipelinePage from './page';

const failed = (status: number) => {
  env.query = { isPending: false, error: new ApiError('x', status), refetch: vi.fn() };
};

beforeEach(() => {
  env.id = 'pipe_1';
  env.query = { data: { data: { id: 'pipe_1' } }, isPending: false, error: null };
});

describe('DynamicPipelinePage', () => {
  it('starts afresh on another pipeline', async () => {
    const { rerender } = render(<DynamicPipelinePage />);
    await userEvent.type(screen.getByLabelText('search'), 'acme');
    env.id = 'pipe_2';
    rerender(<DynamicPipelinePage />);
    expect(screen.getByLabelText('search')).toHaveValue('');
  });

  it('tells a missing pipeline from one that could not be read', async () => {
    failed(404);
    const { unmount } = render(<DynamicPipelinePage />);
    expect(screen.getByText('crm.sidebar.pipelineNotFound')).toBeInTheDocument();
    unmount();

    failed(503);
    render(<DynamicPipelinePage />);
    expect(screen.queryByText('crm.sidebar.pipelineNotFound')).toBeNull();
    await userEvent.click(screen.getByRole('button'));
    expect(env.query.refetch).toHaveBeenCalledOnce();
  });
});
