/**
 * A WeldCRM deal in WeldBooks: the Invoices tab of the deal panel and the
 * "Create invoice" dialog. The server says what the deal can be invoiced from
 * (an accepted quote, the deal's products, or its amount) and which invoices it
 * has; "Create and send" makes the same draft and hands it to the panel, which
 * opens WeldBooks' send dialog.
 */

import { useId, useState } from 'react';
import { Receipt } from 'lucide-react';
import { toast } from 'sonner';
import { usePermissionsMaybe } from '@weldsuite/permissions/react';
import { Button } from '@weldsuite/ui/components/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@weldsuite/ui/components/dialog';
import { EmptyState } from '@weldsuite/ui/components/empty-state';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { InfoBanner } from '@weldsuite/ui/components/info-banner';
import { Label } from '@weldsuite/ui/components/label';
import { InlineSpinner } from '@weldsuite/ui/components/page-loader';
import { RadioGroup, RadioGroupItem } from '@weldsuite/ui/components/radio-group';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@weldsuite/ui/components/select';
import { StatusChip } from '@/components/accounting/weldbooks-row-cells';
import { TabListRow, TabListScope } from '@/components/objects/_shared/tab-list-row';
import { useAppAccess } from '@/hooks/use-app-access';
import { useCurrentAccountingEntityRow } from '@/hooks/use-current-entity-currency';
import { useDealInvoices, useInvoiceFromDeal } from '@/hooks/queries/use-weldbooks-sales-queries';
import type { DealInvoices, DealInvoiceSource } from '@/lib/api/domains/weldbooks-sales';
import { isAppOffered } from '@/lib/edition';
import { useI18n } from '@/lib/i18n/provider';
import { useWeldbooksFormat } from '@/lib/weldbooks/use-weldbooks-format';

/** The draft the dialog made, as far as sending it needs. */
export interface CreatedDealInvoice {
  id: string;
  invoiceNumber: string | null;
  contactEmail: string | null;
  entityId: string;
}

/** What this member may do with a deal's invoices: nothing where WeldBooks isn't offered or installed. */
export function useDealInvoiceAccess(): { canRead: boolean; canCreate: boolean; canSend: boolean } {
  const permissions = usePermissionsMaybe();
  const books = useAppAccess('weldbooks');
  const can = (key: string) => permissions?.can(key) ?? false;
  const canRead = isAppOffered('weldbooks') && !books.isLoading && books.isInstalled && can('invoices:read');
  const canCreate = canRead && can('invoices:create');
  return { canRead, canCreate, canSend: canCreate && can('invoices:update') };
}

/** One option of the dialog: a deal can have several accepted quotes. */
function sourceKey(source: DealInvoiceSource): string {
  return source.quoteId ? `quote:${source.quoteId}` : source.source;
}

function statusOf(error: unknown): number | null {
  const status = error && typeof error === 'object' ? (error as { status?: unknown }).status : null;
  return typeof status === 'number' ? status : null;
}

// ─── Create invoice ────────────────────────────────────────────────────────

function SourceOption({ source, id }: Readonly<{ source: DealInvoiceSource; id: string }>) {
  const { t } = useI18n();
  const copy = t.weldbooksSales.dealInvoices;
  const { formatMoney } = useWeldbooksFormat();
  const label = {
    quote: copy.quote.replace('{number}', source.quoteNumber ?? source.name ?? ''),
    lines: copy.lines,
    amount: copy.amount,
  }[source.source];
  const details = [
    source.subtotal === null ? null : copy.net.replace('{amount}', formatMoney(source.subtotal, source.currency)),
    source.percentageLeft !== undefined && source.percentageLeft < 100
      ? copy.quoteLeft.replace('{percentage}', String(Math.round(source.percentageLeft)))
      : null,
  ].filter((detail) => detail !== null);
  return (
    <div className="flex items-start gap-2">
      <RadioGroupItem value={sourceKey(source)} id={id} aria-describedby={`${id}-details`} className="mt-0.5" />
      <div className="min-w-0">
        <Label htmlFor={id} className="font-normal">
          {label}
        </Label>
        <p id={`${id}-details`} className="text-xs text-muted-foreground">
          {details.join(' · ')}
        </p>
      </div>
    </div>
  );
}

