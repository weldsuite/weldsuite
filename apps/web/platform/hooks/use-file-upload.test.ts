import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '@/lib/__tests__/blob-array-buffer';
import { ApiError } from '@weldsuite/api-client/client';
import { uploadErrorMessage, useFileUpload } from './use-file-upload';

const storage = vi.hoisted(() => ({
  generateUploadUrl: vi.fn(),
  confirmUpload: vi.fn(),
  uploadStatus: vi.fn(),
  cancelUpload: vi.fn(),
}));
vi.mock('@/lib/api/use-app-api', () => ({ useAppApi: () => ({ storage }) }));

describe('uploadErrorMessage', () => {
  it("reads the upload route's own reason", () => {
    expect(uploadErrorMessage({ responseText: '{"error":"Storage is not configured"}' })).toBe('Storage is not configured');
    expect(uploadErrorMessage({ responseText: '{"error":{"code":"PAYLOAD_TOO_LARGE","message":"File is too large"}}' })).toBe('File is too large');
  });

  it('has none for a body that names no reason', () => {
    expect(uploadErrorMessage({ responseText: '<html>Bad gateway</html>' })).toBeUndefined();
    expect(uploadErrorMessage({ responseText: '' })).toBeUndefined();
    expect(uploadErrorMessage({ responseText: '{"error":""}' })).toBeUndefined();
  });
});

describe('useFileUpload', () => {
  it('says when the storage of the workspace is full', async () => {
    const full = { error: { code: 'STORAGE_FULL', message: 'The storage is full' } };
    storage.generateUploadUrl.mockRejectedValueOnce(new ApiError('The storage is full', 402, full));
    const { result } = renderHook(() => useFileUpload());
    const onStorageFull = vi.fn();
    const uploaded = await act(() => result.current.uploadFile(new File(['x'], 'a.txt'), { onStorageFull }));
    expect(uploaded).toBeNull();
    expect(onStorageFull).toHaveBeenCalledExactlyOnceWith('The storage is full');
  });
});

