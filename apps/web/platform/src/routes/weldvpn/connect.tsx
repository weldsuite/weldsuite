import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldvpn/connect/page';
import { VpnConnectSkeleton } from '@/app/weldvpn/skeletons';

// WeldVPN on a computer opens this page with the code it shows.
export const Route = createFileRoute('/weldvpn/connect')({
  validateSearch: (search: Record<string, unknown>): { code?: string } => ({
    code: typeof search.code === 'string' ? search.code : undefined,
  }),
  component: ConnectPage,
  pendingComponent: VpnConnectSkeleton,
});

function ConnectPage() {
  const { code } = Route.useSearch();
  return <PageComponent key={code} initialCode={code} />;
}
