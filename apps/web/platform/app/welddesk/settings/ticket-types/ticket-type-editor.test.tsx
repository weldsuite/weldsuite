/**
 * The ticket type editor: it offers only settings something reads.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';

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
});
