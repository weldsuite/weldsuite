
import { useSearchParams } from '@/lib/router';
import { KnowledgeClient } from "./knowledge-client";
import { useAllArticles, type KnowledgeArticle } from '@/hooks/queries/use-helpdesk-queries';

interface RawArticle {
  id: string;
  title: string;
  excerpt?: string;
  summary?: string;
  categoryName?: string;
  categoryId?: string;
  tags?: string[];
  authorName?: string;
  viewCount?: number;
  /** The hook's type says `Date`, but the API sends text. */
  updatedAt?: Date | string;
  status?: KnowledgeArticle['status'];
  visibility?: KnowledgeArticle['visibility'];
  helpfulCount?: number;
  notHelpfulCount?: number;
}

export default function KnowledgePage() {
  const searchParams = useSearchParams();
  const search = searchParams.get('search') || undefined;
  const status = searchParams.get('status') || undefined;

  // One row per article: language versions open from the article's editor. All of
  // them, as the tree searches and counts what it was given.
  const { data, isLoading, error, refetch } = useAllArticles({
    search,
    status,
    originals: '1',
  });

  // Map response to expected format
  const rawItems = data?.data || [];
  const items = rawItems.map((article: RawArticle) => ({
    id: article.id,
    title: article.title,
    excerpt: article.excerpt || article.summary || '',
    category: article.categoryName || '',
    categoryId: article.categoryId || undefined,
    tags: article.tags || [],
    author: article.authorName || '',
    views: article.viewCount || 0,
    lastUpdated: article.updatedAt ? new Date(article.updatedAt) : new Date(),
    status: article.status || 'draft',
    visibility: article.visibility || 'public',
    helpful: article.helpfulCount || 0,
    notHelpful: article.notHelpfulCount || 0,
  }));

  return (
    <KnowledgeClient
      items={items}
      isLoading={isLoading}
      error={data ? null : error}
      onRetry={() => void refetch()}
    />
  );
}
