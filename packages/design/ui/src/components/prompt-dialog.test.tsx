import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { PromptDialog } from './prompt-dialog';

afterEach(cleanup);

function show(onConfirm: () => Promise<void | false>) {
  const onOpenChange = vi.fn();
  render(<PromptDialog open onOpenChange={onOpenChange} title="New album" label="Name" confirmLabel="Save" onConfirm={onConfirm} />);
  return onOpenChange;
}

describe('PromptDialog', () => {
  it('closes once the value is saved', async () => {
    const onOpenChange = show(async () => undefined);
    await userEvent.type(screen.getByLabelText('Name'), 'Summer{Enter}');
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
  });

  it('stays open with the text in it when saving failed', async () => {
    const save = vi.fn(async () => false as const);
    const onOpenChange = show(save);
    await userEvent.type(screen.getByLabelText('Name'), 'Summer{Enter}');
    await waitFor(() => expect((screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement).disabled).toBe(false));
    expect(save).toHaveBeenCalledWith('Summer');
    expect(onOpenChange).not.toHaveBeenCalled();
    expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('Summer');
  });
});
