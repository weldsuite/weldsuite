import type { ReactNode } from 'react';
import { act, render, renderHook, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Toaster } from '@weldsuite/ui/components/sonner';
import { DRIVE_MAX_FILE_BYTES } from '@weldsuite/core-api-client/schemas/storage';
import type { UploadCallOptions } from '@/hooks/use-file-upload';
import { I18nProvider } from '@/lib/i18n/provider';
import { useDriveUpload } from './use-drive-upload';

const upload = vi.hoisted(() => ({
  uploadFile: vi.fn(),
  forgetUpload: vi.fn(),
  canResume: vi.fn(),
  createFile: vi.fn(),
  createFolder: vi.fn(),
}));
vi.mock('@/hooks/use-file-upload', () => ({ useFileUpload: () => upload }));
vi.mock('@/hooks/queries/use-drive-queries', () => ({
  useCreateDriveFile: () => ({ mutateAsync: upload.createFile }),
  useCreateDriveFolder: () => ({ mutateAsync: upload.createFolder }),
}));
vi.mock('@/lib/auth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/auth')>()),
  useAuth: () => ({ userId: 'me', orgId: 'org' }),
}));

const stored = { fileName: 'film.mp4', fileKey: 'k', fileSize: 3, mimeType: 'video/mp4', url: 'u' };
const film = () => new File(['abc'], 'film.mp4', { type: 'video/mp4' });

/** A file as a folder picker gives it. */
const inFolder = (path: string) => {
  const file = new File(['abc'], path.split('/').at(-1)!, { type: 'text/plain' });
  Object.defineProperty(file, 'webkitRelativePath', { value: path });
  return file;
};

function setup() {
  render(<Toaster />);
  const wrapper = ({ children }: { children: ReactNode }) => <I18nProvider initialLanguage="en">{children}</I18nProvider>;
  return renderHook(() => useDriveUpload('dfo_1'), { wrapper }).result.current;
}

describe('useDriveUpload', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    upload.uploadFile.mockResolvedValue(stored);
    upload.createFile.mockResolvedValue({});
    upload.canResume.mockReturnValue(false);
  });

  // Sonner takes a dismissed toast away 200 ms later, also when the test is
  // over: that has to happen before the file's DOM is gone.
  afterAll(() => new Promise((resolve) => { setTimeout(resolve, 300); }));

  it('puts the uploaded file in the open folder', async () => {
    const uploadFiles = setup();
    await act(() => uploadFiles([film()]));
    expect(upload.createFile).toHaveBeenCalledWith(expect.objectContaining({ fileKey: 'k', folderId: 'dfo_1', fileType: 'video' }));
    expect(upload.forgetUpload).toHaveBeenCalledTimes(1);
    expect(await screen.findByText('1 file uploaded')).toBeInTheDocument();
  });

  it('puts it in another folder when one is given', async () => {
    const uploadFiles = setup();
    await act(() => uploadFiles([film()], 'dfo_2'));
    expect(upload.createFile).toHaveBeenCalledWith(expect.objectContaining({ folderId: 'dfo_2' }));
  });

  it('makes the chosen folder and the folders in it, each once', async () => {
    upload.createFolder.mockImplementation(async ({ name }: { name: string }) => ({ data: { id: `new_${name}` } }));
    const uploadFiles = setup();
    await act(() => uploadFiles(['Work/readme.txt', 'Work/a/b/readme.txt', 'Work/a/readme.txt', 'Work/12:30/x.txt'].map(inFolder)));
    expect(upload.createFolder.mock.calls.map(([folder]) => folder)).toEqual([
      { name: 'Work', parentId: 'dfo_1' },
      { name: 'a', parentId: 'new_Work' },
      { name: 'b', parentId: 'new_a' },
      { name: '12_30', parentId: 'new_Work' },
    ]);
    expect(upload.createFile.mock.calls.map(([file]) => [file.originalName, file.folderId])).toEqual([
      ['readme.txt', 'new_Work'],
      ['readme.txt', 'new_b'],
      ['readme.txt', 'new_a'],
      ['x.txt', 'new_12_30'],
    ]);
  });

  it('leaves the files of a folder that could not be made, and says so once', async () => {
    upload.createFolder.mockRejectedValue(new Error('no'));
    const uploadFiles = setup();
    await act(() => uploadFiles([inFolder('Work/a.txt'), inFolder('Work/b.txt')]));
    expect(await screen.findAllByText("Couldn't create the folder. Try again.")).toHaveLength(1);
    expect(upload.uploadFile).not.toHaveBeenCalled();
    expect(upload.createFile).not.toHaveBeenCalled();
  });

  it('shows how far it is, waits for the connection and can be cancelled', async () => {
    let call: UploadCallOptions = {};
    let finish: (result: null) => void = () => undefined;
    upload.uploadFile.mockImplementation((_file: File, options: UploadCallOptions) => {
      call = options;
      return new Promise((resolve) => { finish = resolve; });
    });
    const uploadFiles = setup();
    let done: Promise<void> = Promise.resolve();
    act(() => { done = uploadFiles([film(), film()]); });
    act(() => call.onSent?.(0.426));
    const bar = await screen.findByRole('progressbar', { name: 'Upload progress of film.mp4' });
    await waitFor(() => expect(bar).toHaveAttribute('aria-valuenow', '42'));
    act(() => call.onWaiting?.(true));
    expect(await screen.findByText(/Connection lost/)).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(call.signal?.aborted).toBe(true);
    await act(async () => { finish(null); await done; });
    expect(upload.uploadFile).toHaveBeenCalledTimes(1);
    expect(upload.createFile).not.toHaveBeenCalled();
    expect(await screen.findByText('Upload cancelled')).toBeInTheDocument();
  });

  it('says how to go on with an upload that stopped halfway', async () => {
    upload.uploadFile.mockResolvedValue(null);
    upload.canResume.mockReturnValue(true);
    const uploadFiles = setup();
    await act(() => uploadFiles([film()]));
    expect(await screen.findByText(/Upload the same file again within 7 days/)).toBeInTheDocument();
  });

  it('says once that the storage is full, whatever number of files', async () => {
    upload.uploadFile.mockImplementation(async (_file: File, call: UploadCallOptions) => {
      call.onStorageFull?.('The storage is full');
      return null;
    });
    const uploadFiles = setup();
    await act(() => uploadFiles([film(), film()]));
    expect(await screen.findAllByText('The storage is full')).toHaveLength(1);
    expect(screen.queryByText(/Failed to upload/)).not.toBeInTheDocument();
    expect(upload.createFile).not.toHaveBeenCalled();
  });

  it('refuses a file over the limit before sending it', async () => {
    const huge = film();
    Object.defineProperty(huge, 'size', { value: DRIVE_MAX_FILE_BYTES + 1 });
    const uploadFiles = setup();
    await act(() => uploadFiles([huge]));
    expect(await screen.findByText('film.mp4 is too large. A file can be up to 10 GB.')).toBeInTheDocument();
    expect(upload.uploadFile).not.toHaveBeenCalled();
  });
});
