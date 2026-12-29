import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { I18nProvider } from '@weldsuite/i18n/provider';

const state = vi.hoisted(() => ({ update: vi.fn() }));
vi.mock('@/app/weldflow/lib/api-client', () => ({
  projectsApi: {
    get: vi.fn(async () => ({ success: true, data: { id: 'p1', name: 'Portal', status: 'Active', endDate: '2026-12-22T00:00:00.000Z' } })),
    update: state.update,
  },
}));
vi.mock('@/lib/router', () => ({ useRouter: () => ({ replace: vi.fn() }) }));
vi.mock('@/hooks/use-custom-fields', () => ({ useCustomFields: () => ({ data: [] }) }));
vi.mock('@/components/custom-fields/custom-fields-sidebar-section', () => ({ CustomFieldsSidebarSection: () => null }));
vi.mock('@/app/weldflow/components/delete-project-dialog', () => ({ DeleteProjectDialog: () => null }));
vi.mock('./billing-section', () => ({ BillingSection: () => null }));
vi.mock('./budget-section', () => ({ BudgetSection: () => null }));
vi.mock('@weldsuite/ui/components/date-picker', () => ({
  DatePicker: ({ onDateChange }: { onDateChange: (date?: Date) => void }): ReactNode => (
    <button type="button" onClick={() => onDateChange(undefined)}>clear date</button>
  ),
}));

import { GeneralSection } from './general-section';

beforeEach(() => {
  state.update.mockReset().mockResolvedValue({ success: true });
});

describe('GeneralSection', () => {
  it('saves a cleared due date as null', async () => {
    render(<I18nProvider initialLanguage="en"><GeneralSection projectId="p1" isAdmin /></I18nProvider>);
    await userEvent.click(await screen.findByRole('button', { name: 'clear date' }));
    await waitFor(() => expect(state.update).toHaveBeenCalled(), { timeout: 2000 });
    expect(state.update.mock.calls[0][1]).toMatchObject({ endDate: null });
  });
});
