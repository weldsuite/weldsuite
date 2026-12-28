
import { useParams } from '@/lib/router';
import { useArticle } from '@/hooks/queries/use-helpdesk-queries';
import { useTranslations } from '@weldsuite/i18n/client';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { ArticleEditor } from "../article-editor";
import { DeskArticleEditorSkeleton } from '@/app/welddesk/skeletons';
import { useRedirectWhenMissing } from '@/hooks/use-redirect-when-missing';

export default function ArticleEditPage() {
  const t = useTranslations();
  const params = useParams();
  const id = params.id as string;

  const query = useArticle(id);
  const articleData = query.data?.data;

  // Only leave the page once the fetch has settled and the article is really
  // gone. On a reload or direct open the query is still pending (disabled, or
  // waiting for the persisted cache to restore), which must not read as "not found".
  const status = useRedirectWhenMissing(query, !!articleData, '/welddesk/help-center/articles');

  if (!articleData) {
    if (status === 'error') {
      return <ErrorState className="m-6" message={t('common.toast.failedToLoad')} onRetry={() => void query.refetch()} />;
    }
    return <DeskArticleEditorSkeleton />;
  }

  const article = {
    id: articleData.id,
    title: articleData.title,
    content: articleData.content,
    excerpt: articleData.excerpt || '',
    category: articleData.categoryName || '',
    categoryId: articleData.categoryId ?? null,
    tags: articleData.tags || [],
    author: articleData.authorName || t('sweep.welddesk.knowledge.unknownAuthor'),
    status: articleData.status,
    visibility: articleData.visibility,
    audienceCompanyIds: articleData.audienceCompanyIds ?? [],
    locale: articleData.locale ?? null,
    translationOfId: articleData.translationOfId ?? null,
    lastUpdated: articleData.updatedAt ? new Date(articleData.updatedAt) : new Date(),
  };

  // Keyed by id: moving between an article's language versions mounts a fresh editor.
  return <ArticleEditor key={article.id} article={article} />;
}
