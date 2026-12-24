import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { uploadErrorMessage, useFileUpload } from './use-file-upload';

const storage = vi.hoisted(() => ({
  generateUploadUrl: vi.fn(async () => ({ success: true, uploadUrl: 'https://up.example/1', uploadToken: 'token', fileKey: 'key' })),
  confirmUpload: vi.fn(async () => ({ success: true, file: { id: 'fil_1' } })),
}));

vi.mock('@/lib/api/use-app-api', () => {
  const api = { storage };
  return { useAppApi: () => api };
});

afterEach(() => vi.unstubAllGlobals());

describe('useFileUpload', () => {
  /** Uploads `file`; the type it was announced with and the one it was sent with. */
  const upload = async (file: File) => {
    const setRequestHeader = vi.fn();
    vi.stubGlobal(
      'XMLHttpRequest',
      class {
        upload = { addEventListener: vi.fn() };
        status = 200;
        setRequestHeader = setRequestHeader;
        open = vi.fn();
        getResponseHeader = () => 'etag';
        private onLoad = () => {};
        addEventListener = (type: string, listener: () => void) => {
          if (type === 'load') this.onLoad = listener;
        };
        send = () => this.onLoad();
      },
    );
    const { result } = renderHook(() => useFileUpload());
    let uploaded: unknown;
    await act(async () => {
      uploaded = await result.current.uploadFile(file);
    });
    expect(uploaded).toEqual({ id: 'fil_1' });
    expect(storage.generateUploadUrl).toHaveBeenLastCalledWith(expect.objectContaining({ contentType: setRequestHeader.mock.calls[0][1] }));
    return setRequestHeader.mock.calls[0];
  };

  it('sends the type of the file', async () => {
    expect(await upload(new File(['x'], 'Offer.pdf', { type: 'application/pdf' }))).toEqual(['Content-Type', 'application/pdf']);
  });

  it('names a type for a file the browser knows no type for', async () => {
    expect(await upload(new File(['x'], 'Logo.sketch'))).toEqual(['Content-Type', 'application/octet-stream']);
  });
});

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
