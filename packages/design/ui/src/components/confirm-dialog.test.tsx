import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { ConfirmDialog, useConfirmDialog } from './confirm-dialog';

function Harness({ onAnswer }: Readonly<{ onAnswer: (confirmed: boolean) => void }>) {
  const { confirm, confirmDialog } = useConfirmDialog();
  return (
    <>
      <button type="button" onClick={async () => onAnswer(await confirm({ title: 'Delete list?', confirmLabel: 'Delete' }))}>
        Ask
      </button>
      {confirmDialog}
    </>
  );
}

afterEach(cleanup);

describe('useConfirmDialog', () => {
  it.each([
    ['Delete', true],
    ['Cancel', false],
  ])('answers when %s is clicked, and closes', async (button, answer) => {
    const user = userEvent.setup();
    const onAnswer = vi.fn();
    render(<Harness onAnswer={onAnswer} />);

    await user.click(screen.getByRole('button', { name: 'Ask' }));
    expect(await screen.findByRole('dialog', { name: 'Delete list?' })).toBeTruthy();
    expect(onAnswer).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: button }));
    await waitFor(() => expect(onAnswer).toHaveBeenCalledWith(answer));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('takes closing with Escape as a no', async () => {
    const user = userEvent.setup();
    const onAnswer = vi.fn();
    render(<Harness onAnswer={onAnswer} />);

    await user.click(screen.getByRole('button', { name: 'Ask' }));
    await user.keyboard('{Escape}');
    await waitFor(() => expect(onAnswer).toHaveBeenCalledWith(false));
  });
});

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
