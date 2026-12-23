import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { en } from '@weldsuite/i18n/locales/en';
import { interpolate } from '@weldsuite/i18n/provider';

const mocks = vi.hoisted(() => ({ create: vi.fn() }));

vi.mock('@/lib/i18n/provider', () => ({
  useI18n: () => ({ language: 'en', t: en, format: interpolate, plural: () => '' }),
}));
vi.mock('@/hooks/queries/use-flow-approvals-queries', () => ({
  useCreateChangeRequest: () => ({ mutateAsync: mocks.create, isPending: false }),
  useUpdateChangeRequest: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));
vi.mock('@/hooks/queries/use-project-control-queries', () => ({ useProjectMilestones: () => ({ data: [] }) }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { ChangeDialog } from './change-dialog';

const copy = en.flowApprovals.changes.form;

describe('ChangeDialog', () => {
  beforeEach(() => {
    mocks.create.mockReset().mockResolvedValue({ data: { id: 'c1' } });
    render(<ChangeDialog projectId="p1" currency="EUR" change={null} open onOpenChange={vi.fn()} />);
  });

  it('sends the change in budgeted hours', async () => {
    const user = userEvent.setup();
    await user.type(screen.getByLabelText(copy.title), 'More testing');
    const hours = screen.getByLabelText(copy.hoursDelta);
    expect(hours).toHaveAccessibleDescription(copy.hoursHint);
    await user.type(hours, '40');
    await user.click(screen.getByRole('button', { name: copy.create }));
    await waitFor(() => expect(mocks.create).toHaveBeenCalled());
    expect(mocks.create).toHaveBeenCalledWith(expect.objectContaining({ projectId: 'p1', title: 'More testing', planChanges: { budgetedHoursDelta: 40 } }));
  });

  it('refuses hours that are not a number', async () => {
    const user = userEvent.setup();
    await user.type(screen.getByLabelText(copy.title), 'More testing');
    await user.type(screen.getByLabelText(copy.hoursDelta), 'a few');
    await user.click(screen.getByRole('button', { name: copy.create }));
    expect(await screen.findByText(copy.numberInvalid)).toBeInTheDocument();
    expect(screen.getByLabelText(copy.hoursDelta)).toBeInvalid();
    expect(mocks.create).not.toHaveBeenCalled();
  });
});
