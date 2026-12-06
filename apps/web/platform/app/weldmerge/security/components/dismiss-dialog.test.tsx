import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { en } from '@weldsuite/i18n/locales/en';
import { DismissDialog, endOfDayIso } from './dismiss-dialog';

vi.mock('@/lib/i18n/provider', async () => {
  const { en: english } = await import('@weldsuite/i18n/locales/en');
  return { useI18n: () => ({ t: english, language: 'en' }) };
});

const td = en.weldmerge.security.dismiss;
const tr = en.weldmerge.security;

describe('endOfDayIso', () => {
  it('is the last second of the picked day in UTC', () => {
    expect(endOfDayIso(new Date(2026, 11, 24, 8, 30))).toBe('2026-12-24T23:59:59.000Z');
  });
});

describe('DismissDialog', () => {
  it('titles a single finding and a selection', () => {
    const { rerender } = render(<DismissDialog kinds={['dependency']} open onOpenChange={vi.fn()} onSubmit={vi.fn()} />);
    expect(screen.getByText(td.title)).toBeTruthy();
    rerender(<DismissDialog kinds={['dependency']} open onOpenChange={vi.fn()} count={3} onSubmit={vi.fn()} />);
    expect(screen.getByText(td.titleBulk.replace('{count}', '3'))).toBeTruthy();
  });

  it('shows nothing while closed', () => {
    render(<DismissDialog kinds={['dependency']} open={false} onOpenChange={vi.fn()} onSubmit={vi.fn()} />);
    expect(screen.queryByText(td.title)).toBeNull();
  });

  it('asks for a reason when submitted without one', async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    render(<DismissDialog kinds={['dependency']} open onOpenChange={vi.fn()} onSubmit={onSubmit} />);
    fireEvent.click(screen.getByRole('button', { name: td.submit }));
    expect(await screen.findByText(td.resolutionRequired)).toBeTruthy();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('submits the reason with no note and no date as nulls, then closes', async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    const onOpenChange = vi.fn();
    render(<DismissDialog kinds={['dependency']} open onOpenChange={onOpenChange} defaultResolution="false_positive" onSubmit={onSubmit} />);
    expect(screen.getByText(tr.resolutionHint.false_positive)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: td.submit }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit).toHaveBeenCalledWith({ resolution: 'false_positive', note: null, dismissedUntil: null });
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
  });

  it('trims the note and sends the end of the picked day', async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    render(<DismissDialog kinds={['dependency']} open onOpenChange={vi.fn()} defaultResolution="accepted_risk" onSubmit={onSubmit} />);
    fireEvent.change(screen.getByPlaceholderText(td.notePlaceholder), { target: { value: '  waiting on the vendor  ' } });

    // Open the calendar and pick the first day that can be picked (tomorrow or later).
    fireEvent.click(screen.getByLabelText(td.until));
    const day = (await screen.findAllByRole('gridcell'))
      .map((cell) => cell.querySelector('button'))
      .find((button): button is HTMLButtonElement => button !== null && !button.disabled && button.hasAttribute('data-day'));
    expect(day).toBeTruthy();
    fireEvent.click(day as HTMLButtonElement);

    fireEvent.click(screen.getByRole('button', { name: td.submit }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    const [values] = onSubmit.mock.calls[0] as [{ resolution: string; note: string | null; dismissedUntil: string | null }];
    expect(values.resolution).toBe('accepted_risk');
    expect(values.note).toBe('waiting on the vendor');
    expect(values.dismissedUntil).toMatch(/T23:59:59.000Z$/);
    expect(Date.parse(values.dismissedUntil ?? '')).toBeGreaterThan(Date.now());
  });

  it('keeps the dialog open and the note when onSubmit rejects', async () => {
    const onSubmit = vi.fn().mockRejectedValue(new Error('refused'));
    const onOpenChange = vi.fn();
    render(<DismissDialog kinds={['dependency']} open onOpenChange={onOpenChange} defaultResolution="wont_fix" onSubmit={onSubmit} />);
    const note = screen.getByPlaceholderText(td.notePlaceholder) as HTMLTextAreaElement;
    fireEvent.change(note, { target: { value: 'later' } });
    fireEvent.click(screen.getByRole('button', { name: td.submit }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    await waitFor(() => expect((screen.getByRole('button', { name: td.submit }) as HTMLButtonElement).disabled).toBe(false));
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(note.value).toBe('later');
  });

  it('closes from cancel', () => {
    const onOpenChange = vi.fn();
    render(<DismissDialog kinds={['dependency']} open onOpenChange={onOpenChange} onSubmit={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: td.cancel }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("offers revoked only when every target is a secret", () => {
    const options = () => screen.getAllByRole("option").map((option) => option.textContent);
    const open = () => fireEvent.click(screen.getByRole("combobox"));

    const dependency = render(<DismissDialog open onOpenChange={vi.fn()} kinds={["dependency"]} onSubmit={vi.fn()} />);
    open();
    expect(options()).not.toContain(tr.resolution.revoked);
    expect(options()).toContain(tr.resolution.false_positive);
    dependency.unmount();

    const mixed = render(<DismissDialog open onOpenChange={vi.fn()} kinds={["secret", "code"]} onSubmit={vi.fn()} />);
    open();
    expect(options()).not.toContain(tr.resolution.revoked);
    mixed.unmount();

    render(<DismissDialog open onOpenChange={vi.fn()} kinds={["secret", "secret"]} onSubmit={vi.fn()} />);
    open();
    expect(options()).toContain(tr.resolution.revoked);
  });
});
