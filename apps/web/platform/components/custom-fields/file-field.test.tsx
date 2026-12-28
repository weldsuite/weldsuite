import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { I18nProvider } from '@weldsuite/i18n/provider';

const env = vi.hoisted(() => ({ upload: vi.fn(), uploading: false, error: vi.fn() }));
vi.mock('sonner', () => ({ toast: { error: env.error } }));
vi.mock('@/hooks/use-file-upload', () => ({
  useFileUpload: () => ({ uploadFile: env.upload, isUploading: env.uploading }),
}));

import { FileFieldControl } from './file-field';

const file = new File(['x'], 'manual.pdf', { type: 'application/pdf' });
const control = (props: Partial<Parameters<typeof FileFieldControl>[0]> = {}) => (
  <I18nProvider initialLanguage="en">
    <FileFieldControl label="Manual" value={null} onChange={vi.fn()} {...props} />
  </I18nProvider>
);

beforeEach(() => {
  env.upload.mockReset();
  env.error.mockReset();
  env.uploading = false;
});

describe('FileFieldControl', () => {
  it('stores the uploaded file with its name and address', async () => {
    env.upload.mockResolvedValue({
      id: 'file_1', fileName: 'manual.pdf', fileSize: 1, mimeType: 'application/pdf', fileKey: 'k', url: 'https://files.example/m',
    });
    const onChange = vi.fn();
    render(control({ onChange }));
    const input = screen.getByLabelText<HTMLInputElement>('Manual');
    const opened = vi.spyOn(input, 'click');
    await userEvent.click(screen.getByRole('button', { name: 'Attach file' }));
    expect(opened).toHaveBeenCalledOnce();

    await userEvent.upload(input, file);
    await waitFor(() =>
      expect(onChange).toHaveBeenCalledWith({
        id: 'file_1', name: 'manual.pdf', size: 1, mimeType: 'application/pdf', key: 'k', url: 'https://files.example/m',
      }),
    );
  });

  it('says so, and changes nothing, when the upload fails', async () => {
    env.upload.mockResolvedValue(null);
    const onChange = vi.fn();
    render(control({ onChange }));
    await userEvent.upload(screen.getByLabelText('Manual'), file);
    await waitFor(() => expect(env.error).toHaveBeenCalledWith(expect.stringContaining('manual.pdf')));
    expect(onChange).not.toHaveBeenCalled();
  });

  it('tells the form while a file is on its way', () => {
    const onUploadingChange = vi.fn();
    env.uploading = true;
    const { rerender } = render(control({ onUploadingChange }));
    expect(onUploadingChange).toHaveBeenLastCalledWith(true);
    expect(screen.getByRole('button')).toBeDisabled();
    env.uploading = false;
    rerender(control({ onUploadingChange }));
    expect(onUploadingChange).toHaveBeenLastCalledWith(false);
  });

  it('shows a file without a web address as its name only', () => {
    render(control({ value: { name: 'old.pdf' } }));
    expect(screen.getByText('old.pdf')).toBeInTheDocument();
    expect(screen.queryByRole('link')).toBeNull();
  });
});
