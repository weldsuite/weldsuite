import { createFileRoute } from '@tanstack/react-router';
import PageComponent from '@/app/weldbooks/vat/eu-kor/page';

export const Route = createFileRoute('/preview/weldbooks/vat/eu-kor/')({
  component: PageComponent,
});
