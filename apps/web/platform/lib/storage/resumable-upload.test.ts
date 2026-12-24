import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '@/lib/__tests__/blob-array-buffer';
import { ApiError } from '@weldsuite/api-client/client';
import {
  UploadGoneError,
  readUploadRecord,
  retrying,
  sendPieces,
  uploadRecordKey,
  uploadedPartsOf,
  writeUploadRecord,
  type SendPiece,
  type StartedUpload,
} from './resumable-upload';

const upload: StartedUpload = {
  uploadUrl: 'https://app.test/api/storage/upload/tok',
  uploadToken: 'tok',
  fileKey: 'workspaces/ws_1/drive/a.bin',
  chunkSize: 4,
  expiresAt: Date.now() + 60_000,
};
const wait = () => Promise.resolve();
const file = () => new File(['aaaabbbbcc'], 'a.bin', { lastModified: 5 });

/** A server that keeps what it is sent, and fails as often as `failures` says. */
function server(failures: (number | 'offline')[] = []) {
  const pieces = new Map<string, string>();
  const send = vi.fn<SendPiece>(async (url, bytes, { onProgress }) => {
    onProgress(bytes.byteLength);
    const failure = failures.shift();
    if (failure === 'offline') throw new Error('The connection was lost');
    if (failure) return failure;
    pieces.set(url.slice(upload.uploadUrl.length), new TextDecoder().decode(bytes));
    return 204;
  });
  return { pieces, send };
}

describe('sendPieces', () => {
  it('sends the pieces that did not arrive yet', async () => {
    const { pieces, send } = server();
    const progress: number[] = [];
    await sendPieces(file(), upload, [2], { sendPiece: send, onProgress: (sent) => progress.push(sent) });
    expect(Object.fromEntries(pieces)).toEqual({ '/parts/1': 'aaaa', '/parts/3': 'cc' });
    expect(progress[0]).toBe(4);
    expect(progress.at(-1)).toBe(10);
  });

  it('waits out a lost connection and a busy server, then goes on', async () => {
    const { pieces, send } = server(['offline', 503, 429]);
    const waiting: boolean[] = [];
    await sendPieces(file(), upload, [], { sendPiece: send, wait, onWaiting: (is) => waiting.push(is) });
    expect(pieces.size).toBe(3);
    expect(send).toHaveBeenCalledTimes(6);
    expect(waiting).toEqual([true, true, true, false]);
  });

  it('gives up on a server that keeps failing', async () => {
    const { send } = server(Array.from({ length: 50 }, () => 500));
    await expect(sendPieces(file(), upload, [], { sendPiece: send, wait })).rejects.toThrow('status 500');
    expect(send).toHaveBeenCalledTimes(21);
  });

  it('says so when the server no longer has the upload', async () => {
    const { send } = server([400]);
    await expect(sendPieces(file(), upload, [], { sendPiece: send, wait })).rejects.toBeInstanceOf(UploadGoneError);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('stops when another tab finished the upload', async () => {
    const { send } = server([409]);
    await sendPieces(file(), upload, [], { sendPiece: send, wait });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('does not wait for a file that can no longer be read', async () => {
    const { send } = server();
    const gone = file();
    gone.slice = () => ({ arrayBuffer: () => Promise.reject(new DOMException('', 'NotReadableError')) }) as unknown as Blob;
    await expect(sendPieces(gone, upload, [], { sendPiece: send, wait })).rejects.toThrow('no longer be read');
    expect(send).not.toHaveBeenCalled();
  });

  it('stops when it is cancelled', async () => {
    const cancelling = new AbortController();
    const send = vi.fn<SendPiece>(async () => {
      cancelling.abort();
      throw new Error('The upload was interrupted');
    });
    await expect(
      sendPieces(file(), upload, [], { sendPiece: send, wait, signal: cancelling.signal }),
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(send).toHaveBeenCalledTimes(1);
  });
});

describe('retrying', () => {
  it('goes on as soon as the browser is online again', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    const attempt = vi.fn<() => Promise<string>>().mockRejectedValueOnce(new Error('offline')).mockResolvedValue('ok');
    const result = retrying(attempt);
    await vi.waitFor(() => expect(attempt).toHaveBeenCalledTimes(1));
    await new Promise((resolve) => setTimeout(resolve, 0));
    globalThis.dispatchEvent(new Event('online'));
    await expect(result).resolves.toBe('ok');
    vi.restoreAllMocks();
  });
});

describe('uploadedPartsOf', () => {
  const status = { fileSize: 10, chunkSize: 4, uploadedParts: [1], expiresAt: 0 };

  it('answers the pieces that arrived', async () => {
    await expect(uploadedPartsOf(async () => status, file())).resolves.toEqual([1]);
  });

  it('starts over for a forgotten upload or another size', async () => {
    const unknown = () => Promise.reject(new ApiError('Invalid or expired upload token', 400));
    await expect(uploadedPartsOf(unknown, file())).rejects.toBeInstanceOf(UploadGoneError);
    await expect(uploadedPartsOf(async () => ({ ...status, fileSize: 11 }), file())).rejects.toBeInstanceOf(UploadGoneError);
  });
});

describe('upload records', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => localStorage.clear());

  it('finds the upload of the same file only', () => {
    const key = uploadRecordKey('ws/me', file());
    writeUploadRecord(key, upload);
    expect(readUploadRecord(uploadRecordKey('ws/me', file()))).toEqual(upload);
    expect(readUploadRecord(uploadRecordKey('ws/you', file()))).toBeNull();
    expect(readUploadRecord(uploadRecordKey('ws/me', new File(['aaaabbbbcc'], 'a.bin', { lastModified: 6 })))).toBeNull();
  });

  it('forgets uploads that expired', () => {
    localStorage.setItem('unrelated', 'kept');
    writeUploadRecord('weldsuite:upload:old', { ...upload, expiresAt: 100 }, 50);
    writeUploadRecord('weldsuite:upload:new', upload);
    expect(localStorage.getItem('weldsuite:upload:old')).toBeNull();
    expect(readUploadRecord('weldsuite:upload:new')).toEqual(upload);
    expect(localStorage.getItem('unrelated')).toBe('kept');
  });
});
