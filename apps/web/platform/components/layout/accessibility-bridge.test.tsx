import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { I18nProvider } from '@weldsuite/i18n/provider';
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@weldsuite/ui/components/dialog';
import { StatusDot } from '@weldsuite/ui/components/status-dot';
import { Dropzone, DropzoneEmptyState } from '@weldsuite/ui/components/dropzone';
import { DEFAULT_UI_LABELS, UI_LABEL_GROUPS } from '@weldsuite/ui/providers/ui-labels-provider';
import { en } from '@weldsuite/i18n/locales/en';
import { Input } from '@weldsuite/ui/components/input';
import { emitWorkspaceFormat, setWorkspaceFormat } from '@/lib/weldbooks/workspace-format';
import { AccessibilityBridge } from './accessibility-bridge';

afterEach(() => {
  cleanup();
  document.documentElement.lang = 'en';
});

function renderInDutch() {
  render(
    <I18nProvider initialLanguage="nl">
      <AccessibilityBridge>
        {/* Inside the dialog: a modal dialog hides everything outside it. */}
        <Dialog open>
          <DialogContent>
            <DialogTitle>Titel</DialogTitle>
            <DialogDescription>Omschrijving</DialogDescription>
            <StatusDot status="dnd" />
            <StatusDot status="online" decorative />
          </DialogContent>
        </Dialog>
      </AccessibilityBridge>
    </I18nProvider>,
  );
}

describe('AccessibilityBridge', () => {
  it('sets <html lang> to the active locale', async () => {
    renderInDutch();
    await waitFor(() => expect(document.documentElement.lang).toBe('nl'));
  });

  it('gives the shared ui components their translated labels', async () => {
    renderInDutch();
    // The Dutch bundle loads asynchronously and imports every namespace: allow
    // it more than findBy's default second on a busy machine.
    expect(await screen.findByRole('button', { name: 'Sluiten' }, { timeout: 5000 })).toBeTruthy();
    expect(screen.getByRole('img', { name: 'Niet storen' })).toBeTruthy();
    // A decorative dot is hidden, so only the one status image is named.
    expect(screen.getAllByRole('img')).toHaveLength(1);
  });

  it('formats library text in the active locale, plurals and lists included', async () => {
    render(
      <I18nProvider initialLanguage="nl">
        <AccessibilityBridge>
          <Dropzone
            accept={{ 'image/png': ['.png'], 'image/jpeg': ['.jpg'] }}
            maxSize={5 * 1024 * 1024}
            maxFiles={3}
          >
            <DropzoneEmptyState />
          </Dropzone>
        </AccessibilityBridge>
      </I18nProvider>,
    );
    expect(await screen.findByText('Upload een bestand', undefined, { timeout: 5000 })).toBeTruthy();
    expect(screen.getByText('Accepteert image/png en image/jpeg tot 5 MB, max. 3 bestanden')).toBeTruthy();
  });

  it("shows date fields in the user's date format, else in the app's language", () => {
    render(
      <I18nProvider initialLanguage="en">
        <AccessibilityBridge>
          <Input type="date" aria-label="Due" defaultValue="2027-01-26" />
        </AccessibilityBridge>
      </I18nProvider>,
    );
    const field = screen.getByLabelText<HTMLInputElement>('Due');
    expect(field.value).toBe('Jan 26, 2027');
    act(() => {
      setWorkspaceFormat({ dateFormat: 'DD/MM/YYYY' });
      emitWorkspaceFormat();
    });
    expect(field.value).toBe('26/01/2027');
    act(() => {
      setWorkspaceFormat({});
      emitWorkspaceFormat();
    });
  });
});

describe('uiLibrary locale namespace', () => {
  // The bridge hands each group over whole, so the English namespace must be
  // the library's own defaults, key for key.
  it.each(UI_LABEL_GROUPS)('en uiLibrary.%s matches the library defaults', (group) => {
    expect(en.uiLibrary[group]).toEqual(DEFAULT_UI_LABELS[group]);
  });
});
