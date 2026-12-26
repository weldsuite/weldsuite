import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { LogoUpload } from './logo-upload';

const env = vi.hoisted(() => ({ post: vi.fn(), success: vi.fn(), error: vi.fn() }));
vi.mock('@weldsuite/i18n/client', () => ({
  useTranslations: () => (key: string) => key.replace('sweep.settings.business.logo.', ''),
}));
vi.mock('@/lib/api/use-app-api', () => ({ useAppApiClient: () => ({ getClient: async () => ({ post: env.post }) }) }));
vi.mock('sonner', () => ({ toast: { success: env.success, error: env.error } }));

const put = vi.fn();
const onLogoUploaded = vi.fn();
const onLogoRemoved = vi.fn();
const TICKET = { success: true, uploadUrl: 'https://files.test/put', uploadToken: 'tok', fileKey: 'key' };

function setup(props: Partial<Parameters<typeof LogoUpload>[0]> = {}) {
  const { container } = render(
    <LogoUpload
      currentLogoUrl={null}
      companyName="Acme"
      onLogoUploaded={onLogoUploaded}
      onLogoRemoved={onLogoRemoved}
      {...props}
    />,
  );
  const input = container.querySelector<HTMLInputElement>('input[type="file"]')!;
  return { input, choose: (file: File) => fireEvent.change(input, { target: { files: [file] } }) };
}

const png = () => new File(['x'], 'logo.png', { type: 'image/png' });

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal('fetch', put);
  vi.spyOn(console, 'error').mockImplementation(() => {});
  put.mockResolvedValue(new Response(null, { status: 200, headers: { ETag: 'etag-1' } }));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('LogoUpload', () => {
  it('speaks of a company logo, unless told what it is', () => {
    const { input } = setup();
    expect(screen.getByText('companyLogo')).toBeInTheDocument();
    expect(screen.getByText('uploadHint')).toBeInTheDocument();
    const open = vi.spyOn(input, 'click');
    fireEvent.click(screen.getByRole('button', { name: 'chooseFile' }));
    expect(open).toHaveBeenCalled();
  });

  it('takes its own label and hint, and removes the picture', () => {
    setup({ label: 'Picture', hint: 'Max 5MB', currentLogoUrl: 'https://cdn.test/old.png' });
    expect(screen.getByText('Picture')).toBeInTheDocument();
    expect(screen.getByText('Max 5MB')).toBeInTheDocument();
    expect(screen.queryByText('companyLogo')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'removeLogo' }));
    expect(onLogoRemoved).toHaveBeenCalled();
  });

  it('uploads the file and hands back its address', async () => {
    env.post.mockResolvedValueOnce(TICKET).mockResolvedValueOnce({ success: true, file: { url: 'https://cdn.test/new.png' } });
    const file = png();
    setup().choose(file);
    await waitFor(() => expect(onLogoUploaded).toHaveBeenCalledWith('https://cdn.test/new.png'));
    expect(put).toHaveBeenCalledWith(TICKET.uploadUrl, expect.objectContaining({ method: 'PUT', body: file }));
    expect(env.post).toHaveBeenLastCalledWith('/storage/confirm-upload', {
      uploadToken: 'tok',
      fileKey: 'key',
      etag: 'etag-1',
    });
    expect(env.success).toHaveBeenCalledWith('uploadedSuccessfully');
  });

  it('refuses other file types and files over 5MB before uploading', () => {
    const { choose } = setup();
    choose(new File(['x'], 'notes.pdf', { type: 'application/pdf' }));
    expect(env.error).toHaveBeenLastCalledWith('invalidFileType');
    const big = png();
    Object.defineProperty(big, 'size', { value: 5 * 1024 * 1024 + 1 });
    choose(big);
    expect(env.error).toHaveBeenLastCalledWith('fileTooLarge');
    expect(env.post).not.toHaveBeenCalled();
  });

  it.each([
    ['there is no upload address', () => env.post.mockResolvedValueOnce({ success: false }), 'failedToGetUploadUrl'],
    [
      'the file is not accepted',
      () => {
        env.post.mockResolvedValueOnce(TICKET);
        put.mockResolvedValueOnce(new Response(null, { status: 500 }));
      },
      'failedToUploadFile',
    ],
    [
      'the upload is not confirmed',
      () => env.post.mockResolvedValueOnce(TICKET).mockResolvedValueOnce({ success: false }),
      'failedToConfirmUpload',
    ],
    ['the failure has no message', () => env.post.mockRejectedValueOnce('down'), 'failedToUpload'],
  ])('says so when %s', async (_case, arrange, message) => {
    arrange();
    setup().choose(png());
    await waitFor(() => expect(env.error).toHaveBeenCalledWith(message));
    expect(onLogoUploaded).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.getByRole('button', { name: 'chooseFile' })).toBeEnabled());
  });
});
