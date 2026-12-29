import { createFileRoute } from '@tanstack/react-router';
import '@/lib/breadcrumbs/types';
import PageComponent from '@/app/weldbooks/vat/steps/page';
import { WeldbooksColumnPageSkeleton } from '@/app/weldbooks/skeletons';

export const Route = createFileRoute('/weldbooks/vat/$id/steps/')({
  staticData: { breadcrumb: { labelKey: 'booksVatSteps' } },
  component: VatStepsRoute,
  pendingComponent: WeldbooksColumnPageSkeleton,
});

function VatStepsRoute() {
  const { id } = Route.useParams();
  return <PageComponent id={id} />;
}
