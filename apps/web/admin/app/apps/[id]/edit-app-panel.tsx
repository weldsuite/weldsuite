'use client';

import { useRouter } from '@/lib/navigation';
import { useState, useTransition } from 'react';
import { Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@weldsuite/ui/components/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@weldsuite/ui/components/dialog';
import { AppForm, type AppFormValues } from '@/components/app-form';
import { PageHeading } from '@/components/shell/admin-shell';
import type { AppCatalogEntry } from '@/lib/apps-data';
import { updateApp, deleteApp } from '@/actions/apps';
import { adminCopy, fill } from '@/lib/i18n';

function entryToFormValues(app: AppCatalogEntry): AppFormValues {
  return {
    code: app.code,
    name: app.name,
    description: app.description,
    icon: app.icon,
    category: app.category,
    path: app.path,
    overview: app.overview ?? '',
    features: app.features ?? [],
    howItWorks: app.howItWorks ?? [],
    isActive: app.isActive,
    isPublished: app.isPublished,
    isBeta: app.isBeta,
    requiresApproval: app.requiresApproval,
    sortOrder: app.sortOrder,
    version: app.version ?? '1.0.0',
    provider: app.provider ?? 'WeldSuite',
    verified: app.verified ?? false,
    releasedAt: app.releasedAt ? app.releasedAt.slice(0, 10) : '',
    websiteUrl: app.websiteUrl ?? '',
    documentationUrl: app.documentationUrl ?? '',
    contactUrl: app.contactUrl ?? '',
  };
}

export function EditAppPanel({ app }: Readonly<{ app: AppCatalogEntry }>) {
  const router = useRouter();
  const copy = adminCopy();
  const t = copy.appCatalog;
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [showDelete, setShowDelete] = useState(false);
  const [isSaving, startSave] = useTransition();
  const [isDeleting, startDelete] = useTransition();

  function handleDelete() {
    startDelete(async () => {
      const result = await deleteApp(app.id);
      if (result.ok) {
        toast.success(fill(t.toasts.deleted, { name: app.name }));
        router.push('/apps');
      } else {
        toast.error(result.error);
        setShowDelete(false);
      }
    });
  }

  function handleSubmit(values: AppFormValues) {
    setSubmitError(null);
    startSave(async () => {
      const result = await updateApp(app.id, {
        name: values.name,
        description: values.description,
        icon: values.icon,
        category: values.category,
        path: values.path,
        overview: values.overview.trim() || null,
        features: values.features,
        howItWorks: values.howItWorks,
        isActive: values.isActive,
        isPublished: values.isPublished,
        isBeta: values.isBeta,
        requiresApproval: values.requiresApproval,
        sortOrder: values.sortOrder,
        version: values.version,
        provider: values.provider,
        verified: values.verified,
        releasedAt: values.releasedAt ? new Date(values.releasedAt).toISOString() : null,
        websiteUrl: values.websiteUrl.trim() || null,
        documentationUrl: values.documentationUrl.trim() || null,
        contactUrl: values.contactUrl.trim() || null,
      });
      if (result.ok) {
        toast.success(fill(t.toasts.updated, { name: result.data.name }));
        router.refresh();
      } else {
        setSubmitError(result.error);
      }
    });
  }

  return (
    <>
      <PageHeading
        title={t.edit.title}
        description={<span className="font-mono text-sm">{app.code}</span>}
        actions={
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setShowDelete(true)}
            disabled={isDeleting}
            className="border-destructive/40 text-destructive hover:bg-destructive/10 hover:text-destructive"
          >
            <Trash2 className="h-4 w-4" />
            {t.edit.deleteApp}
          </Button>
        }
      />

      <AppForm
        initial={entryToFormValues(app)}
        isEdit
        submitLabel={t.edit.save}
        onSubmit={handleSubmit}
        onCancel={() => router.push('/apps')}
        isSubmitting={isSaving}
        errorMessage={submitError}
      />

      <Dialog open={showDelete} onOpenChange={setShowDelete}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{fill(t.deleteDialog.title, { name: app.name })}</DialogTitle>
            <DialogDescription>{t.deleteDialog.description}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" disabled={isDeleting} onClick={() => setShowDelete(false)}>
              {copy.shared.cancel}
            </Button>
            <Button variant="destructive" disabled={isDeleting} onClick={handleDelete}>
              {isDeleting ? copy.shared.deleting : copy.shared.delete}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
