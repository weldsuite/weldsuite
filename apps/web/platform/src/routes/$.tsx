import { createFileRoute, Link } from '@tanstack/react-router';
import { useI18n } from '@/lib/i18n/provider';
import { BreadcrumbHeader } from '@/components/breadcrumb-header';
import { ModuleContent } from '@/components/layout/module-content';
import { useMobileNavOptional } from '@/contexts/mobile-nav-context';
import { NotFoundSkeleton } from '@/app/skeletons';

export const Route = createFileRoute('/$')({
  component: NotFoundPage,
  pendingComponent: NotFoundSkeleton,
});

function NotFoundPage() {
  const { t } = useI18n();
  // Sign-in, setup and embedded paths have no app shell, so no sidebar for the header to open.
  const inShell = useMobileNavOptional() !== null;
  const message = (
    <div className="flex flex-1 flex-col items-center justify-center text-center">
      <p className="text-4xl font-bold">404</p>
      <h1 className="mt-2 text-muted-foreground">{t.common.notFound.title}</h1>
      <Link to="/" className="mt-4 inline-block text-primary underline">
        {t.common.notFound.goHome}
      </Link>
    </div>
  );

  if (!inShell) return <div className="flex min-h-screen flex-col">{message}</div>;

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden">
      <BreadcrumbHeader segments={[{ label: t.common.notFound.title }]} />
      <ModuleContent>{message}</ModuleContent>
    </div>
  );
}