describe('useFileUpload with resumeScope', () => {
  const MIB = 1024 * 1024;
  const confirmed = {
    success: true,
    file: { id: 'f', fileName: 'big.bin', fileKey: 'k', fileSize: 9 * MIB, mimeType: 'x', url: 'u', isPublic: false, bucket: 'private' },
  };
  const started = {
    success: true, uploadUrl: 'https://app.test/api/storage/upload/tok', uploadToken: 'tok', fileKey: 'k', bucket: 'private',
    chunkSize: 8 * MIB, expiresAt: Date.now() + 60_000,
  };
  const big = () => new File([new Uint8Array(9 * MIB)], 'big.bin', { lastModified: 1 });
  const sent: string[] = [];
  const headers: string[][] = [];
  let answer: () => number | null;

  /** Answers each PUT with `answer`; null is a request that is cut off. */
  class FakeXhr extends EventTarget {
    upload = new EventTarget();
    status = 0;
    responseText = '';
    private url = '';
    open(_method: string, url: string) { this.url = url; }
    setRequestHeader(name: string, value: string) { headers.push([name, value]); }
    getResponseHeader() { return null; }
    abort() { this.dispatchEvent(new Event('abort')); this.dispatchEvent(new Event('loadend')); }
    send() {
      queueMicrotask(() => {
        const status = answer();
        if (status === null) return;
        this.status = status;
        sent.push(this.url);
        this.dispatchEvent(new Event('load'));
        this.dispatchEvent(new Event('loadend'));
      });
    }
  }

  beforeEach(() => {
    localStorage.clear();
    sent.length = 0;
    headers.length = 0;
    answer = () => 204;
    vi.stubGlobal('XMLHttpRequest', FakeXhr);
    storage.generateUploadUrl.mockReset().mockResolvedValue(started);
    storage.confirmUpload.mockReset().mockResolvedValue(confirmed);
    storage.uploadStatus.mockReset();
    storage.cancelUpload.mockReset().mockResolvedValue(undefined);
  });
  afterEach(() => vi.unstubAllGlobals());

  const hook = () => renderHook(() => useFileUpload({ folder: 'drive', resumeScope: 'ws/me' })).result;

  it('sends a large file in pieces and remembers it until it is in use', async () => {
    const { current } = hook();
    const file = big();
    let uploaded: unknown;
    await act(async () => { uploaded = await current.uploadFile(file); });
    expect(uploaded).toEqual(confirmed.file);
    expect(storage.generateUploadUrl).toHaveBeenCalledWith(expect.objectContaining({ resumable: true, contentType: 'application/octet-stream' }));
    expect(sent).toEqual([`${started.uploadUrl}/parts/1`, `${started.uploadUrl}/parts/2`]);
    expect(current.canResume(file)).toBe(true);
    current.forgetUpload(file);
    expect(current.canResume(file)).toBe(false);
  });

  it('goes on with an unfinished upload of the same file', async () => {
    const { current } = hook();
    storage.confirmUpload.mockRejectedValueOnce(new ApiError('no', 403));
    await act(async () => { expect(await current.uploadFile(big())).toBeNull(); });
    sent.length = 0;
    storage.uploadStatus.mockResolvedValue({ fileSize: 9 * MIB, chunkSize: 8 * MIB, uploadedParts: [1], expiresAt: 0 });
    await act(async () => { expect(await current.uploadFile(big())).toEqual(confirmed.file); });
    expect(storage.generateUploadUrl).toHaveBeenCalledTimes(1);
    expect(sent).toEqual([`${started.uploadUrl}/parts/2`]);
  });

  it('starts over when the server forgot the upload', async () => {
    const { current } = hook();
    storage.confirmUpload.mockRejectedValueOnce(new ApiError('no', 403));
    await act(async () => { await current.uploadFile(big()); });
    storage.uploadStatus.mockRejectedValue(new ApiError('Invalid or expired upload token', 400));
    await act(async () => { expect(await current.uploadFile(big())).toEqual(confirmed.file); });
    expect(storage.generateUploadUrl).toHaveBeenCalledTimes(2);
  });

  it('sends what is missing when the server says the file is not whole', async () => {
    const { current } = hook();
    storage.confirmUpload.mockRejectedValueOnce(new ApiError('missing', 409));
    storage.uploadStatus.mockResolvedValue({ fileSize: 9 * MIB, chunkSize: 8 * MIB, uploadedParts: [2], expiresAt: 0 });
    await act(async () => { expect(await current.uploadFile(big())).toEqual(confirmed.file); });
    expect(sent.at(-1)).toBe(`${started.uploadUrl}/parts/1`);
    expect(sent).toHaveLength(3);
  });

  it('drops the upload when it is cancelled', async () => {
    const { current } = hook();
    const cancelling = new AbortController();
    answer = () => { cancelling.abort(); return null; };
    await act(async () => { expect(await current.uploadFile(big(), { signal: cancelling.signal })).toBeNull(); });
    expect(storage.cancelUpload).toHaveBeenCalledWith('tok');
    expect(current.canResume(big())).toBe(false);
  });

  it('sends a small file in one request', async () => {
    const { current } = hook();
    await act(async () => { await current.uploadFile(new File(['a'], 'a.txt')); });
    expect(storage.generateUploadUrl).toHaveBeenCalledWith(expect.not.objectContaining({ resumable: true }));
    expect(sent).toEqual([started.uploadUrl]);
  });

  it.each([
    ['sends the type of the file', new File(['x'], 'Offer.pdf', { type: 'application/pdf' }), 'application/pdf'],
    ['names a type for a file the browser knows no type for', new File(['x'], 'Logo.sketch'), 'application/octet-stream'],
  ])('%s', async (_name, file, contentType) => {
    const { current } = hook();
    await act(async () => { expect(await current.uploadFile(file)).toEqual(confirmed.file); });
    expect(storage.generateUploadUrl).toHaveBeenCalledWith(expect.objectContaining({ contentType }));
    expect(headers).toEqual([['Content-Type', contentType]]);
  });
});
