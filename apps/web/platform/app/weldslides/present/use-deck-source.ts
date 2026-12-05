import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import { useAuth } from '@/lib/auth';
import { SourceResolver } from '../files';

/**
 * Turns a deck's `drive:` sources into blob URLs for the slide renderer (the
 * files need the member's token). The returned `resolveSrc` changes identity
 * whenever a file has loaded, so the player redraws.
 */
export function useDeckSource(): (src: string) => string | null {
  const { getToken } = useAuth();
  const tokenRef = useRef(getToken);
  tokenRef.current = getToken;
  const resolver = useMemo(() => new SourceResolver(async () => (await tokenRef.current()) || null), []);
  useEffect(() => () => resolver.dispose(), [resolver]);
  const version = useSyncExternalStore(resolver.subscribe, resolver.getVersion, resolver.getVersion);
  // `version` is the reason the function is new.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => (src: string) => resolver.resolve(src), [resolver, version]);
}
