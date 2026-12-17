import { useDeferredValue, useMemo, useState, useTransition } from 'react';
import { Globe, Loader2, Percent, Plus, RefreshCw, Search } from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@weldsuite/ui/components/badge';
import { Button } from '@weldsuite/ui/components/button';
import { Card, CardContent } from '@weldsuite/ui/components/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@weldsuite/ui/components/dialog';
import { Input } from '@weldsuite/ui/components/input';
import { Label } from '@weldsuite/ui/components/label';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@weldsuite/ui/components/table';
import { PageBody, PageContent, PageHeading } from '@/components/shell/admin-shell';
import {
  applyDomainPricingMarkup,
  createDomainPricing,
  importDomainPricing,
  updateDomainPricingMarkup,
  updateDomainPricingRenewal,
} from '@/actions/domain-pricing';
import { settleChange, type ChangeOutcome, type ChangeResult } from '@/lib/domain-pricing-change';
import { CATALOGUE_CURRENCY } from '@/lib/domain-pricing-import';
import { customerPriceMajor, markupKindOf, markupValueOf, type MarkupKind } from '@/lib/domain-pricing-markup';
import type { DomainPricingRow } from '@/lib/domain-pricing-data';
import { adminPricingCopy, fill, formatNumber } from '@/lib/i18n';
import { useRouter } from '@/lib/navigation';
import type { DomainPricingPageData } from './data';
import { CreateTldDialog, MarkupDialog, RenewalDialog, type NewTldInput } from './dialogs';
import { bareTld, formatMoney, importSummary, markupLabel, TLD_INPUT } from './format';