function CreateForm({
  dealId,
  deal,
  canSend,
  onClose,
  onCreated,
}: Readonly<{
  dealId: string;
  deal: DealInvoices;
  canSend: boolean;
  onClose: () => void;
  onCreated: (invoice: CreatedDealInvoice, send: boolean) => void;
}>) {
  const { t } = useI18n();
  const copy = t.weldbooksSales.dealInvoices;
  const id = useId();
  const { entity: selected, entities } = useCurrentAccountingEntityRow();
  const make = useInvoiceFromDeal();
  const [pickedSource, setPickedSource] = useState<string | null>(null);
  const [pickedEntity, setPickedEntity] = useState<string | null>(null);
  const source = deal.sources.find((option) => sourceKey(option) === pickedSource) ?? deal.sources[0];
  const entityId = pickedEntity ?? selected?.id ?? '';
  const invoiced = deal.invoices.some((invoice) => invoice.status !== 'cancelled' && invoice.type !== 'credit_note');
  const blocked = !deal.contact || !source;

  const submit = (send: boolean) => {
    if (blocked || make.isPending) return;
    make.mutate(
      {
        dealId,
        input: {
          ...(entityId ? { entityId } : {}),
          source: source.source,
          ...(source.quoteId ? { quoteId: source.quoteId } : {}),
        },
      },
      {
        onSuccess: ({ data }) => {
          toast.success(copy.created);
          onClose();
          onCreated(
            {
              id: data.id,
              invoiceNumber: data.invoiceNumber ?? null,
              contactEmail: data.contactEmail ?? null,
              entityId: data.entityId,
            },
            send,
          );
        },
        onError: (error) => {
          const message = error instanceof Error ? error.message : undefined;
          toast.error(copy.failed, { description: statusOf(error) === 409 ? copy.quoteGone : message });
        },
      },
    );
  };

  if (blocked) {
    return (
      <>
        <InfoBanner variant="neutral">{deal.contact ? copy.nothing : copy.noCustomer}</InfoBanner>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            {copy.cancel}
          </Button>
        </DialogFooter>
      </>
    );
  }

  return (
    <form
      noValidate
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        submit(false);
      }}
    >
      {invoiced && <InfoBanner variant="warning">{copy.already}</InfoBanner>}
      <div className="text-sm">
        <p className="font-medium">{copy.customer}</p>
        <p className="break-words">{deal.contact?.name}</p>
        {deal.contact?.id === null && <p className="text-xs text-muted-foreground">{copy.newContact}</p>}
      </div>
      <div className="space-y-2">
        <p id={`${id}-source`} className="text-sm font-medium">
          {copy.source}
        </p>
        <RadioGroup value={sourceKey(source)} onValueChange={setPickedSource} aria-labelledby={`${id}-source`}>
          {deal.sources.map((option) => (
            <SourceOption key={sourceKey(option)} source={option} id={`${id}-${sourceKey(option)}`} />
          ))}
        </RadioGroup>
        {source.source !== 'quote' && <p className="text-xs text-muted-foreground">{copy.vatHint}</p>}
      </div>
      {entities.length > 1 && (
        <div className="space-y-1.5">
          <Label htmlFor={`${id}-entity`}>{copy.entity}</Label>
          <Select value={entityId} onValueChange={setPickedEntity}>
            <SelectTrigger id={`${id}-entity`}>
              <SelectValue placeholder={copy.entity} />
            </SelectTrigger>
            <SelectContent>
              {entities.map((entity) => (
                <SelectItem key={entity.id} value={entity.id}>
                  {entity.name ?? entity.id}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onClose}>
          {copy.cancel}
        </Button>
        <Button type="submit" variant={canSend ? 'outline' : 'default'} disabled={make.isPending}>
          {make.isPending ? copy.making : copy.makeDraft}
        </Button>
        {canSend && (
          <Button type="button" disabled={make.isPending} onClick={() => submit(true)}>
            {copy.makeAndSend}
          </Button>
        )}
      </DialogFooter>
    </form>
  );
}

export function CreateDealInvoiceDialog({
  dealId,
  canSend,
  open,
  onOpenChange,
  onCreated,
}: Readonly<{
  dealId: string;
  canSend: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The draft is made; `send` when the member asked to send it right away. */
  onCreated: (invoice: CreatedDealInvoice, send: boolean) => void;
}>) {
  const { t } = useI18n();
  const copy = t.weldbooksSales.dealInvoices;
  const query = useDealInvoices(dealId, { enabled: open });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{copy.title}</DialogTitle>
          <DialogDescription>{copy.description}</DialogDescription>
        </DialogHeader>
        {query.data && (
          <CreateForm dealId={dealId} deal={query.data} canSend={canSend} onClose={() => onOpenChange(false)} onCreated={onCreated} />
        )}
        {!query.data && query.isError && <ErrorState message={copy.loadFailed} onRetry={() => void query.refetch()} />}
        {!query.data && !query.isError && <InlineSpinner />}
      </DialogContent>
    </Dialog>
  );
}

// ─── Invoices tab ──────────────────────────────────────────────────────────

export function DealInvoicesTab({
  dealId,
  onOpenInvoice,
  onCreate,
}: Readonly<{
  dealId: string;
  onOpenInvoice: (invoiceId: string) => void;
  /** Left out for a member who can't make invoices. */
  onCreate?: () => void;
}>) {
  const { t } = useI18n();
  const copy = t.weldbooksSales.dealInvoices;
  const { formatDate, formatMoney } = useWeldbooksFormat();
  const statusLabels = t.accounting.statusLabels.invoice as Record<string, string>;
  const query = useDealInvoices(dealId);
  const invoices = query.data?.invoices;

  if (!invoices) {
    if (!query.isError) return <InlineSpinner />;
    return (
      <div className="p-4">
        <ErrorState message={copy.loadFailed} onRetry={() => void query.refetch()} />
      </div>
    );
  }
  const create = onCreate ? (
    <Button type="button" size="sm" onClick={onCreate}>
      {copy.create}
    </Button>
  ) : undefined;
  if (invoices.length === 0) {
    return (
      <div className="p-4">
        <EmptyState icon={Receipt} title={copy.empty} description={copy.emptyDescription} action={create} />
      </div>
    );
  }
  return (
    <TabListScope>
      {create && <div className="flex justify-end px-4 py-3">{create}</div>}
      <div className="border-t border-gray-200/70 dark:border-border">
        {invoices.map((invoice) => {
          const label = invoice.invoiceNumber ?? copy.withoutNumber;
          return (
            <TabListRow key={invoice.id} label={label} onOpen={() => onOpenInvoice(invoice.id)}>
              <div className="flex min-w-0 flex-1 items-center gap-2">
                <span className="truncate text-sm font-medium">{label}</span>
                <span className="flex-shrink-0">
                  <StatusChip status={invoice.status}>{statusLabels[invoice.status] ?? invoice.status}</StatusChip>
                </span>
              </div>
              <span className="w-24 flex-shrink-0 whitespace-nowrap text-sm tabular-nums @max-[440px]:hidden">
                {formatDate(invoice.issueDate)}
              </span>
              <span className="min-w-24 flex-shrink-0 text-right text-sm font-medium tabular-nums">
                {formatMoney(invoice.total ?? '0', invoice.currency)}
              </span>
            </TabListRow>
          );
        })}
      </div>
    </TabListScope>
  );
}
