import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('@weldsuite/i18n/client', () => ({ useTranslations: () => (key: string) => key }));
vi.mock('@/hooks/use-custom-fields', () => ({
  useCustomFields: () => ({
    isLoading: false,
    data: [
      { id: 'cfd_1', entityType: 'employee', name: 'Badge', slug: 'badge', fieldType: 'text', required: false },
      { id: 'cfd_2', entityType: 'employee', name: 'Remote', slug: 'remote', fieldType: 'boolean', required: false },
      { id: 'cfd_3', entityType: 'employee', name: 'Start', slug: 'start', fieldType: 'date', required: false },
    ],
  }),
}));

import { CustomFieldsSidebarSection } from './custom-fields-sidebar-section';

describe('CustomFieldsSidebarSection', () => {
  it('lets the viewer edit a value and saves the full map', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(<CustomFieldsSidebarSection entityType="employee" values={{ badge: 'B-1' }} onSave={onSave} hideHeader />);

    await userEvent.click(screen.getByText('B-1'));
    const input = screen.getByDisplayValue('B-1');
    await userEvent.clear(input);
    await userEvent.type(input, 'B-2{Enter}');

    expect(onSave).toHaveBeenCalledWith({ badge: 'B-2' });
  });

  it('readOnly shows the values without an editor', async () => {
    const onSave = vi.fn();
    render(
      <CustomFieldsSidebarSection entityType="employee" values={{ badge: 'B-1', remote: true }} onSave={onSave} hideHeader readOnly />,
    );

    await userEvent.click(screen.getByText('B-1'));
    expect(screen.queryByDisplayValue('B-1')).not.toBeInTheDocument();
    expect(screen.getByRole('switch')).toBeDisabled();
    expect(onSave).not.toHaveBeenCalled();
  });

  it('leaving the field saves what was typed, once', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(<CustomFieldsSidebarSection entityType="employee" values={{ badge: 'B-1' }} onSave={onSave} hideHeader />);

    await userEvent.click(screen.getByText('B-1'));
    await userEvent.type(screen.getByDisplayValue('B-1'), '0');
    await userEvent.tab();

    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave).toHaveBeenCalledWith({ badge: 'B-10' });
  });

  it('Escape and leaving an unchanged field save nothing', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(<CustomFieldsSidebarSection entityType="employee" values={{ badge: 'B-1' }} onSave={onSave} hideHeader />);

    await userEvent.click(screen.getByText('B-1'));
    await userEvent.type(screen.getByDisplayValue('B-1'), '0{Escape}');
    await userEvent.click(screen.getByText('B-1'));
    await userEvent.tab();

    expect(onSave).not.toHaveBeenCalled();
  });

  it('keeps what was typed when saving fails', async () => {
    const onSave = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(undefined);
    render(<CustomFieldsSidebarSection entityType="employee" values={{ badge: 'B-1' }} onSave={onSave} hideHeader />);

    await userEvent.click(screen.getByText('B-1'));
    await userEvent.type(screen.getByDisplayValue('B-1'), '0{Enter}');
    await userEvent.type(await screen.findByDisplayValue('B-10'), '{Enter}');

    expect(onSave).toHaveBeenCalledTimes(2);
    expect(onSave).toHaveBeenLastCalledWith({ badge: 'B-10' });
  });

  it('a second edit does not undo the first one that is still being saved', async () => {
    const onSave = vi.fn(() => new Promise<void>(() => { /* never answers */ }));
    render(<CustomFieldsSidebarSection entityType="employee" values={{ badge: 'B-1' }} onSave={onSave} hideHeader />);

    await userEvent.click(screen.getByText('B-1'));
    await userEvent.type(screen.getByDisplayValue('B-1'), '0');
    await userEvent.click(screen.getByRole('switch'));

    expect(onSave).toHaveBeenLastCalledWith({ badge: 'B-10', remote: true });
  });

  it('opens a date on the stored day', async () => {
    render(
      <CustomFieldsSidebarSection entityType="employee" values={{ badge: 'x', start: '2026-12-20T00:00:00Z' }} onSave={vi.fn()} hideHeader />,
    );
    await userEvent.click(screen.getByText('Start'));
    expect(screen.getByDisplayValue('2026-12-20')).toBeInTheDocument();
  });
});
