import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ fetchDocumentHtml: vi.fn(), putDocumentHtml: vi.fn() }));
vi.mock('./api', () => api);

import { useHtmlDoc } from './use-html-doc';

beforeEach(() => {
  vi.resetAllMocks();
  api.putDocumentHtml.mockResolvedValue(undefined);
});
afterEach(() => vi.useRealTimers());

describe('useHtmlDoc', () => {
  it('never saves over a document that failed to load', async () => {
    api.fetchDocumentHtml.mockRejectedValue(new Error('503'));
    const { result, unmount } = renderHook(() => useHtmlDoc('fil_1'));
    await waitFor(() => expect(result.current.loadFailed).toBe(true));
    expect(result.current.html).toBeNull();

    vi.useFakeTimers();
    act(() => result.current.save('<p>One sentence</p>'));
    act(() => vi.advanceTimersByTime(5000));
    unmount();
    expect(api.putDocumentHtml).not.toHaveBeenCalled();
  });

  it('says so when the save on the way out fails, and asks before the tab closes', async () => {
    api.fetchDocumentHtml.mockResolvedValue('<p>All</p>');
    api.putDocumentHtml.mockRejectedValue(new Error('503'));
    const failed = vi.fn();
    const { result, unmount } = renderHook(() => useHtmlDoc('fil_1', failed));
    await waitFor(() => expect(result.current.html).toBe('<p>All</p>'));
    act(() => result.current.save('<p>All, and more</p>'));
    const event = new Event('beforeunload', { cancelable: true });
    act(() => void window.dispatchEvent(event));
    expect(event.defaultPrevented).toBe(true);
    await waitFor(() => expect(result.current.status).toBe('error'));
    unmount();
    await waitFor(() => expect(failed).toHaveBeenCalledTimes(1));
  });

  it('loads again on retry, and saves from then on', async () => {
    api.fetchDocumentHtml.mockRejectedValueOnce(new Error('503')).mockResolvedValue('<p>All of it</p>');
    const { result, unmount } = renderHook(() => useHtmlDoc('fil_1'));
    await waitFor(() => expect(result.current.loadFailed).toBe(true));
    act(() => result.current.retry());
    await waitFor(() => expect(result.current.html).toBe('<p>All of it</p>'));
    expect(result.current.loadFailed).toBe(false);

    act(() => result.current.save('<p>All of it, and more</p>'));
    unmount();
    expect(api.putDocumentHtml).toHaveBeenCalledWith('fil_1', '<p>All of it, and more</p>');
  });
});
