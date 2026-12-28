import type { ReactNode } from 'react';
import { BreadcrumbProvider, useCurrentBreadcrumbs } from '@/contexts/breadcrumb-context';
import { BreadcrumbHeader } from '@/components/breadcrumb-header';
import { ModuleContent } from '@/components/layout/module-content';

interface WeldCallLayoutClientProps {
  children: ReactNode;
}

export function WeldCallLayoutClient({ children }: Readonly<WeldCallLayoutClientProps>) {
  return (
    <BreadcrumbProvider defaultBreadcrumbs={[{ label: 'WeldCall', href: '/weldcall' }]}>
      <WeldCallInnerLayout>{children}</WeldCallInnerLayout>
    </BreadcrumbProvider>
  );
}

function WeldCallInnerLayout({ children }: Readonly<{ children: ReactNode }>) {
  const breadcrumbs = useCurrentBreadcrumbs();

  return (
    <div className="flex-1 flex flex-col min-h-0 h-full overflow-hidden">
      <BreadcrumbHeader segments={breadcrumbs} moduleKey="weldcall" />
      <ModuleContent>{children}</ModuleContent>
    </div>
  );
}
