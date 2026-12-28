import { ExternalLink, Pencil, RotateCcw } from 'lucide-react';
import { format as formatDate } from 'date-fns';
import { toast } from 'sonner';
import { useI18n } from '@/lib/i18n/provider';
import { usePermissions } from '@weldsuite/permissions/react';
import { Button } from '@weldsuite/ui/components/button';
import { Card, CardContent } from '@weldsuite/ui/components/card';
import type { SocialAccount, SocialPost } from '@weldsuite/app-api-client/domains/social';
import { SocialPlatformIcon } from '@/components/social/social-platform-icon';
import { usePublishSocialPost, useSocialAccounts, useSocialPosts } from '@/hooks/queries/use-social-queries';
import { isMediaUrl, toastError, wordsFor } from '../lib/feedback';

/** How it went at each account: a link to the post there, or what went wrong. */
function AccountResults({ post, accounts }: Readonly<{ post: SocialPost; accounts: SocialAccount[] }>) {
  const { t } = useI18n();
  const words = t.social.publishing;
  const results = (post.platformContent ?? []).filter((own) => own.status && own.status !== 'pending');
  if (results.length === 0) {
    return post.lastPublishError ? (
      <p className="text-sm text-destructive">{wordsFor(words.publishErrors, post.lastPublishError)}</p>
    ) : null;
  }
  return (
    <ul className="space-y-1">
      {results.map((own) => (
        <li key={own.accountId} className="flex flex-wrap items-center gap-x-2 text-sm">
          <SocialPlatformIcon platform={own.platform} colored className="h-4 w-4 shrink-0" />
          <span>
            {accounts.find((account) => account.id === own.accountId)?.name ??
              t.social.accounts.platforms[own.platform]}
          </span>
          {own.status === 'failed' && own.error && (
            <span className="text-destructive">{wordsFor(words.publishErrors, own.error)}</span>
          )}
          {own.publishedUrl && isMediaUrl(own.publishedUrl) && (
            <a
              href={own.publishedUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-primary hover:underline"
            >
              {words.viewPost}
              <ExternalLink className="h-3 w-3" aria-hidden />
            </a>
          )}
        </li>
      ))}
    </ul>
  );
}

/** The posts that failed, with what to do about it, and the last ones that went out. */
export function PublishOutcomes({ onEdit }: Readonly<{ onEdit: (post: SocialPost) => void }>) {
  const { t } = useI18n();
  const words = t.social.publishing;
  const { can } = usePermissions();
  const { data: accountsData } = useSocialAccounts();
  const { data: failedData } = useSocialPosts({ status: 'failed' });
  const { data: publishedData } = useSocialPosts({ status: 'published', limit: 10 });
  const publish = usePublishSocialPost();
  const accounts = accountsData?.data ?? [];
  const sections = [
    { title: words.needsAttention, posts: failedData?.data ?? [], failed: true },
    { title: words.recentlyPublished, posts: publishedData?.data ?? [], failed: false },
  ];

  const tryAgain = async (id: string) => {
    try {
      await publish.mutateAsync(id);
      toast.success(words.publishStarted);
    } catch (err) {
      toastError(words.publishFailed, err);
    }
  };

  return sections
    .filter((section) => section.posts.length > 0)
    .map((section) => (
      <section key={section.title} className="space-y-3">
        <h2 className="text-sm font-semibold text-muted-foreground">{section.title}</h2>
        {section.posts.map((post) => (
          <Card key={post.id} className="py-0">
            <CardContent className="space-y-2 p-4">
              <p className="line-clamp-2 text-sm">{post.content}</p>
              {post.publishedAt && (
                <p className="text-xs tabular-nums text-muted-foreground">
                  {formatDate(new Date(post.publishedAt), 'PPp')}
                </p>
              )}
              <AccountResults post={post} accounts={accounts} />
              {section.failed && can('posts:update') && (
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" disabled={publish.isPending} onClick={() => void tryAgain(post.id)}>
                    <RotateCcw className="h-4 w-4" />
                    {post.platformContent?.some((own) => own.status) ? words.tryAgain : words.publishNow}
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => onEdit(post)}>
                    <Pencil className="h-4 w-4" />
                    {t.social.actions.edit}
                  </Button>
                </div>
              )}
            </CardContent>
          </Card>
        ))}
      </section>
    ));
}
