import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldbound/template-editor/page';
import '@/lib/breadcrumbs/types';

export const Route = createFileRoute('/weldbound/templates/$templateId')({
  staticData: { breadcrumb: { labelKey: 'templates', href: '/weldbound/templates' } },
  component: PageComponent,
});
