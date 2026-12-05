import { createFileRoute } from '@tanstack/react-router';
import { getLicencePage } from '@/app/licence/fn';
import { LicencePage } from '@/app/licence/view';

export const Route = createFileRoute('/_admin/licence')({
  loader: () => getLicencePage(),
  component: LicenceRoute,
});

function LicenceRoute() {
  return <LicencePage {...Route.useLoaderData()} />;
}
