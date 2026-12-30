import { createFileRoute } from '@tanstack/react-router';
import '@/lib/breadcrumbs/types';
import { z } from 'zod';
import PageComponent from '@/app/weldbooks/invoices/say/page';
import { WeldbooksDocumentEditorSkeleton } from '@/app/weldbooks/skeletons';

const sayInvoiceSearchSchema = z.object({
  /** The draft the sentences are about, once there is one. */
  invoice: z.string().optional(),
});

export const Route = createFileRoute('/weldbooks/invoices/say/')({
  staticData: { breadcrumb: { labelKey: 'booksSentence' } },
  component: PageComponent,
  validateSearch: sayInvoiceSearchSchema,
  pendingComponent: WeldbooksDocumentEditorSkeleton,
});
