/**
 * The ticket type editor: it offers only settings something reads.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock('@/lib/i18n/provider', async () => {
  const { en } = await import('@weldsuite/i18n/locales/en');
  return { useI18n: () => ({ t: en }) };
});
vi.mock('@weldsuite/i18n/client', () => ({ useTranslations: () => (key: string) => key }));

import { TicketTypeEditor } from './ticket-type-editor';

afterEach(() => cleanup());

describe('the ticket type editor', () => {
  it('has no AI autofill switch, since there is no autofill to turn off', () => {
    render(<TicketTypeEditor open onOpenChange={vi.fn()} editingType={null} onSave={vi.fn()} />);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.queryByText(/autofill/i)).not.toBeInTheDocument();
  });

  it('has no States section, and leaves the states already saved alone', async () => {
    const saved = {
      id: 'ttyp_1',
      name: 'Bug report',
      fields: [],
      states: [{ groupKey: 'submitted', groupLabel: 'Submitted', customerGroupLabel: 'Submitted', states: [] }],
      sortOrder: 0,
      isActive: true,
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-01T00:00:00.000Z',
    };
    const onSave = vi.fn().mockResolvedValue(true);
    render(<TicketTypeEditor open onOpenChange={vi.fn()} editingType={saved} onSave={onSave} />);
    expect(screen.queryByRole('button', { name: /states/i })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /save|update/i }));
    await waitFor(() => expect(onSave).toHaveBeenCalled());
    // A PATCH without `states` keeps the stored ones.
    expect(onSave.mock.calls[0][0]).not.toHaveProperty('states');
  });
});
