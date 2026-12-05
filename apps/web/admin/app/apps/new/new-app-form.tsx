'use client';

import { useRouter } from '@/lib/navigation';
import { useState, useTransition } from 'react';
import { toast } from 'sonner';
import { AppForm, emptyAppForm, type AppFormValues } from '@/components/app-form';
import { createApp } from '@/actions/apps';
import { adminCopy, fill } from '@/lib/i18n';

export function NewAppForm() {
  const router = useRouter();
  const t = adminCopy().appCatalog;
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  function handleSubmit(values: AppFormValues) {
    setError(null);
    startTransition(async () => {
      const result = await createApp({
        ...values,
        overview: values.overview.trim() || null,
        releasedAt: values.releasedAt ? new Date(values.releasedAt).toISOString() : null,
        websiteUrl: values.websiteUrl.trim() || null,
        documentationUrl: values.documentationUrl.trim() || null,
        contactUrl: values.contactUrl.trim() || null,
      });
      if (result.ok) {
        toast.success(fill(t.toasts.created, { name: result.data.name }));
        router.push(`/apps/${result.data.id}`);
      } else {
        setError(result.error);
      }
    });
  }

  return (
    <AppForm
      initial={emptyAppForm}
      submitLabel={t.create.submit}
      onSubmit={handleSubmit}
      onCancel={() => router.push('/apps')}
      isSubmitting={isPending}
      errorMessage={error}
    />
  );
}
