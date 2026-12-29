import { Link, getRouteApi } from '@tanstack/react-router';
import { useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { useCreateBill } from '@/hooks/queries/use-accounting-queries';
import { SourceDocumentViewer } from '@/components/accounting/source-document-viewer';
import { useInboxDocument } from '@/hooks/queries/use-weldbooks-receipts-queries';
import { BillForm, type BillPayload, type BillPrefill } from '../components/bill-form';
import { Button } from '@weldsuite/ui/components/button';
import { ArrowLeft, Sparkles } from 'lucide-react';
import { WeldbooksFormPageSkeleton } from '@/app/weldbooks/skeletons';
import { accountingApi } from '@/lib/api/domains/weldbooks';
import { useI18n } from '@/lib/i18n/provider';
import { useCurrentEntityCurrency } from '@/hooks/use-current-entity-currency';
import { useRouter } from '@/lib/router';

const routeApi = getRouteApi('/weldbooks/bills/add/');

export default function AddBillPage() {
  const router = useRouter();
  const createBill = useCreateBill();
  const search = routeApi.useSearch();
  const { t } = useI18n();
  const tb = t.accounting.billForm;
  const { entityCurrency } = useCurrentEntityCurrency();

  const fromDocument = search.fromDocument;

  const prefillQuery = useQuery({
    queryKey: ['accounting', 'bills', 'from-document', fromDocument],
    queryFn: () => accountingApi.getBillFromDocument(fromDocument!),
    enabled: !!fromDocument,
    // A document whose scan failed has nothing to pre-fill (400): open the
    // empty form at once; the bill is still linked to the document on save.
    retry: false,
  });

  // The original sits beside the form, so the pre-fill can be checked against it.
  const sourceDocument = useInboxDocument(fromDocument).data;
  const showOriginal = Boolean(fromDocument && sourceDocument?.fileKey);

  const handleSubmit = (data: BillPayload, allowLeave: () => void) => {
    const payload: Record<string, unknown> = { ...data };
    // The currency picked in the form wins; it starts as the document's, else the supplier's or the company's.
    const ocrCurrency = (prefillQuery.data?.data as BillPrefill | undefined)?.currency;
    const currency = data.currency || ocrCurrency || entityCurrency;
    if (currency) payload.currency = currency;
    if (fromDocument) payload.sourceDocumentId = fromDocument;
    createBill.mutate(payload, {
      onSuccess: (res) => {
        allowLeave();
        toast.success(tb.billCreated);
        // Back to the list with the new bill open in its side panel, like a new invoice.
        const createdId = res?.data?.id;
        router.push(createdId ? `/weldbooks/bills?stack=bill:${createdId}` : '/weldbooks/bills');
      },
      onError: (err) => {
        toast.error(tb.saveFailed, { description: err instanceof Error ? err.message : undefined });
      },
    });
  };

  if (fromDocument && prefillQuery.isLoading) return <WeldbooksFormPageSkeleton />;

  const prefill = prefillQuery.data?.data as BillPrefill | undefined;
  const confidence: number | undefined = prefill?.confidence?.overall;

  return (
    <div className="p-6 space-y-6">
      <div className="flex items-center gap-4">
        <Button asChild variant="ghost" size="icon">
          <Link to="/weldbooks/bills" aria-label={tb.backToBills}>
            <ArrowLeft className="h-4 w-4" />
          </Link>
        </Button>
        <h1 className="text-2xl font-semibold">{tb.newBill}</h1>
      </div>

      {prefill && (
        <div className="flex items-center gap-2 rounded-md border border-primary/40 bg-primary/5 px-3 py-2 text-sm">
          <Sparkles className="h-4 w-4 text-primary" />
          <span>
            {tb.prefilledFromOcr}
            {typeof confidence === 'number' ? ` ${tb.ocrConfidence.replace('{percent}', String(Math.round(confidence * 100)))}` : ''}
            {' '}{tb.verifyValues}
          </span>
        </div>
      )}

      <div className={showOriginal ? 'grid items-start gap-6 xl:grid-cols-2' : undefined}>
        {showOriginal && sourceDocument ? (
          <div className="xl:sticky xl:top-4" data-testid="bill-source-document">
            <SourceDocumentViewer fileKey={sourceDocument.fileKey} mimeType={sourceDocument.mimeType} fileName={sourceDocument.fileName} />
          </div>
        ) : null}
        <div className="min-w-0">
          <BillForm
            mode="add"
            prefill={prefill}
            initialContactId={search.contactId}
            onSubmit={handleSubmit}
            isSubmitting={createBill.isPending}
          />
        </div>
      </div>
    </div>
  );
}
