
import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { useRouter } from '@/lib/router';
import {
  ChevronLeft,
  Globe,
  Lock,
  Tag,
  FolderOpen,
  Clock,
  UserCheck,
  Building2,
} from 'lucide-react';
import { DESK_ARTICLE_LANGUAGES } from '@weldsuite/app-api-client/schemas/desk-knowledge';
import { CompanyMultiPicker } from '@/app/welddesk/components/company-multi-picker';
import { ArticleLanguages, useLanguageName } from './article-languages';
import { Button } from '@weldsuite/ui/components/button';
import { Badge } from '@weldsuite/ui/components/badge';
import { Input } from '@weldsuite/ui/components/input';
import { toast } from 'sonner';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@weldsuite/ui/components/select';
import { cn } from '@/lib/utils';
import { useCreateArticle, useUpdateArticle, useHelpdeskFolders } from '@/hooks/queries/use-helpdesk-queries';
import { useI18n } from '@/lib/i18n/provider';
import { articleExcerpt, sanitizeArticleHtml } from '@/lib/sanitize-article-html';
import { UnsavedChangesGuard } from '@/components/shared/unsaved-changes-guard';
import { DocumentEditorPage } from '@/components/document-editor-page';
import { formatLocalized } from '@/lib/i18n/date-locale';

/**
 * Pair each string with a stable React key built from its text plus how many
 * times that text has already appeared (duplicates stay unique without using
 * the array position as the key).
 */
function keyByOccurrence(items: readonly string[]): { item: string; key: string; index: number }[] {
  const seen = new Map<string, number>();
  return items.map((item, index) => {
    const n = (seen.get(item) ?? 0) + 1;
    seen.set(item, n);
    return { item, key: `${item}#${n}`, index };
  });
}

interface FolderOption {
  id: string;
  name: string;
  path?: string | null;
  level?: number;
}

interface Article {
  id: string;
  title: string;
  content: string;
  excerpt: string;
  category: string;
  categoryId?: string | null;
  tags: string[];
  author: string;
  status: 'published' | 'draft' | 'archived' | 'review' | 'outdated';
  visibility: ArticleVisibilityValue;
  /** CRM company ids, for visibility `groups`. */
  audienceCompanyIds?: string[];
  /** The article's language; null = the help center's default. */
  locale?: string | null;
  /** Set on a language version: the original it translates. */
  translationOfId?: string | null;
  lastUpdated: Date;
}

export type ArticleVisibilityValue = 'public' | 'logged_in' | 'groups' | 'internal';

const DEFAULT_LOCALE = '_default';

interface ArticleEditorProps {
  article: Article;
}

/** The settings beside the text, as one string: what is compared to know whether they changed. */
function settingsKey(article: Article, folderId: string | null): string {
  const { title, tags, status, visibility, audienceCompanyIds, locale } = article;
  return JSON.stringify([title, tags, status, visibility, audienceCompanyIds ?? [], locale ?? null, folderId]);
}

