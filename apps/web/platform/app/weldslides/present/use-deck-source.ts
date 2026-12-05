import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import { useAuth } from '@/lib/auth';
import { SourceResolver, apiBytes } from '../files';

/**
 * Turns a deck's `drive:` sources into blob URLs for the slide renderer (the
 * files need the member's token). The returned `resolveSrc` changes identity
 * whenever a file has loaded, so the player redraws. `filePath` gives the API
 * path a file loads from when it is not WeldDrive's (a published deck's
 * media route); it is read when a file loads, so its identity may change.
 */
export function useDeckSource(filePath?: (fileId: string) => string): (src: string) => string | null {
  const { getToken } = useAuth();
  const tokenRef = useRef(getToken);
  tokenRef.current = getToken;
  const pathRef = useRef(filePath);
  pathRef.current = filePath;
  const custom = filePath !== undefined;
  const resolver = useMemo(() => {
    const token = async () => (await tokenRef.current()) || null;
    return new SourceResolver(token, custom ? (fileId) => apiBytes(pathRef.current?.(fileId) ?? '', token) : undefined);
  }, [custom]);
  useEffect(() => () => resolver.dispose(), [resolver]);
  const version = useSyncExternalStore(resolver.subscribe, resolver.getVersion, resolver.getVersion);
  // `version` is the reason the function is new.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => (src: string) => resolver.resolve(src), [resolver, version]);
}
