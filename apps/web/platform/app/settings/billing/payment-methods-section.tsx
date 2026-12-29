/**
 * Payment methods: settings → billing.
 *
 * A method is added on Mollie's hosted checkout, which creates the mandate (a
 * card is €0) and returns to this page with `?checkout=bpy_…`, which the
 * billing page reads. Mollie is also the only store: "primary" is the mandate
 * the plan is charged on, read back on every refetch rather than mirrored
 * locally.
 */

import { useState } from 'react';
import { useConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';
import { Button } from '@weldsuite/ui/components/button';
import { Badge } from '@weldsuite/ui/components/badge';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@weldsuite/ui/components/dropdown-menu';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@weldsuite/ui/components/table';
import { CreditCard, Landmark, Loader2, MoreHorizontal, Plus } from 'lucide-react';
import { toast } from 'sonner';
import { formatLocalized } from '@/lib/i18n/date-locale';
import type { BillingPaymentMethodResponse } from '@/lib/api/domains/billing';
import {
  useCreateSetupIntent,
  usePaymentMethods,
  useRemovePaymentMethod,
  useSetDefaultPaymentMethod,
} from '@/hooks/queries/use-billing-queries';
import { useI18n } from '@/lib/i18n/provider';
import { apiErrorCode } from '@/lib/partner/api-errors';

/** Card brands, mapped to the labels printed on the card. */
const CARD_BRAND_LABELS: Record<string, string> = {
  visa: 'Visa',
  mastercard: 'Mastercard',
  amex: 'American Express',
  discover: 'Discover',
  diners: 'Diners Club',
  jcb: 'JCB',
  unionpay: 'UnionPay',
};

function formatBrand(method: BillingPaymentMethodResponse, sepaLabel: string): string {
  if (method.type === 'sepa_debit') return sepaLabel;
  if (!method.brand) return method.type;
  return CARD_BRAND_LABELS[method.brand] ?? method.brand;
}

function formatExpiry(method: BillingPaymentMethodResponse): string | null {
  if (!method.expMonth || !method.expYear) return null;
  return `${String(method.expMonth).padStart(2, '0')}/${String(method.expYear).slice(-2)}`;
}

/** `ApiError` from the shared client carries the HTTP status on `.status`. */
function isBadRequest(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { status?: number }).status === 400;
}

/** True once the card's expiry month has fully passed. */
function isExpired(method: BillingPaymentMethodResponse): boolean {
  if (!method.expMonth || !method.expYear) return false;
  const now = new Date();
  const endOfExpiryMonth = new Date(method.expYear, method.expMonth, 1);
  return endOfExpiryMonth <= now;
}

// ============================================================================
// Section
// ============================================================================

