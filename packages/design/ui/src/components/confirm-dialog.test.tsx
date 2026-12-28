import { render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ConfirmDialog } from './confirm-dialog';

const dialog = (error?: string | null) => (
  <ConfirmDialog open onOpenChange={vi.fn()} title="Delete it?" onConfirm={vi.fn()} error={error} />
);

describe('ConfirmDialog', () => {
  it('says why the last try failed, in the dialog itself', () => {
    const { rerender } = render(dialog());
    expect(screen.queryByRole('alert')).toBeNull();
    rerender(dialog('It is still in use.'));
    expect(within(screen.getByRole('dialog')).getByRole('alert').textContent).toContain('It is still in use.');
  });
});
