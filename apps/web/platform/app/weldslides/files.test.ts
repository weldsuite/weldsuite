import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SourceResolver } from './files';

describe('SourceResolver', () => {
  const created: string[] = [];
  const original = { create: URL.createObjectURL, revoke: URL.revokeObjectURL };

  beforeEach(() => {
    let n = 0;
    URL.createObjectURL = () => {
      const url = `blob:test/${++n}`;
      created.push(url);
      return url;
    };
    URL.revokeObjectURL = () => {};
  });

  afterEach(() => {
    URL.createObjectURL = original.create;
    URL.revokeObjectURL = original.revoke;
    created.length = 0;
  });

  it('loads drive sources through the given fetcher and tells listeners', async () => {
    const fetchFile = vi.fn(async (id: string) => ({ bytes: new Uint8Array([1, 2, 3]), mime: id === 'fil_a' ? 'image/png' : 'image/jpeg' }));
    const resolver = new SourceResolver(async () => 'token', fetchFile);
    const changed = vi.fn();
    resolver.subscribe(changed);

    expect(resolver.resolve('drive:fil_a')).toBeNull();
    expect(resolver.resolve('drive:fil_a')).toBeNull();
    await vi.waitFor(() => expect(changed).toHaveBeenCalledTimes(1));

    expect(fetchFile).toHaveBeenCalledTimes(1);
    expect(fetchFile).toHaveBeenCalledWith('fil_a');
    expect(resolver.resolve('drive:fil_a')).toBe(created[0]);
    expect(resolver.getVersion()).toBe(1);
  });

  it('keeps a file that failed to load as missing, without asking again', async () => {
    const fetchFile = vi.fn(async () => null);
    const resolver = new SourceResolver(async () => null, fetchFile);
    const changed = vi.fn();
    resolver.subscribe(changed);

    resolver.resolve('drive:fil_gone');
    await vi.waitFor(() => expect(changed).toHaveBeenCalled());
    expect(resolver.resolve('drive:fil_gone')).toBeNull();
    expect(fetchFile).toHaveBeenCalledTimes(1);
  });

  it('passes https and inline image sources through as they are', () => {
    const resolver = new SourceResolver(async () => null, vi.fn());
    expect(resolver.resolve('https://example.com/a.png')).toBe('https://example.com/a.png');
    expect(resolver.resolve('data:image/png;base64,AAAA')).toBe('data:image/png;base64,AAAA');
    expect(resolver.resolve('javascript:alert(1)')).toBeNull();
  });
});
