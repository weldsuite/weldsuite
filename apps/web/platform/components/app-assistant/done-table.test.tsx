/** What was done without asking: per day, with a button only where it can be taken back. */
import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DoneTable, type DoneTableRow } from './done-table';

const labels = { what: 'What', why: 'Why', when: 'When', undo: 'Undo', undone: 'Undone', today: 'Today', yesterday: 'Yesterday', undoFor: 'Undo: {what}' };
const now = new Date(2026, 11, 30, 12, 0);
const row = (id: string, day: number, over: Partial<DoneTableRow> = {}): DoneTableRow => ({
  id, what: `Thing ${id}`, why: 'A rule', at: new Date(2026, 11, day, 9, 30).toISOString(), canUndo: true, undone: false, ...over,
});

describe('DoneTable', () => {
  it('groups the rows by the viewer\'s day', () => {
    render(<DoneTable rows={[row('1', 30), row('2', 30), row('3', 29), row('4', 5)]} labels={labels} locale="en" now={now} />);
    expect(screen.getAllByRole('region').map((region) => region.getAttribute('aria-label'))).toEqual(['Today', 'Yesterday', 'December 5']);
    const today = within(screen.getByRole('region', { name: 'Today' }));
    expect(today.getByText('Thing 1')).toBeInTheDocument();
    expect(today.getByText('Thing 2')).toBeInTheDocument();
    expect(today.getAllByText('09:30 AM')).toHaveLength(2);
  });

  it('takes back what can be, and says why the rest cannot', async () => {
    const onUndo = vi.fn();
    render(
      <DoneTable rows={[row('1', 30), row('2', 30, { undone: true }), row('3', 30, { canUndo: false, note: 'Parcels left' }), row('4', 30, { canUndo: false })]} labels={labels} locale="en" now={now} onUndo={onUndo} />,
    );
    expect(screen.getByText('Undone')).toBeInTheDocument();
    expect(screen.getByText('Parcels left')).toBeInTheDocument();
    expect(screen.getAllByRole('button')).toHaveLength(1);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Undo: Thing 1' }));
    expect(onUndo).toHaveBeenCalledWith('1');
  });

  it('waits with every button while one is taken back', () => {
    render(<DoneTable rows={[row('1', 30), row('2', 30)]} labels={labels} locale="en" now={now} onUndo={vi.fn()} busyId="1" />);
    screen.getAllByRole('button').forEach((button) => expect(button).toBeDisabled());
  });

  it('has no buttons without the permission', () => {
    render(<DoneTable rows={[row('1', 30)]} labels={labels} locale="en" now={now} />);
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });
});
