/**
 * The template editor: a name and the block editor. Saving is explicit (the
 * Save button or Ctrl/Cmd+S); leaving with unsaved edits asks first.
 */

import { useEffect, useMemo, useState } from 'react';
import { ChevronLeft, Save } from 'lucide-react';
import { toast } from 'sonner';
import { useTranslations } from '@weldsuite/i18n/client';
import { useCan } from '@weldsuite/permissions/react';
import type { BoundDocument } from '@weldsuite/app-api-client/schemas/bound';
import { Button } from '@weldsuite/ui/components/button';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { Input } from '@weldsuite/ui/components/input';
import { BoundTemplateEditorSkeleton } from '@/app/weldbound/skeletons';
import { useBreadcrumbs } from '@/contexts/breadcrumb-context';
import { useBoundTemplate, useUpdateBoundTemplate } from '@/hooks/queries/use-bound-queries';
import { useParams, useRouter } from '@/lib/router';
import { BlockEditor } from '../editor/block-editor';
import { documentsEqual, validateDocument } from '../editor/document-ops';
import { UnsavedChangesGuard } from '@/components/shared/unsaved-changes-guard';

export default function WeldBoundTemplateEditorPage() {
  const t = useTranslations();
  const router = useRouter();
  const { templateId } = useParams<{ templateId: string }>();
  const canUpdate = useCan('bound_templates:update');
  const query = useBoundTemplate(templateId);
  const update = useUpdateBoundTemplate();
  const template = query.data;

  const [name, setName] = useState('');
  const [doc, setDoc] = useState<BoundDocument | null>(null);

  // Load the draft once per template; later refetches must not overwrite what is being typed.
  const loadedId = doc && template ? template.id : null;
  useEffect(() => {
    if (template && loadedId !== template.id) {
      setName(template.name);
      setDoc(template.document);
    }
  }, [template, loadedId]);

  useBreadcrumbs([
    { label: t('weldbound.title'), href: '/weldbound' },
    { label: t('weldbound.nav.templates'), href: '/weldbound/templates' },
    { label: template?.name ?? t('weldbound.pages.templateEditor') },
  ]);

  const dirty = useMemo(
    () => Boolean(template && doc && (name.trim() !== template.name || !documentsEqual(doc, template.document))),
    [template, doc, name],
  );

  const save = async () => {
    if (!template || !doc || !canUpdate || update.isPending) return;
    if (!name.trim()) {
      toast.error(t('weldbound.templates.nameRequired'));
      return;
    }
    if (validateDocument(doc).length > 0) {
      toast.error(t('weldbound.editor.cannotSave'));
      return;
    }
    try {
      const sentDoc = doc;
      const res = await update.mutateAsync({ id: template.id, input: { name: name.trim(), document: doc } });
      // Take the server's version of the document unless more was typed while saving.
      setDoc((current) => (current && documentsEqual(current, sentDoc) ? res.data.document : current));
      toast.success(t('weldbound.templates.saved'));
    } catch (error) {
      toast.error(error instanceof Error && error.message ? error.message : t('weldbound.templates.saveFailed'));
    }
  };

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
        event.preventDefault();
        void save();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  if (query.isLoading || (template && !doc)) return <BoundTemplateEditorSkeleton />;
  if (query.isError || !template || !doc) {
    return (
      <div className="p-6">
        <ErrorState message={t('weldbound.templates.loadOneFailed')} onRetry={() => void query.refetch()} />
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <UnsavedChangesGuard dirty={dirty} />
      <div className="flex flex-wrap items-center gap-3 border-b px-4 py-3">
        <Button type="button" variant="outline" size="icon" aria-label={t('common.actions.back')} onClick={() => router.push('/weldbound/templates')}>
          <ChevronLeft aria-hidden />
        </Button>
        <div className="min-w-48 flex-1 sm:max-w-md">
          <Input value={name} maxLength={255} disabled={!canUpdate} aria-label={t('weldbound.templates.nameLabel')} onChange={(event) => setName(event.target.value)} />
        </div>
        <div className="ml-auto flex items-center gap-3">
          {dirty && <span className="text-sm text-muted-foreground">{t('common.unsavedChanges.badge')}</span>}
          {canUpdate && (
            <Button type="button" onClick={() => void save()} disabled={!dirty || update.isPending}>
              <Save aria-hidden />
              {update.isPending ? t('weldbound.editor.saving') : t('common.actions.save')}
            </Button>
          )}
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-4 lg:overflow-hidden">
        <BlockEditor document={doc} onChange={setDoc} readOnly={!canUpdate} className="lg:h-full" />
      </div>
    </div>
  );
}
