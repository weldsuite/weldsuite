import { createFileRoute } from '@tanstack/react-router';
import { z } from 'zod';
import PageComponent from '@/app/weldbooks/bills/add/page';
import { WeldbooksFormPageSkeleton } from '@/app/weldbooks/skeletons';

const addBillSearchSchema = z.object({
  fromDocument: z.string().optional(),
  /** The supplier the new bill starts with. */
  contactId: z.string().optional(),
});

export const Route = createFileRoute('/weldbooks/bills/add/')({
  component: PageComponent,
  validateSearch: addBillSearchSchema,
  pendingComponent: WeldbooksFormPageSkeleton,
});
