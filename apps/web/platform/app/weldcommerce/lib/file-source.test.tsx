import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('@/lib/i18n/provider', async () => (await import('../test/setup')).i18nMock());

import { MAX_FILE_BYTES } from '../orders/from-text/model';
import { SourceInput } from './file-source';

function show(props: Partial<Parameters<typeof SourceInput>[0]> = {}) {
  const onSubmit = vi.fn();
  render(
    <SourceInput
      label="Words"
      placeholder=""
      submitLabel="Read"
      busyLabel="Reading"
      busy={false}
      accept="application/pdf"
      accepts={(file) => file.type === 'application/pdf'}
      error={null}
      onSubmit={onSubmit}
      {...props}
    />,
  );
  return onSubmit;
}
const choose = (file?: File) => fireEvent.change(screen.getByLabelText('Choose a file'), { target: { files: file ? [file] : [] } });
const pdf = () => new File(['order'], 'order.pdf', { type: 'application/pdf' });

describe('giving the assistant something to read', () => {
  it('refuses a file that is too large, and keeps the one chosen before', () => {
    show();
    choose(pdf());
    const big = pdf();
    Object.defineProperty(big, 'size', { value: MAX_FILE_BYTES + 1 });
    choose(big);
    expect(screen.getByRole('alert')).toHaveTextContent('This file is larger than 10 MB.');
    expect(screen.getByText('order.pdf')).toBeInTheDocument();
  });

  it('does nothing when the file dialog is closed without a choice', () => {
    show();
    choose();
    expect(screen.getByRole('button', { name: 'Read' })).toBeDisabled();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('takes a dropped file', async () => {
    const onSubmit = show();
    const file = pdf();
    fireEvent.drop(screen.getByText('Drop a PDF or photo here'), { dataTransfer: { files: [file], items: [{ kind: 'file', type: file.type, getAsFile: () => file }], types: ['Files'] } });
    await screen.findByText('order.pdf');
    await userEvent.click(screen.getByRole('button', { name: 'Read' }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith({ file: { name: 'order.pdf', mime: 'application/pdf', data: btoa('order') } }));
  });

  it('leaves out a file that is taken away again', async () => {
    const onSubmit = show();
    choose(pdf());
    await userEvent.click(screen.getByRole('button', { name: 'Remove the file' }));
    expect(screen.queryByText('order.pdf')).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Words'), { target: { value: ' 4 bowls ' } });
    await userEvent.click(screen.getByRole('button', { name: 'Read' }));
    expect(onSubmit).toHaveBeenCalledWith({ text: '4 bowls' });
  });

  it('says when the file cannot be read', async () => {
    const onSubmit = show();
    choose(pdf());
    const broken = vi.spyOn(FileReader.prototype, 'readAsDataURL').mockImplementation(function (this: FileReader) {
      this.onerror?.(new ProgressEvent('error') as ProgressEvent<FileReader>);
    });
    await userEvent.click(screen.getByRole('button', { name: 'Read' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('I could not read this.');
    expect(onSubmit).not.toHaveBeenCalled();
    broken.mockRestore();
  });

  it('cannot be sent twice, or empty', () => {
    const onSubmit = show({ busy: true, error: 'It failed.' });
    fireEvent.change(screen.getByLabelText('Words'), { target: { value: '4 bowls' } });
    expect(screen.getByRole('button', { name: 'Reading' })).toBeDisabled();
    expect(screen.getByRole('alert')).toHaveTextContent('It failed.');
    fireEvent.submit(screen.getByLabelText('Words').closest('form')!);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('is not sent with only spaces', () => {
    const onSubmit = show();
    fireEvent.change(screen.getByLabelText('Words'), { target: { value: '   ' } });
    fireEvent.submit(screen.getByLabelText('Words').closest('form')!);
    expect(onSubmit).not.toHaveBeenCalled();
  });
});