export function ArticleEditor({ article: initialArticle }: Readonly<ArticleEditorProps>) {
  const { t } = useI18n();
  const audience = t.helpdesk.articleAudience;
  const languageName = useLanguageName();
  const router = useRouter();
  const [article, setArticle] = useState(initialArticle);
  const [isSaving, setIsSaving] = useState(false);
  const [selectedFolderId, setSelectedFolderId] = useState<string | null>(initialArticle.categoryId ?? null);
  const isNewArticle = article.id === 'new';

  const contentRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLDivElement>(null);

  // The stored body is untrusted (members, the external API, MCP and agents can all
  // write it) and is loaded into a contentEditable via innerHTML, where an
  // `<img onerror>` would run in this session. Everything the editor shows, and
  // therefore saves back, goes through the allowlist first.
  const safeInitialContent = useMemo(() => sanitizeArticleHtml(article.content), [article.content]);

  // Track current content for save
  const currentContentRef = useRef(safeInitialContent);
  const currentTitleRef = useRef(article.title);

  // What the server has, to tell whether there is anything to lose on leaving.
  const savedContentRef = useRef(safeInitialContent);
  const [contentChanged, setContentChanged] = useState(false);
  const [savedSettings, setSavedSettings] = useState(() => settingsKey(initialArticle, initialArticle.categoryId ?? null));
  const dirty = contentChanged || settingsKey(article, selectedFolderId) !== savedSettings;

  const createArticleMutation = useCreateArticle();
  const updateArticleMutation = useUpdateArticle();

  // Fetch folders via hook
  const { data: foldersData } = useHelpdeskFolders();
  const folders: FolderOption[] = (foldersData?.data || []) as FolderOption[];

  // The article's folder is keyed by categoryId (the canonical FK). Keep the
  // selector in sync once the article data is available.
  useEffect(() => {
    setSelectedFolderId(initialArticle.categoryId ?? null);
  }, [initialArticle.categoryId]);

  const handleContentChange = useCallback((html: string) => {
    currentContentRef.current = html;
    setContentChanged(html !== savedContentRef.current);
  }, []);

  const handleTitleChange = useCallback((text: string) => {
    currentTitleRef.current = text;
    setArticle(prev => ({ ...prev, title: text }));
  }, []);

  const handleSave = useCallback(() => {
    setIsSaving(true);

    try {
      const content = currentContentRef.current;
      const title = currentTitleRef.current || article.title;
      const excerpt = articleExcerpt(article.excerpt, content);

      const articleData = {
        title: title || t.helpdesk.sweep.untitled,
        content,
        excerpt,
        // `folderId` maps to the category_id FK server-side; null clears it.
        folderId: selectedFolderId,
        tags: article.tags,
        status: article.status,
        visibility: article.visibility,
        audienceCompanyIds: article.audienceCompanyIds ?? [],
        locale: article.locale ?? null,
      };

      const settings = settingsKey(article, selectedFolderId);

      const onSaveSuccess = (result: unknown) => {
        // Only what was sent is saved: text typed in the meantime is still to be saved.
        savedContentRef.current = content;
        setContentChanged(currentContentRef.current !== content);
        setSavedSettings(settings);
        toast.success(isNewArticle ? t.helpdesk.knowledgeEditor.articleCreated : t.helpdesk.knowledgeEditor.articleSaved);

        const response = result as { article?: { id: string; updatedAt?: string }; data?: { id: string; updatedAt?: string } } | undefined;
        const savedArticle = response?.article || response?.data;
        if (savedArticle) {
          setArticle(prev => ({
            ...prev,
            id: savedArticle.id,
            content,
            excerpt,
            lastUpdated: savedArticle.updatedAt ? new Date(savedArticle.updatedAt) : new Date(),
          }));

          if (isNewArticle) {
            setTimeout(() => {
              router.push(`/welddesk/help-center/articles/${savedArticle.id}`);
            }, 500);
          }
        }
      };
      const onSaveError = (error: unknown) => {
        toast.error(error instanceof Error ? error.message : t.helpdesk.knowledgeEditor.failedToSaveArticle);
      };
      const onSaveSettled = () => {
        setIsSaving(false);
      };

      if (isNewArticle) {
        createArticleMutation.mutate(articleData, { onSuccess: onSaveSuccess, onError: onSaveError, onSettled: onSaveSettled });
      } else {
        updateArticleMutation.mutate({ id: article.id, data: articleData }, { onSuccess: onSaveSuccess, onError: onSaveError, onSettled: onSaveSettled });
      }
      return;
    } catch (error) {
      toast.error(error instanceof Error ? (error as Error).message : t.helpdesk.knowledgeEditor.failedToSaveArticle);
      setIsSaving(false);
    }
  }, [article, selectedFolderId, isNewArticle, createArticleMutation, updateArticleMutation, router, t]);

  // Keyboard shortcut for save
  useEffect(() => {
    const handleKeyDown = (e: globalThis.KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 's') {
        e.preventDefault();
        handleSave();
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [handleSave]);

  const visibilityOptions: { value: ArticleVisibilityValue; label: string; hint: string; icon: typeof Globe }[] = [
    { value: 'public', label: audience.public, hint: audience.publicHint, icon: Globe },
    { value: 'logged_in', label: audience.loggedIn, hint: audience.loggedInHint, icon: UserCheck },
    { value: 'groups', label: audience.groups, hint: audience.groupsHint, icon: Building2 },
    { value: 'internal', label: audience.internal, hint: audience.internalHint, icon: Lock },
  ];

  // The stored locale stays selectable even when it is not one the editor offers.
  const languageOptions: string[] =
    article.locale && !(DESK_ARTICLE_LANGUAGES as readonly string[]).includes(article.locale)
      ? [...DESK_ARTICLE_LANGUAGES, article.locale]
      : [...DESK_ARTICLE_LANGUAGES];

  // ── Sidebar ──────────────────────────────────────────────────────────────

  const sidePanel = (
    <div className="p-4">
      <div className="flex items-center justify-between mb-4">
        <h3 className="font-semibold">{t.helpdesk.knowledgeEditor.articleSettings}</h3>
        <Badge className={cn(
          "text-xs font-medium rounded-sm border-transparent",
          article.status === 'draft' && 'bg-yellow-50 text-yellow-700 dark:bg-yellow-900/20 dark:text-yellow-400',
          article.status === 'published' && 'bg-green-50 text-green-700 dark:bg-green-900/20 dark:text-green-400',
          article.status === 'archived' && 'bg-gray-50 text-gray-700 dark:bg-gray-900/20 dark:text-gray-400',
          article.status === 'review' && 'bg-blue-50 text-blue-700 dark:bg-blue-900/20 dark:text-blue-400',
          article.status === 'outdated' && 'bg-orange-50 text-orange-700 dark:bg-orange-900/20 dark:text-orange-400',
        )}>
          {t.helpdesk.knowledge.statusLabels[article.status]}
        </Badge>
      </div>

      <div className="space-y-4">
        {/* Status */}
        <div>
          <label className="text-sm font-medium mb-2 block">{t.helpdesk.knowledgeEditor.status}</label>
          <Select
            value={article.status}
            onValueChange={(value: Article['status']) =>
              setArticle({ ...article, status: value })
            }
          >
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="draft">{t.helpdesk.knowledgeEditor.statusDraft}</SelectItem>
              <SelectItem value="review">{t.helpdesk.knowledgeEditor.statusInReview}</SelectItem>
              <SelectItem value="published">{t.helpdesk.knowledgeEditor.statusPublished}</SelectItem>
              <SelectItem value="outdated">{t.helpdesk.knowledgeEditor.statusOutdated}</SelectItem>
              <SelectItem value="archived">{t.helpdesk.knowledgeEditor.statusArchived}</SelectItem>
            </SelectContent>
          </Select>
        </div>

        {/* Visibility */}
        <div>
          <label className="text-sm font-medium mb-2 block">{t.helpdesk.knowledgeEditor.visibility}</label>
          <Select
            value={article.visibility}
            onValueChange={(value: Article['visibility']) =>
              setArticle({ ...article, visibility: value })
            }
          >
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {visibilityOptions.map(({ value, label, hint, icon: Icon }) => (
                <SelectItem key={value} value={value}>
                  <div className="flex items-center gap-2">
                    <Icon className="h-4 w-4" />
                    <span>{label}</span>
                    <span className="text-xs text-muted-foreground">{hint}</span>
                  </div>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {article.visibility === 'groups' && (
            <div className="mt-2 space-y-1.5" data-testid="article-audience-companies">
              <label className="text-xs font-medium text-muted-foreground block">{audience.companies}</label>
              <CompanyMultiPicker
                value={article.audienceCompanyIds ?? []}
                onChange={(ids) => setArticle((prev) => ({ ...prev, audienceCompanyIds: ids }))}
              />
              {(article.audienceCompanyIds ?? []).length === 0 && (
                <p className="text-xs text-amber-700 dark:text-amber-400">{audience.noCompaniesPicked}</p>
              )}
            </div>
          )}
        </div>

        {/* Language */}
        <div>
          <label className="text-sm font-medium mb-2 block">{audience.language}</label>
          <Select
            value={article.locale ?? DEFAULT_LOCALE}
            disabled={Boolean(article.translationOfId)}
            onValueChange={(value) =>
              setArticle((prev) => ({ ...prev, locale: value === DEFAULT_LOCALE ? null : value }))
            }
          >
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={DEFAULT_LOCALE}>{audience.defaultLanguage}</SelectItem>
              {languageOptions.map((locale) => (
                <SelectItem key={locale} value={locale}>
                  {languageName(locale)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        {/* Language versions */}
        <div>
          <label className="text-sm font-medium mb-2 block">{audience.translations}</label>
          <ArticleLanguages articleId={article.id} />
        </div>

        {/* Folder Selection */}
        <div>
          <label className="text-sm font-medium mb-2 block">{t.helpdesk.knowledgeEditor.folder}</label>
          <Select
            value={selectedFolderId || '_none'}
            onValueChange={(value) => {
              const actualValue = value === '_none' ? null : value;
              setSelectedFolderId(actualValue);
              const folder = folders.find(f => f.id === actualValue);
              if (folder) {
                setArticle(prev => ({ ...prev, category: folder.path || folder.name }));
              } else {
                setArticle(prev => ({ ...prev, category: '' }));
              }
            }}
          >
            <SelectTrigger>
              <div className="flex items-center gap-2">
                <FolderOpen className="h-4 w-4 text-muted-foreground" />
                <SelectValue placeholder={t.helpdesk.knowledgeEditor.selectFolder} />
              </div>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="_none">
                <span className="text-muted-foreground">{t.helpdesk.knowledgeEditor.noFolder}</span>
              </SelectItem>
              {folders.map((folder) => (
                <SelectItem key={folder.id} value={folder.id}>
                  <div className="flex items-center gap-2">
                    <FolderOpen className="h-4 w-4" />
                    <span style={{ paddingLeft: `${(folder.level || 0) * 12}px` }}>
                      {folder.name}
                    </span>
                  </div>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {folders.length === 0 && (
            <p className="text-xs text-muted-foreground mt-1">
              {t.helpdesk.knowledgeEditor.noFoldersAvailable}
            </p>
          )}
        </div>

        {/* Tags */}
        <div>
          <label className="text-sm font-medium mb-2 block">{t.helpdesk.knowledge.tags}</label>
          <div className="flex flex-wrap gap-2 mb-2">
            {keyByOccurrence(article.tags).map(({ item: tag, key, index }) => (
              <Badge
                key={key}
                variant="secondary"
                className="cursor-pointer"
                onClick={() =>
                  setArticle({
                    ...article,
                    tags: article.tags.filter((_, i) => i !== index),
                  })
                }
              >
                <Tag className="h-3 w-3 mr-1" />
                {tag}
              </Badge>
            ))}
          </div>
          <Input
            placeholder={t.helpdesk.knowledgeEditor.addTagPlaceholder}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && e.currentTarget.value) {
                e.preventDefault();
                setArticle({
                  ...article,
                  tags: [...article.tags, e.currentTarget.value],
                });
                e.currentTarget.value = '';
              }
            }}
          />
        </div>

        {/* Author */}
        <div>
          <label className="text-sm font-medium mb-2 block">{t.helpdesk.knowledge.author}</label>
          <Input value={article.author} disabled className="bg-muted" />
        </div>

        {/* Last edited */}
        <div>
          <label className="text-sm font-medium mb-2 block">{t.helpdesk.knowledgeEditor.lastEdited}</label>
          <div className="text-sm tabular-nums flex items-center gap-1.5">
            <Clock className="h-3.5 w-3.5 text-muted-foreground" />
            {formatLocalized(article.lastUpdated, 'MMM d, yyyy')}
          </div>
        </div>
      </div>
    </div>
  );

  // ── Toolbar content ──────────────────────────────────────────────────────

  const toolbarLeft = (
    <Button
        variant="outline"
        size="sm"
        className="h-8 w-8 p-0"
        onClick={() => router.push('/welddesk/help-center/articles')}
      >
        <ChevronLeft className="h-4 w-4" />
      </Button>
  );

  const toolbarRight = (
    <div className="flex items-center gap-2">
      {dirty && <span className="text-sm text-muted-foreground">{t.common.unsavedChanges.badge}</span>}
      <Button
        size="sm"
        onClick={handleSave}
        disabled={isSaving}
      >
        {isSaving ? t.helpdesk.knowledgeEditor.saving : t.helpdesk.actions.save}
      </Button>
    </div>
  );

  // ── Render ───────────────────────────────────────────────────────────────

  return (
    <>
      <UnsavedChangesGuard dirty={dirty} />

      {/* Loading Overlay */}
      {isSaving && (
        <div className="absolute inset-0 bg-background/80 backdrop-blur-sm z-50 flex items-center justify-center">
          <div className="bg-card p-6 rounded-lg shadow-lg flex flex-col items-center gap-3">
            <div className="h-8 w-8 border-4 border-primary border-t-transparent rounded-full animate-spin" />
            <p className="text-sm font-medium">
              {isNewArticle ? t.helpdesk.knowledgeEditor.creatingArticle : t.helpdesk.knowledgeEditor.savingChanges}
            </p>
          </div>
        </div>
      )}

      <DocumentEditorPage
        initialContent={safeInitialContent}
        initialTitle={article.title}
        editable={true}
        showCoverImage={false}
        contentPlaceholder={t.helpdesk.knowledgeEditor.contentPlaceholder}
        onContentChange={handleContentChange}
        onTitleChange={handleTitleChange}
        toolbarLeft={toolbarLeft}
        toolbarRight={toolbarRight}
        sidePanel={sidePanel}
        sidePanelLabel={t.helpdesk.knowledgeEditor.articleSettings}
        contentRef={contentRef}
        titleRef={titleRef}
      />
    </>
  );
}
