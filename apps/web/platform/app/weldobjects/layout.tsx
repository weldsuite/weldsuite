import type { ReactNode } from 'react';
import { BreadcrumbProvider } from '@/contexts/breadcrumb-context';
import { AppHeader } from '@/components/layout/app-header';
import { ModuleContent } from '@/components/layout/module-content';

/** The header every module has, above a custom object's records; its pages set the trail. */
export default function CustomObjectsLayout({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <BreadcrumbProvider>
      <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden">
        <AppHeader />
        <ModuleContent className="overflow-auto">{children}</ModuleContent>
      </div>
    </BreadcrumbProvider>
  );
}
