import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { FloatingSaveBar, FloatingSaveBarDock, FloatingSaveBarProvider } from './floating-save-bar';

afterEach(cleanup);

describe('FloatingSaveBar', () => {
  it('is not there without changes', () => {
    const { container } = render(<FloatingSaveBar dirty={false} onSave={vi.fn()} />);
    expect(container.innerHTML).toBe('');
  });

  it('says there are unsaved changes, and saves or puts them back', () => {
    const onSave = vi.fn();
    const onCancel = vi.fn();
    render(<FloatingSaveBar dirty onSave={onSave} onCancel={onCancel} />);
    expect(screen.getByText('You have unsaved changes.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('has no Cancel without onCancel, and takes its own text, labels and buttons', () => {
    render(
      <FloatingSaveBar dirty message="Two fields changed." saveLabel="Apply" className="max-w-xl">
        <button type="button">Reset</button>
      </FloatingSaveBar>,
    );
    expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull();
    expect(screen.getByText('Two fields changed.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Reset' })).toBeTruthy();
    const save = screen.getByRole('button', { name: 'Apply' });
    expect(save.getAttribute('type')).toBe('button');
    expect(save.closest('[data-slot="floating-save-bar"]')?.className).toContain('max-w-xl');
  });

  it('keeps Save and Cancel on one line beside the text', () => {
    render(<FloatingSaveBar dirty onSave={vi.fn()} onCancel={vi.fn()} />);
    const bar = screen.getByRole('button', { name: 'Save' }).closest('[data-slot="floating-save-bar"]');
    expect(bar?.className).not.toContain('flex-wrap');
  });

  it('stays up while a save runs, with both buttons waiting', () => {
    render(<FloatingSaveBar dirty={false} saving onSave={vi.fn()} onCancel={vi.fn()} cancelLabel="Discard" />);
    expect((screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: 'Discard' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('keeps Save off for a validation error', () => {
    render(<FloatingSaveBar dirty saveDisabled onSave={vi.fn()} />);
    expect((screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('submits a form by its id', () => {
    const onSubmit = vi.fn((event: { preventDefault: () => void }) => event.preventDefault());
    render(
      <>
        <form id="settings" onSubmit={onSubmit} />
        <FloatingSaveBar dirty formId="settings" />
      </>,
    );
    const save = screen.getByRole('button', { name: 'Save' });
    expect(save.getAttribute('type')).toBe('submit');
    expect(save.getAttribute('form')).toBe('settings');
    fireEvent.click(save);
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it('shows in the layout dock inside a provider', () => {
    render(
      <FloatingSaveBarProvider>
        <main>
          <FloatingSaveBar dirty onSave={vi.fn()} />
        </main>
        <FloatingSaveBarDock className="max-w-3xl" />
      </FloatingSaveBarProvider>,
    );
    const dock = document.querySelector('[data-slot="floating-save-bar-dock"]');
    expect(dock?.className).toContain('max-w-3xl');
    expect(dock?.querySelector('[data-slot="floating-save-bar"]')).toBeTruthy();
    expect(document.querySelector('main [data-slot="floating-save-bar"]')).toBeNull();
  });

  it('leaves the dock empty without changes', () => {
    render(
      <FloatingSaveBarProvider>
        <FloatingSaveBar dirty={false} onSave={vi.fn()} />
        <FloatingSaveBarDock />
      </FloatingSaveBarProvider>,
    );
    expect(document.querySelector('[data-slot="floating-save-bar-dock"]')?.childElementCount).toBe(0);
  });
});
