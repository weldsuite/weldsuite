import { useCallback } from 'react';
import { useNavigate, useRouter, type UseNavigateResult } from '@tanstack/react-router';
import { isNewTabClick, openInNewTab } from '@/lib/open-in-new-tab';

/**
 * `useNavigate()` for a list whose rows open a page: Cmd/Ctrl-click and the
 * middle button open that page in a new tab, as `useRouter().push` does.
 */
export function useRowNavigate(): UseNavigateResult<string> {
  const navigate = useNavigate();
  const router = useRouter();
  return useCallback<UseNavigateResult<string>>(
    (options) => {
      if (!isNewTabClick()) return navigate(options);
      openInNewTab(router.buildLocation(options as Parameters<typeof router.buildLocation>[0]).href);
      return Promise.resolve();
    },
    [navigate, router],
  );
}
