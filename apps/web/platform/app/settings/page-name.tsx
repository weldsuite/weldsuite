import * as React from 'react';

interface PageName {
  pathname: string;
  name: string;
}

const PageNameContext = React.createContext<((page: PageName | null) => void) | null>(null);

/** The settings layout's side: the name the open page gave itself, and the provider for its pages. */
export function useSettingsPageNameState(pathname: string) {
  const [page, setPage] = React.useState<PageName | null>(null);
  return {
    // A name belongs to one path: the next page never shows the previous one's.
    pageLabels: page && page.pathname === pathname ? { [page.pathname]: page.name } : {},
    setPage,
  };
}

export const SettingsPageNameProvider = PageNameContext.Provider;

/**
 * Names the open settings page after the record it shows ("Admin" for a role),
 * in the breadcrumb and the browser tab, where the path only has its id.
 */
export function useSettingsPageName(pathname: string, name: string | null | undefined): void {
  const setPage = React.useContext(PageNameContext);
  React.useEffect(() => {
    if (!setPage || !name) return;
    setPage({ pathname, name });
    return () => setPage(null);
  }, [setPage, pathname, name]);
}
