import { useSearch } from '@tanstack/react-router';
import { InvoiceForm } from '../components/invoice-form';

export default function AddInvoicePage() {
  // The contact panel's "New invoice" opens this page with that customer picked.
  const { contactId } = useSearch({ strict: false }) as { contactId?: string };
  return <InvoiceForm mode="add" initialContactId={contactId} />;
}
