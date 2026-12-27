import { describe, it, expect, vi, afterEach } from 'vitest';
import { ApiError } from '@weldsuite/api-client/client';
import {
  emailSizeExceedsLimit,
  MAX_EMAIL_SIZE_BYTES,
  MailAttachmentUploadError,
  mailUploadFailureText,
  uploadMailAttachments,
} from './upload-attachments';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('emailSizeExceedsLimit', () => {
  it('allows a small body with no attachments', () => {
    expect(emailSizeExceedsLimit('hi', '<p>hi</p>', [])).toBe(false);
  });

  it('rejects when attachments push the payload over the 5 MB cap', () => {
    const huge = new File([new Uint8Array(MAX_EMAIL_SIZE_BYTES)], 'huge.bin');
    expect(emailSizeExceedsLimit('x', 'x', [huge])).toBe(true);
  });
});

describe('uploadMailAttachments', () => {
  it('presigns each file, PUTs it, and returns fileKey descriptors', async () => {
    const client = {
      post: vi.fn().mockResolvedValue({
        uploadUrl: 'https://mock-upload.test/put',
        uploadToken: 'tok',
        fileKey: 'workspaces/test/note.txt',
      }),
    };
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({ ok: true, status: 200 }),
    );

    const file = new File(['hello'], 'note.txt', { type: 'text/plain' });
    const result = await uploadMailAttachments(client, 'acc_1', [file]);

    expect(client.post).toHaveBeenCalledWith('/storage/generate-upload-url', {
      fileName: 'note.txt',
      contentType: 'text/plain',
      fileSize: 5,
      folder: 'mail-attachments',
      entityType: 'mail-attachment',
      entityId: 'acc_1',
      isPublic: false,
    });
    expect(fetch).toHaveBeenCalledWith('https://mock-upload.test/put', {
      method: 'PUT',
      body: file,
      headers: { 'Content-Type': 'text/plain' },
    });
    expect(result).toEqual([
      {
        filename: 'note.txt',
        contentType: 'text/plain',
        size: 5,
        fileKey: 'workspaces/test/note.txt',
      },
    ]);
  });

  it('throws MailAttachmentUploadError with the failing filename', async () => {
    const client = {
      post: vi.fn().mockRejectedValue(new Error('nope')),
    };
    const file = new File(['x'], 'broken.pdf', { type: 'application/pdf' });

    await expect(uploadMailAttachments(client, 'acc_1', [file])).rejects.toEqual(
      expect.objectContaining({
        name: 'MailAttachmentUploadError',
        filename: 'broken.pdf',
      }),
    );
    expect(MailAttachmentUploadError).toBeDefined();
  });

  it('tells a full storage from any other failure', async () => {
    const failure = async (reason: unknown) => {
      const client = { post: vi.fn().mockRejectedValue(reason) };
      const file = new File(['x'], 'broken.pdf', { type: 'application/pdf' });
      const error = await uploadMailAttachments(client, 'acc_1', [file]).catch((e: unknown) => e);
      return mailUploadFailureText(error, 'Failed to upload {filename}');
    };
    const full = { error: { code: 'STORAGE_FULL', message: 'The storage is full' } };
    expect(await failure(new ApiError('The storage is full', 402, full))).toBe('The storage is full');
    expect(await failure(new ApiError('No credits', 402, { error: { code: 'OTHER' } }))).toBe('Failed to upload broken.pdf');
    expect(await failure(new Error('nope'))).toBe('Failed to upload broken.pdf');
    expect(mailUploadFailureText(new Error('nope'), 'Failed to upload {filename}')).toBe('Failed to upload file');
  });

  it('uploads a file once, however often it is saved and sent', async () => {
    const client = { post: vi.fn().mockResolvedValue({ uploadUrl: 'https://mock-upload.test/put', uploadToken: 't', fileKey: 'k' }) };
    const put = vi.fn().mockResolvedValueOnce({ ok: false, status: 500 }).mockResolvedValue({ ok: true, status: 200 });
    vi.stubGlobal('fetch', put);
    const file = new File(['hello'], 'once.txt');
    await expect(uploadMailAttachments(client, 'acc_1', [file])).rejects.toBeInstanceOf(MailAttachmentUploadError);
    const [first] = await uploadMailAttachments(client, 'acc_1', [file]);
    const [second] = await uploadMailAttachments(client, 'acc_1', [file]);
    expect(second).toEqual(first);
    expect(put).toHaveBeenCalledTimes(2);
  });

  it('takes a file of a saved draft from storage', async () => {
    const client = { post: vi.fn() };
    const stored = { name: 'a.pdf', type: 'application/pdf', size: 3, fileKey: 'k' };
    expect(await uploadMailAttachments(client, 'acc_1', [stored])).toEqual([
      { filename: 'a.pdf', contentType: 'application/pdf', size: 3, fileKey: 'k' },
    ]);
    expect(client.post).not.toHaveBeenCalled();
  });
});
