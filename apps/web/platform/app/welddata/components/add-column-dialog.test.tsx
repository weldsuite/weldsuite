/** Phone finder column: there is no web search, and the dialog says so (TASK-417). */

import { describe, it, expect, vi, beforeAll } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import type { WelddataColumn } from '@weldsuite/app-api-client/schemas/welddata';

vi.mock('@weldsuite/i18n/client', () => ({ useTranslations: () => (key: string) => key }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/components/ai/ai-unavailable', () => ({ AiUnavailable: () => null }));

const updateColumn = vi.hoisted(() => vi.fn());
vi.mock('@/hooks/queries/use-welddata-queries', () => ({
  useCreateColumn: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useUpdateColumn: () => ({ mutateAsync: updateColumn, isPending: false }),
}));

import { AddColumnDialog } from './add-column-dialog';

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});

const column = {
  id: 'wdcol_1',
  name: 'Phone',
  type: 'phone_finder',
  config: { type: 'phone_finder', source: 'website', webSearchFallback: true },
} as unknown as WelddataColumn;

describe('AddColumnDialog phone finder', () => {
  it('offers no web search, and saving drops the old flag', async () => {
    render(<AddColumnDialog open onOpenChange={vi.fn()} listId="wdlist_1" column={column} />);
    expect(screen.getByText('welddata.enrich.phoneFinderNoWebSearch')).toBeInTheDocument();
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'welddata.enrich.save' }));
    await waitFor(() => expect(updateColumn).toHaveBeenCalled());
    expect(updateColumn.mock.calls[0][0].data.config).toEqual({ type: 'phone_finder', source: 'website' });
  });
});
