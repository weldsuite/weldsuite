import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldvpn/connect/page';

export const Route = createFileRoute('/preview/weldvpn/connect')({
  validateSearch: (search: Record<string, unknown>): { code?: string } => ({
    code: typeof search.code === 'string' ? search.code : undefined,
  }),
  component: PreviewConnectPage,
});

function PreviewConnectPage() {
  return <PageComponent initialCode={Route.useSearch().code} />;
}
