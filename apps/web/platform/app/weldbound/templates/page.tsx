/**
 * WeldBound templates: the workspace's reusable email layouts as a grid of
 * cards. A card opens the block editor; its menu duplicates or deletes the
 * template. New templates start blank or from a starter.
 */

import { useState } from 'react';
import { Copy, LayoutTemplate, MoreHorizontal, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { useTranslations } from '@weldsuite/i18n/client';
import { useCan } from '@weldsuite/permissions/react';
import type { BoundTemplate } from '@weldsuite/app-api-client/schemas/bound';
import { Button } from '@weldsuite/ui/components/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@weldsuite/ui/components/card';
import { ConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@weldsuite/ui/components/dropdown-menu';
import { EmptyState } from '@weldsuite/ui/components/empty-state';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { PageLoader } from '@weldsuite/ui/components/page-loader';
import { SearchInput } from '@weldsuite/ui/components/search-input';
import { useBreadcrumbs } from '@/contexts/breadcrumb-context';
import { useCreateIntent } from '@/hooks/use-create-intent';
import { useCreateBoundTemplate, useBoundTemplates, useDeleteBoundTemplate } from '@/hooks/queries/use-bound-queries';
import { useReachFormat } from '@/lib/reach/format';
import { useRouter } from '@/lib/router';
import { countBlocks } from '../editor/document-ops';
import { CreateTemplateDialog } from './create-template-dialog';

export default function WeldBoundTemplatesPage() {
  const t = useTranslations();
  const router = useRouter();
  const format = useReachFormat();
  const canCreate = useCan('bound_templates:create');
  const canDelete = useCan('bound_templates:delete');
  useBreadcrumbs([{ label: t('weldbound.title'), href: '/weldbound' }, { label: t('weldbound.nav.templates') }]);

  const [search, setSearch] = useState('');
  const [creating, setCreating] = useState(false);
  const [deleting, setDeleting] = useState<BoundTemplate | null>(null);
  const query = useBoundTemplates({ search: search.trim() || undefined });
  const createTemplate = useCreateBoundTemplate();
  const deleteTemplate = useDeleteBoundTemplate();
  useCreateIntent(() => setCreating(true), { ready: canCreate });

  const open = (template: BoundTemplate) => router.push(`/weldbound/templates/${template.id}`);

  const duplicate = async (template: BoundTemplate) => {
    try {
      const res = await createTemplate.mutateAsync({
        name: t('weldbound.templates.copyName', { name: template.name }).slice(0, 255),
        description: template.description,
        document: template.document,
      });
      toast.success(t('weldbound.templates.duplicated'));
      open(res.data);
    } catch (error) {
      toast.error(error instanceof Error && error.message ? error.message : t('weldbound.templates.duplicateFailed'));
    }
  };

  const confirmDelete = async (template: BoundTemplate) => {
    try {
      await deleteTemplate.mutateAsync(template.id);
      toast.success(t('weldbound.templates.deleted', { name: template.name }));
    } catch (error) {
      toast.error(error instanceof Error && error.message ? error.message : t('weldbound.templates.deleteFailed'));
    } finally {
      setDeleting(null);
    }
  };

  const templates = query.data ?? [];
  const isFiltered = search.trim() !== '';

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-[1600px] space-y-6 p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <h1 className="text-2xl font-semibold">{t('weldbound.templates.title')}</h1>
            <p className="text-sm text-muted-foreground">{t('weldbound.templates.subtitle')}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <SearchInput
              className="w-56"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder={t('weldbound.templates.searchPlaceholder')}
              aria-label={t('weldbound.templates.searchPlaceholder')}
            />
            {canCreate && (
              <Button type="button" onClick={() => setCreating(true)}>
                <Plus aria-hidden />
                {t('weldbound.templates.new')}
              </Button>
            )}
          </div>
        </div>

        {query.isLoading ? (
          <PageLoader fullScreen={false} />
        ) : query.isError ? (
          <ErrorState message={t('weldbound.templates.loadFailed')} onRetry={() => void query.refetch()} />
        ) : templates.length === 0 ? (
          <EmptyState
            icon={LayoutTemplate}
            title={isFiltered ? t('weldbound.templates.noResultsTitle') : t('weldbound.templates.emptyTitle')}
            description={isFiltered ? t('weldbound.templates.noResultsDescription') : t('weldbound.templates.emptyDescription')}
            action={
              canCreate && !isFiltered ? (
                <Button type="button" onClick={() => setCreating(true)}>
                  <Plus aria-hidden />
                  {t('weldbound.templates.emptyAction')}
                </Button>
              ) : undefined
            }
          />
        ) : (
          <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
            {templates.map((template) => (
              <li key={template.id}>
                <Card className="relative h-full transition-colors hover:bg-accent/40">
                  <CardHeader className="pr-12">
                    <CardTitle className="truncate text-base">
                      {/* The title is the card's link: the whole card is clickable through its pseudo-element. */}
                      <button type="button" onClick={() => open(template)} className="truncate text-left outline-none after:absolute after:inset-0 focus-visible:after:ring-2 focus-visible:after:ring-ring">
                        {template.name}
                      </button>
                    </CardTitle>
                    <CardDescription className="line-clamp-2 min-h-8">{template.description || t('weldbound.templates.noDescription')}</CardDescription>
                  </CardHeader>
                  <CardContent className="flex items-center justify-between text-xs text-muted-foreground">
                    <span>{t('weldbound.templates.blocks', { count: countBlocks(template.document) })}</span>
                    <time dateTime={template.updatedAt} title={format.dateTime(template.updatedAt)}>
                      {t('weldbound.templates.updated', { when: format.relative(template.updatedAt) })}
                    </time>
                  </CardContent>
                  {(canCreate || canDelete) && (
                    <div className="absolute right-2 top-2 z-10">
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button type="button" variant="ghost" size="icon-sm" aria-label={t('weldbound.templates.actionsFor', { name: template.name })}>
                            <MoreHorizontal aria-hidden />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          {canCreate && (
                            <DropdownMenuItem onSelect={() => void duplicate(template)}>
                              <Copy aria-hidden />
                              {t('weldbound.templates.duplicate')}
                            </DropdownMenuItem>
                          )}
                          {canCreate && canDelete && <DropdownMenuSeparator />}
                          {canDelete && (
                            <DropdownMenuItem variant="destructive" onSelect={() => setDeleting(template)}>
                              <Trash2 aria-hidden />
                              {t('common.actions.delete')}
                            </DropdownMenuItem>
                          )}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </div>
                  )}
                </Card>
              </li>
            ))}
          </ul>
        )}
      </div>

      <CreateTemplateDialog open={creating} onOpenChange={setCreating} onCreated={(id) => { setCreating(false); router.push(`/weldbound/templates/${id}`); }} />
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(next) => !next && setDeleting(null)}
        variant="destructive"
        title={t('weldbound.templates.deleteTitle')}
        description={t('weldbound.templates.deleteDescription', { name: deleting?.name ?? '' })}
        confirmLabel={t('common.actions.delete')}
        onConfirm={() => (deleting ? confirmDelete(deleting) : undefined)}
      />
    </div>
  );
}
