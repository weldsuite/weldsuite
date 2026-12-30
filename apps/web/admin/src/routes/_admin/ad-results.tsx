import { createFileRoute } from '@tanstack/react-router';
import { getAdResultsPage } from '@/app/ad-results/fn';
import { AdResultsPage } from '@/app/ad-results/view';

export const Route = createFileRoute('/_admin/ad-results')({
  loader: () => getAdResultsPage(),
  component: AdResultsRoute,
});

function AdResultsRoute() {
  return <AdResultsPage {...Route.useLoaderData()} />;
}
