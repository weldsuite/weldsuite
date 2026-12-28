import { CalendarClock, ShieldCheck } from 'lucide-react';
import { useSocialAccounts, useSocialPosts } from '@/hooks/queries/use-social-queries';
import { useI18n } from '@/lib/i18n/provider';
import { listWidget, shortDate, shortDateTime } from '../list-widget';

interface PostLike {
  id: string;
  title?: string | null;
  content?: string | null;
  scheduledAt?: string | null;
  createdAt?: string | null;
  targetAccountIds?: string[] | null;
}

/** A post's title, or the start of its text; and the accounts it goes to. */
function usePostRows() {
  const { t } = useI18n();
  const accounts = useSocialAccounts();
  const names = new Map((accounts.data?.data ?? []).map((a) => [a.id, a.name]));
  return (post: PostLike) => ({
    title: post.title || post.content?.slice(0, 80) || t.weldsuiteHome.cards.untitled,
    subtitle: (post.targetAccountIds ?? []).map((id) => names.get(id)).filter(Boolean).join(', ') || undefined,
  });
}

/** Scheduled posts, the next one first. Posts open in the composer, so a row opens the queue. */
export const weldsocialUpcomingWidget = listWidget({
  id: 'weldsocial-upcoming',
  module: 'weldsocial',
  icon: CalendarClock,
  emptyKind: 'social-upcoming',
  columns: (h) => ({ title: h.post, meta: h.scheduled }),
  useRows: (maxCount) => {
    const query = useSocialPosts({ status: 'scheduled', limit: 100 });
    const posts: PostLike[] = query.data?.data ?? [];
    const describe = usePostRows();
    const rows = [...posts]
      .sort((a, b) => (a.scheduledAt ?? '').localeCompare(b.scheduledAt ?? ''))
      .slice(0, maxCount)
      .map((p) => ({ id: p.id, ...describe(p), meta: shortDateTime(p.scheduledAt), href: '/social/queue' }));
    return { rows, isLoading: query.isLoading, isError: query.isError };
  },
});

/** Posts waiting for someone to approve them. */
export const weldsocialApprovalsWidget = listWidget({
  id: 'weldsocial-approvals',
  module: 'weldsocial',
  icon: ShieldCheck,
  emptyKind: 'social-approvals',
  columns: (h) => ({ title: h.post, meta: h.scheduled }),
  useRows: (maxCount) => {
    const query = useSocialPosts({ status: 'pending_approval', limit: maxCount });
    const posts: PostLike[] = query.data?.data ?? [];
    const describe = usePostRows();
    const rows = posts.slice(0, maxCount).map((p) => ({
      id: p.id,
      ...describe(p),
      meta: p.scheduledAt ? shortDateTime(p.scheduledAt) : shortDate(p.createdAt),
      href: '/social/approvals',
    }));
    return { rows, isLoading: query.isLoading, isError: query.isError };
  },
});
