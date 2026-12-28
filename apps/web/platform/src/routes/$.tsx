import { createFileRoute, Link } from '@tanstack/react-router';
import { useI18n } from '@/lib/i18n/provider';
import { BreadcrumbHeader } from '@/components/breadcrumb-header';
import { ModuleContent } from '@/components/layout/module-content';
import { NotFoundSkeleton } from '@/app/skeletons';

export const Route = createFileRoute('/$')({
  component: NotFoundPage,
  pendingComponent: NotFoundSkeleton,
});

function NotFoundPage() {
  const { t } = useI18n();
  return (
    <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden">
      <BreadcrumbHeader segments={[{ label: t.common.notFound.title }]} />
      <ModuleContent>
        <div className="flex flex-1 flex-col items-center justify-center text-center">
          <p className="text-4xl font-bold">404</p>
          <h1 className="mt-2 text-muted-foreground">{t.common.notFound.title}</h1>
          <Link to="/" className="mt-4 inline-block text-primary underline">
            {t.common.notFound.goHome}
          </Link>
        </div>
      </ModuleContent>
    </div>
  );
}
