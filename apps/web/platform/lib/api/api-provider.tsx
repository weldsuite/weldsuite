import { useEffect } from 'react';
import { useAuth } from '@/lib/auth';
import { setWeldbooksTokenGetter } from './weldbooks-client';
import { setAppApiTokenGetter } from './app-api-browser-client';
import { setProjectsApiTokenProvider } from '@/app/weldflow/lib/api-client';

/**
 * Wires the module-level API client singletons to the auth facade's `getToken`.
 *
 * The platform is a Vite SPA with no server context, so each singleton needs the
 * token pushed in from React instead. This component supplies no context of its
 * own; it exists purely for that wiring.
 *
 * (It previously also vended a `useApiClient()` hook over two api-worker
 * clients. Those are gone with the worker.)
 */
export function ApiClientProvider({ children }: Readonly<{ children: React.ReactNode }>) {
  const { getToken } = useAuth();

  // Route loaders that fire before this provider mounts use `getAuthToken()`
  // (`@/lib/auth`, waiting for the session to load); once it mounts, the
  // singletons use the session's own `getToken` instead.
  useEffect(() => {
    setWeldbooksTokenGetter(() => getToken());
    setAppApiTokenGetter(() => getToken());
    return () => {
      setWeldbooksTokenGetter(null);
      setAppApiTokenGetter(null);
    };
  }, [getToken]);

  // The WeldFlow api-client otherwise reads the token before the session has
  // loaded, which can briefly return null on first paint, blanking the project
  // sidebar and project-name header on a fresh load.
  useEffect(() => {
    setProjectsApiTokenProvider(() => getToken());
  }, [getToken]);

  return <>{children}</>;
}
