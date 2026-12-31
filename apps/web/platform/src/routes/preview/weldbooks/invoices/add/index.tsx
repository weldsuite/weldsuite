import { createFileRoute } from '@tanstack/react-router';
import { z } from 'zod';
import PageComponent from '@/app/weldbooks/invoices/add/page';

export const Route = createFileRoute('/preview/weldbooks/invoices/add/')({
  validateSearch: z.object({ contactId: z.string().optional() }),
  component: PageComponent,
});
