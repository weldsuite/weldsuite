import { Link, useParams } from '@tanstack/react-router';
import { Button } from '@weldsuite/ui/components/button';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { WeldbooksDocumentEditorSkeleton } from '@/app/weldbooks/skeletons';
import { useAccountingInvoice } from '@/hooks/queries/use-accounting-queries';
import { useI18n } from '@/lib/i18n/provider';
import { InvoiceForm } from '../../components/invoice-form';

export default function EditInvoicePage() {
  const { id } = useParams({ strict: false });
  const { t } = useI18n();
  const tf = t.accounting.invoiceForm;
  const { data, isLoading, refetch } = useAccountingInvoice(id!);

  if (isLoading) return <WeldbooksDocumentEditorSkeleton />;

  // Never the form without its invoice: it would look like an empty one, and saving it would make a new invoice.
  const invoice = data?.data;
  if (!invoice) {
    return (
      <div className="space-y-3 p-6 text-center">
        <ErrorState message={tf.loadFailed} onRetry={() => void refetch()} />
        <Button asChild variant="link">
          <Link to="/weldbooks/invoices">{tf.backToInvoices}</Link>
        </Button>
      </div>
    );
  }

  return <InvoiceForm mode="edit" invoice={invoice} />;
}
