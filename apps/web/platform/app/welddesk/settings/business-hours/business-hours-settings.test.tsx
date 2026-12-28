import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { en } from '@weldsuite/i18n/locales/en';

const t = en.helpdesk.businessHours;
const m = vi.hoisted(() => ({ data: null as unknown, canUpdate: true, save: vi.fn() }));

vi.mock('@/lib/router', () => ({
  Link: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a>,
}));
vi.mock('@weldsuite/permissions/react', () => ({ useCan: () => m.canUpdate }));
vi.mock('@/hooks/queries/use-desk-business-hours-queries', () => ({
  useDeskBusinessHours: () => ({ data: m.data, isLoading: false, isError: false, refetch: vi.fn() }),
  useSaveDeskBusinessHours: () => ({ mutate: m.save, isPending: false }),
}));
vi.mock('../business-hours-fields', () => ({ BusinessHoursFields: () => null }));

import { BusinessHoursSettings } from './business-hours-settings';

beforeEach(() => {
  m.data = null;
  m.canUpdate = true;
  m.save.mockReset();
});

describe('BusinessHoursSettings', () => {
  it('claims no unsaved changes before anything is changed, but offers to save the hours shown', async () => {
    render(<BusinessHoursSettings />);
    expect(screen.queryByRole('button', { name: t.save })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: t.notSet.saveShown }));
    await waitFor(() => expect(m.save).toHaveBeenCalledTimes(1));
  });

  it('offers nothing to people who may not change them', () => {
    m.canUpdate = false;
    render(<BusinessHoursSettings />);
    expect(screen.getByText(t.notSet.title)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: t.notSet.saveShown })).not.toBeInTheDocument();
  });
});
