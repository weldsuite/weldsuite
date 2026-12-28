import { useState } from 'react';
import { expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Label } from '@weldsuite/ui/components/label';
import { I18nProvider } from '@weldsuite/i18n/provider';
import { FileField } from './file-field';

function Receipt({ onPick }: Readonly<{ onPick: (file: File) => void }>) {
  const [name, setName] = useState<string | null>(null);
  return (
    <I18nProvider initialLanguage="en">
      <Label htmlFor="receipt">Receipt</Label>
      <FileField
        id="receipt"
        accept="application/pdf"
        fileName={name}
        onPick={(file) => {
          setName(file.name);
          onPick(file);
        }}
      />
    </I18nProvider>
  );
}

it('has a button and a file name in the words of the app, and takes the focus', async () => {
  const user = userEvent.setup();
  const onPick = vi.fn();
  render(<Receipt onPick={onPick} />);
  const input = screen.getByLabelText('Receipt');
  expect(screen.getByLabelText('Choose file')).toBe(input);
  expect(input).toHaveAccessibleDescription('No file chosen');
  await user.tab();
  expect(input).toHaveFocus();

  const file = new File(['x'], 'taxi.pdf', { type: 'application/pdf' });
  await user.upload(input, file);
  expect(input).toHaveAccessibleDescription('taxi.pdf');
  // The same file again still counts.
  await user.upload(input, file);
  expect(onPick).toHaveBeenCalledTimes(2);
});