export function DomainPricingPage({ rows, stats, canWrite }: Readonly<DomainPricingPageData>) {
  const copy = adminPricingCopy();
  const [search, setSearch] = useState('');
  const query = useDeferredValue(search);
  const [confirm, setConfirm] = useState(false);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [editRow, setEditRow] = useState<DomainPricingRow | null>(null);
  const [renewRow, setRenewRow] = useState<DomainPricingRow | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [isMutating, startMutation] = useTransition();
  // After a change the loader reads the catalogue again.
  const router = useRouter();

  const filtered = useMemo(() => {
    const q = bareTld(query.trim().toLowerCase());
    if (!q) return rows;
    return rows.filter((r) => r.tld.toLowerCase().includes(q));
  }, [rows, query]);

  const refresh = () => router.refresh();

  function runChange<T>(change: () => Promise<ChangeResult<T>>, outcome: ChangeOutcome<T>) {
    startMutation(async () => {
      await settleChange(change(), outcome, toast);
    });
  }

  function runImport() {
    runChange(importDomainPricing, {
      message: (result) => importSummary(result, copy),
      notice: ({ ote }) => (ote ? copy.oteNotice : null),
      close: () => setConfirm(false),
      refresh,
    });
  }

  function saveMarkup(kind: MarkupKind, value: string, onlyEmpty: boolean) {
    if (editRow) {
      const { id } = editRow;
      runChange(() => updateDomainPricingMarkup(id, { kind, value }), {
        message: () => copy.markupSaved,
        close: () => setEditRow(null),
        refresh,
      });
      return;
    }
    runChange(() => applyDomainPricingMarkup({ kind, value, onlyEmpty }), {
      message: ({ updated }) => fill(copy.markupSavedCount, { count: updated }),
      close: () => setBulkOpen(false),
      refresh,
    });
  }

  function saveRenewal(renewalPrice: string) {
    if (!renewRow) return;
    const { id } = renewRow;
    runChange(() => updateDomainPricingRenewal(id, { renewalPrice }), {
      message: () => copy.renewSaved,
      close: () => setRenewRow(null),
      refresh,
    });
  }

  function runCreate(input: NewTldInput) {
    runChange(() => createDomainPricing(input), {
      message: ({ tld }) => fill(copy.createSaved, { tld }),
      close: () => setCreateOpen(false),
      refresh,
    });
  }

  return (
    <PageContent>
      <PageBody className="space-y-6">
        <PageHeading
          title={
            <span className="flex items-center gap-2">
              <Globe className="h-6 w-6 text-primary" aria-hidden />
              {copy.title}
            </span>
          }
          description={copy.description}
          actions={
            canWrite && (
              <>
                <Button variant="outline" size="sm" onClick={() => setCreateOpen(true)} disabled={isMutating}>
                  <Plus className="h-4 w-4" />
                  {copy.addTldButton}
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setBulkOpen(true)}
                  disabled={isMutating || rows.length === 0}
                >
                  <Percent className="h-4 w-4" />
                  {copy.setMarginButton}
                </Button>
                <Button size="sm" onClick={() => setConfirm(true)} disabled={isMutating}>
                  {isMutating ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
                  {copy.backfillButton}
                </Button>
              </>
            )
          }
        />

        <div className="grid grid-cols-3 gap-3">
          {[
            { label: copy.catalog, value: stats.total },
            { label: copy.active, value: stats.active },
            { label: copy.popular, value: stats.popular },
          ].map((stat) => (
            <Card key={stat.label} className="py-4">
              <CardContent className="px-4">
                <p className="text-xs text-muted-foreground">{stat.label}</p>
                <p className="mt-1 text-lg font-medium tabular-nums">{formatNumber(stat.value)}</p>
              </CardContent>
            </Card>
          ))}
        </div>

        <search className="relative max-w-sm">
          <Label htmlFor="domain-pricing-tld-filter" className="sr-only">
            {copy.filterTldLabel}
          </Label>
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
          <Input
            id="domain-pricing-tld-filter"
            type="search"
            {...TLD_INPUT}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={copy.filterTld}
            className="pl-9"
          />
        </search>

        <div className="overflow-hidden rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{copy.columnTld}</TableHead>
                <TableHead className="text-right">{copy.columnRegister}</TableHead>
                <TableHead className="text-right">{copy.columnCustomer}</TableHead>
                <TableHead className="text-right">{copy.columnRenew}</TableHead>
                <TableHead className="text-right">{copy.columnTransfer}</TableHead>
                <TableHead>{copy.columnMarkup}</TableHead>
                <TableHead>{copy.columnStatus}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filtered.length === 0 && (
                <TableRow>
                  <TableCell colSpan={7} className="py-10 text-center text-sm text-muted-foreground">
                    {rows.length === 0 ? copy.emptyCatalog : copy.emptyFilter}
                  </TableCell>
                </TableRow>
              )}
              {filtered.map((row) => {
                const tld = bareTld(row.tld);
                const customer = customerPriceMajor(row.registrationPrice, row);
                const customerRenew = customerPriceMajor(row.renewalPrice, row);
                return (
                  <TableRow key={row.id}>
                    <TableCell className="font-mono text-sm">.{tld}</TableCell>
                    <TableCell className="text-right tabular-nums">
                      {formatMoney(row.registrationPrice, row.currency)}
                    </TableCell>
                    <TableCell className="text-right font-medium tabular-nums">
                      {formatMoney(customer ?? row.registrationPrice, row.currency)}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {canWrite ? (
                        <Button
                          variant="ghost"
                          size="xs"
                          className="tabular-nums"
                          aria-label={fill(copy.renewEditAria, { tld })}
                          onClick={() => setRenewRow(row)}
                          disabled={isMutating}
                        >
                          {formatMoney(customerRenew ?? row.renewalPrice, row.currency)}
                        </Button>
                      ) : (
                        formatMoney(customerRenew ?? row.renewalPrice, row.currency)
                      )}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {formatMoney(row.transferPrice, row.currency)}
                    </TableCell>
                    <TableCell className="tabular-nums">
                      {canWrite ? (
                        <Button
                          variant="ghost"
                          size="xs"
                          className="tabular-nums"
                          aria-label={fill(copy.markupEditAria, { tld })}
                          onClick={() => setEditRow(row)}
                          disabled={isMutating}
                        >
                          {markupLabel(row)}
                        </Button>
                      ) : (
                        markupLabel(row)
                      )}
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-wrap gap-1">
                        {row.isActive ? (
                          <Badge variant="secondary">{copy.statusActive}</Badge>
                        ) : (
                          <Badge variant="outline">{copy.statusInactive}</Badge>
                        )}
                        {row.isPopular && <Badge variant="outline">{copy.statusPopular}</Badge>}
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      </PageBody>

      <Dialog open={confirm} onOpenChange={setConfirm}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{copy.confirmTitle}</DialogTitle>
            <DialogDescription>{copy.confirmDescription}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setConfirm(false)} disabled={isMutating}>
              {copy.confirmCancel}
            </Button>
            <Button type="button" onClick={runImport} disabled={isMutating}>
              {isMutating && <Loader2 className="h-4 w-4 animate-spin" />}
              {copy.confirmFetch}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <MarkupDialog
        open={bulkOpen || editRow !== null}
        tld={editRow ? bareTld(editRow.tld) : null}
        currency={editRow?.currency ?? rows[0]?.currency ?? CATALOGUE_CURRENCY}
        initialKind={editRow ? markupKindOf(editRow) : 'percent'}
        initialValue={editRow ? markupValueOf(editRow) : ''}
        showScope={!editRow}
        isMutating={isMutating}
        onClose={() => {
          setBulkOpen(false);
          setEditRow(null);
        }}
        onSave={saveMarkup}
      />

      <RenewalDialog
        open={renewRow !== null}
        tld={renewRow ? bareTld(renewRow.tld) : null}
        currency={renewRow?.currency ?? CATALOGUE_CURRENCY}
        initialValue={renewRow?.renewalPrice ?? ''}
        markup={renewRow ?? { markupAmount: null, markupPercent: null }}
        isMutating={isMutating}
        onClose={() => setRenewRow(null)}
        onSave={saveRenewal}
      />

      <CreateTldDialog
        open={createOpen}
        currency={CATALOGUE_CURRENCY}
        isMutating={isMutating}
        onClose={() => setCreateOpen(false)}
        onSave={runCreate}
      />
    </PageContent>
  );
}