export function PaymentMethodsSection({ canManage }: Readonly<{ canManage: boolean }>) {
  const { t } = useI18n();
  const ts = t.settings.billing.paymentMethods;

  const { data: methods = [], isLoading } = usePaymentMethods();
  const createSetupIntent = useCreateSetupIntent();
  const setDefaultMutation = useSetDefaultPaymentMethod();
  const removeMutation = useRemovePaymentMethod();
  const { confirm, confirmDialog } = useConfirmDialog();

  // Only one add is in flight at a time, and leaving the page for Mollie's
  // checkout is the end of it.
  const [redirecting, setRedirecting] = useState(false);

  const handleAdd = async () => {
    try {
      const { url } = await createSetupIntent.mutateAsync();
      if (url) {
        setRedirecting(true);
        window.location.href = url;
        return;
      }
    } catch {
      // Falls through to the shared failure message.
    }
    toast.error(ts.addFailed);
  };

  const handleSetDefault = async (id: string) => {
    try {
      const result = await setDefaultMutation.mutateAsync(id);
      // Some subscriptions kept the old method — saying "updated" outright
      // would be wrong, since those still renew on the previous card.
      toast[result.partial ? 'warning' : 'success'](
        result.partial ? ts.setPrimaryPartial : ts.setPrimarySuccess,
      );
    } catch {
      toast.error(ts.setPrimaryFailed);
    }
  };

  const handleRemove = async (method: BillingPaymentMethodResponse) => {
    const confirmed = await confirm({
      title: t.common.actions.remove,
      description: ts.removeConfirm,
      confirmLabel: t.common.actions.remove,
      variant: 'destructive',
    });
    if (!confirmed) return;
    try {
      await removeMutation.mutateAsync(method.id);
      toast.success(ts.removeSuccess);
    } catch (err) {
      // The only mandate of a running plan can't be removed; the server's
      // message says why.
      if (apiErrorCode(err) === 'MANDATE_IN_USE') {
        toast.error(err instanceof Error && err.message ? err.message : ts.removeInUse);
        return;
      }
      toast.error(isBadRequest(err) ? ts.removePrimaryBlocked : ts.removeFailed);
    }
  };

  const renderRows = () => {
    if (isLoading) {
      return (
        <TableRow>
          <TableCell colSpan={4} className="h-24 text-center text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin inline" />
          </TableCell>
        </TableRow>
      );
    }

    if (methods.length === 0) {
      return (
        <TableRow>
          <TableCell colSpan={4} className="h-24 text-center text-muted-foreground">
            {ts.empty}
          </TableCell>
        </TableRow>
      );
    }

    return methods.map((method) => {
      const expiry = formatExpiry(method);
      const expired = isExpired(method);
      return (
        <TableRow key={method.id}>
          <TableCell className="h-[42px] py-0 px-3">
            <div className="flex items-center gap-2">
              {method.type === 'sepa_debit' ? (
                <Landmark className="h-4 w-4 text-muted-foreground flex-shrink-0" />
              ) : (
                <CreditCard className="h-4 w-4 text-muted-foreground flex-shrink-0" />
              )}
              <span className="font-medium text-sm">
                {formatBrand(method, ts.sepaDebit)}
              </span>
              {method.label ? (
                <span className="font-mono text-sm text-muted-foreground">{method.label}</span>
              ) : (
                method.last4 && (
                  <span className="font-mono text-sm text-muted-foreground">
                    •••• {method.last4}
                  </span>
                )
              )}
              {method.isDefault && (
                <Badge variant="secondary" className="rounded-sm text-xs">
                  {ts.primary}
                </Badge>
              )}
            </div>
          </TableCell>
          <TableCell className="h-[42px] py-0 px-3">
            {expiry ? (
              <span
                className={`text-sm tabular-nums${expired ? ' text-destructive' : ''}`}
              >
                {expiry}
                {expired && ` · ${ts.expired}`}
              </span>
            ) : (
              <span className="text-sm text-muted-foreground">—</span>
            )}
          </TableCell>
          <TableCell className="h-[42px] py-0 px-3">
            <span className={`text-sm tabular-nums${method.createdAt ? '' : ' text-muted-foreground'}`}>
              {method.createdAt
                ? formatLocalized(new Date(method.createdAt), 'MMM d, yyyy')
                : '—'}
            </span>
          </TableCell>
          <TableCell className="h-[42px] py-0 px-3">
            {canManage && (
              <div className="flex justify-end">
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="ghost" size="sm" className="h-7 w-7 p-0">
                      <MoreHorizontal className="h-4 w-4" />
                      <span className="sr-only">{ts.rowActions}</span>
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    {!method.isDefault && (
                      <DropdownMenuItem onClick={() => handleSetDefault(method.id)}>
                        {ts.setPrimary}
                      </DropdownMenuItem>
                    )}
                    <DropdownMenuItem
                      className="text-destructive focus:text-destructive"
                      onClick={() => handleRemove(method)}
                    >
                      {t.common.actions.remove}
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            )}
          </TableCell>
        </TableRow>
      );
    });
  };

  return (
    <div>
      <div className="flex items-center justify-between mb-1">
        <div className="flex items-center gap-2">
          <h2 className="text-base font-semibold">{ts.title}</h2>
          <span className="text-[11px] font-mono text-gray-600 dark:text-muted-foreground bg-gray-100 dark:bg-secondary border border-gray-200 dark:border-border w-[18px] h-[18px] flex items-center justify-center rounded-[5px]">
            {methods.length}
          </span>
        </div>
        {canManage && (
          <Button
            variant="outline"
            size="sm"
            onClick={handleAdd}
            disabled={createSetupIntent.isPending || redirecting}
          >
            {createSetupIntent.isPending || redirecting ? (
              <Loader2 className="w-3.5 h-3.5 mr-0.5 animate-spin" />
            ) : (
              <Plus className="w-3.5 h-3.5 mr-0.5" />
            )}
            {ts.addMethod}
          </Button>
        )}
      </div>
      <p className="text-sm text-muted-foreground mb-4">
        {ts.description} {ts.addDescriptionMollie}
      </p>

      <div className="overflow-hidden rounded-md border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="text-[13.5px]">{ts.method}</TableHead>
              <TableHead className="text-[13.5px]">{ts.expires}</TableHead>
              <TableHead className="text-[13.5px]">{ts.added}</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {renderRows()}
          </TableBody>
        </Table>
      </div>
      {confirmDialog}
    </div>
  );
}
