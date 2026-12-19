import { useParams } from '@tanstack/react-router';
import { WeldbooksDocumentEditorSkeleton } from '@/app/weldbooks/skeletons';
import { useAccountingInvoice } from '@/hooks/queries/use-accounting-queries';
import { InvoiceForm } from '../../components/invoice-form';

export default function EditInvoicePage() {
  const { id } = useParams({ strict: false });
  const { data, isLoading } = useAccountingInvoice(id!);

  if (isLoading) return <WeldbooksDocumentEditorSkeleton />;

  return <InvoiceForm mode="edit" invoice={data?.data} />;
}
