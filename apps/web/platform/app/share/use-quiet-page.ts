import { useEffect } from 'react';

/**
 * A public share page's title, kept out of search indexes and with its token
 * kept out of Referer headers: `/s/panel/<token>`, `/s/drive/<token>`.
 */
export function useQuietPage(title: string) {
  useEffect(() => {
    const previousTitle = document.title;
    document.title = title;
    const robots = document.createElement('meta');
    robots.name = 'robots';
    robots.content = 'noindex, nofollow';
    const referrer = document.createElement('meta');
    referrer.name = 'referrer';
    referrer.content = 'no-referrer';
    document.head.append(robots, referrer);
    return () => {
      document.title = previousTitle;
      robots.remove();
      referrer.remove();
    };
  }, [title]);
}
