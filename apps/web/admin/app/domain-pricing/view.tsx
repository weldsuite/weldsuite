import { useDeferredValue, useEffect, useMemo, useState, useTransition, type FormEvent } from 'react';
import { Globe, Loader2, Percent, Plus, RefreshCw, Search } from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@weldsuite/ui/components/badge';
import { Button } from '@weldsuite/ui/components/button';
import { Card, CardContent } from '@weldsuite/ui/components/card';
import { Checkbox } from '@weldsuite/ui/components/checkbox';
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
import { RadioGroup, RadioGroupItem } from '@weldsuite/ui/components/radio-group';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@weldsuite/ui/components/table';
import { PageBody, PageContent, PageHeading } from '@/components/shell/admin-shell';
import {
  applyDomainPricingMarkup,
  createDomainPricing,
  importDomainPricing,
  updateDomainPricingMarkup,
  updateDomainPricingRenewal,
} from '@/actions/domain-pricing';
import { CATALOGUE_CURRENCY } from '@/lib/domain-pricing-import';
import { customerPriceMajor, markupKindOf, markupValueOf, type MarkupKind } from '@/lib/domain-pricing-markup';
import type { DomainPricingRow } from '@/lib/domain-pricing-data';
import { adminIntlLocale, adminPricingCopy, fill, formatNumber } from '@/lib/i18n';
import { useRouter } from '@/lib/navigation';
import type { DomainPricingPageData } from './data';

function formatMoney(amount: string, currency: string): string {
  const n = Number.parseFloat(amount);
  if (!Number.isFinite(n)) return amount;
  try {
    return n.toLocaleString(adminIntlLocale(), { style: 'currency', currency, minimumFractionDigits: 2 });
  } catch {
    return `${amount} ${currency}`;
  }
}

function markupLabel(row: DomainPricingRow): string {
  if (row.markupAmount != null) return `+${formatMoney((row.markupAmount / 100).toFixed(2), row.currency)}`;
  if (row.markupPercent != null) return `+${formatNumber(Number.parseFloat(row.markupPercent))}%`;
  return '—';
}

function bareTld(tld: string): string {
  return tld.replace(/^\./, '');
}

/** Amounts are typed as text: `type="number"` refuses a decimal comma in some browsers. */
const AMOUNT_INPUT = { type: 'text', inputMode: 'decimal', autoComplete: 'off' } as const;
/** A TLD is an identifier, not prose. */
const TLD_INPUT = { autoComplete: 'off', autoCorrect: 'off', autoCapitalize: 'none', spellCheck: false } as const;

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

  function runImport() {
    startMutation(async () => {
      const result = await importDomainPricing();
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      const { inserted, updated, fetched, ote } = result.data;
      toast.success(
        inserted || updated
          ? fill(copy.backfillSuccess, { inserted, updated, fetched })
          : fill(copy.backfillAlreadyComplete, { fetched }),
      );
      if (ote) toast.info(copy.oteNotice);
      setConfirm(false);
      router.refresh();
    });
  }

  function saveMarkup(kind: MarkupKind, value: string, onlyEmpty: boolean) {
    startMutation(async () => {
      if (editRow) {
        const result = await updateDomainPricingMarkup(editRow.id, { kind, value });
        if (!result.ok) {
          toast.error(result.error);
          return;
        }
        toast.success(copy.markupSaved);
        setEditRow(null);
        router.refresh();
        return;
      }
      const result = await applyDomainPricingMarkup({ kind, value, onlyEmpty });
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      toast.success(fill(copy.markupSavedCount, { count: result.data.updated }));
      setBulkOpen(false);
      router.refresh();
    });
  }

  function saveRenewal(renewalPrice: string) {
    if (!renewRow) return;
    startMutation(async () => {
      const result = await updateDomainPricingRenewal(renewRow.id, { renewalPrice });
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      toast.success(copy.renewSaved);
      setRenewRow(null);
      router.refresh();
    });
  }

  function runCreate(input: { tld: string; registrationPrice: string; renewalPrice: string; transferPrice: string }) {
    startMutation(async () => {
      const result = await createDomainPricing(input);
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      toast.success(fill(copy.createSaved, { tld: result.data.tld }));
      setCreateOpen(false);
      router.refresh();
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

function submitWith(handler: () => void) {
  return (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    handler();
  };
}

function MarkupDialog({
  open,
  tld,
  currency,
  initialKind,
  initialValue,
  showScope,
  isMutating,
  onClose,
  onSave,
}: Readonly<{
  open: boolean;
  tld: string | null;
  currency: string;
  initialKind: MarkupKind;
  initialValue: string;
  showScope: boolean;
  isMutating: boolean;
  onClose: () => void;
  onSave: (kind: MarkupKind, value: string, onlyEmpty: boolean) => void;
}>) {
  const copy = adminPricingCopy();
  const [kind, setKind] = useState<MarkupKind>(initialKind);
  const [value, setValue] = useState(initialValue);
  const [onlyEmpty, setOnlyEmpty] = useState(true);

  useEffect(() => {
    if (!open) return;
    setKind(initialKind);
    setValue(initialValue);
    setOnlyEmpty(true);
  }, [open, tld, initialKind, initialValue]);

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="sm:max-w-md">
        <form className="space-y-4" onSubmit={submitWith(() => onSave(kind, value, onlyEmpty))}>
          <DialogHeader>
            <DialogTitle>{tld ? fill(copy.markupDialogTitleTld, { tld }) : copy.markupDialogTitle}</DialogTitle>
            <DialogDescription>{copy.markupDialogDescription}</DialogDescription>
          </DialogHeader>

          <fieldset>
            <legend className="sr-only">{copy.columnMarkup}</legend>
            <RadioGroup value={kind} onValueChange={(next) => setKind(next as MarkupKind)} className="gap-2">
              {(
                [
                  ['percent', copy.markupKindPercent],
                  ['amount', copy.markupKindAmount],
                  ['none', copy.markupKindNone],
                ] as const
              ).map(([option, label]) => (
                <div key={option} className="flex items-center gap-2">
                  <RadioGroupItem value={option} id={`markup-kind-${option}`} />
                  <Label htmlFor={`markup-kind-${option}`} className="font-normal">
                    {label}
                  </Label>
                </div>
              ))}
            </RadioGroup>
          </fieldset>

          {kind !== 'none' && (
            <div className="space-y-2">
              <Label htmlFor="markup-value">
                {kind === 'percent' ? copy.markupPercentLabel : fill(copy.markupAmountLabel, { currency })}
              </Label>
              <Input
                id="markup-value"
                name="value"
                required
                {...AMOUNT_INPUT}
                value={value}
                onChange={(e) => setValue(e.target.value)}
                placeholder={kind === 'percent' ? '20' : '2.00'}
              />
            </div>
          )}

          {showScope && (
            <div className="flex items-start gap-2">
              <Checkbox
                id="markup-only-empty"
                checked={onlyEmpty}
                onCheckedChange={(checked) => setOnlyEmpty(checked === true)}
                className="mt-0.5"
              />
              <Label htmlFor="markup-only-empty" className="font-normal">
                {copy.markupScopeEmpty}
              </Label>
            </div>
          )}

          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={isMutating}>
              {copy.confirmCancel}
            </Button>
            <Button type="submit" disabled={isMutating}>
              {isMutating && <Loader2 className="h-4 w-4 animate-spin" />}
              {copy.markupSave}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function RenewalDialog({
  open,
  tld,
  currency,
  initialValue,
  markup,
  isMutating,
  onClose,
  onSave,
}: Readonly<{
  open: boolean;
  tld: string | null;
  currency: string;
  initialValue: string;
  markup: { markupAmount: number | null; markupPercent: string | null };
  isMutating: boolean;
  onClose: () => void;
  onSave: (renewalPrice: string) => void;
}>) {
  const copy = adminPricingCopy();
  const [value, setValue] = useState(initialValue);
  const customerPreview = customerPriceMajor(value.replace(',', '.'), markup);

  useEffect(() => {
    if (!open) return;
    setValue(initialValue);
  }, [open, tld, initialValue]);

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="sm:max-w-md">
        <form className="space-y-4" onSubmit={submitWith(() => onSave(value))}>
          <DialogHeader>
            <DialogTitle>{tld ? fill(copy.renewDialogTitleTld, { tld }) : copy.renewDialogTitle}</DialogTitle>
            <DialogDescription>{copy.renewDialogDescription}</DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="renewal-price">{fill(copy.renewPriceLabel, { currency })}</Label>
            <Input
              id="renewal-price"
              name="renewalPrice"
              required
              aria-describedby="renewal-price-preview"
              {...AMOUNT_INPUT}
              value={value}
              onChange={(e) => setValue(e.target.value)}
              placeholder="12.00"
            />
            <p id="renewal-price-preview" className="min-h-4 text-xs text-muted-foreground">
              {customerPreview && fill(copy.renewCustomerPreview, { price: formatMoney(customerPreview, currency) })}
            </p>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={isMutating}>
              {copy.confirmCancel}
            </Button>
            <Button type="submit" disabled={isMutating}>
              {isMutating && <Loader2 className="h-4 w-4 animate-spin" />}
              {copy.markupSave}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function CreateTldDialog({
  open,
  currency,
  isMutating,
  onClose,
  onSave,
}: Readonly<{
  open: boolean;
  currency: string;
  isMutating: boolean;
  onClose: () => void;
  onSave: (input: { tld: string; registrationPrice: string; renewalPrice: string; transferPrice: string }) => void;
}>) {
  const copy = adminPricingCopy();
  const [tld, setTld] = useState('');
  const [registrationPrice, setRegistrationPrice] = useState('');
  const [renewalPrice, setRenewalPrice] = useState('');
  const [transferPrice, setTransferPrice] = useState('');

  useEffect(() => {
    if (!open) return;
    setTld('');
    setRegistrationPrice('');
    setRenewalPrice('');
    setTransferPrice('');
  }, [open]);

  const prices = [
    { id: 'create-register', label: copy.createRegisterLabel, value: registrationPrice, set: setRegistrationPrice, placeholder: '10.00' },
    { id: 'create-renew', label: copy.createRenewLabel, value: renewalPrice, set: setRenewalPrice, placeholder: '12.00' },
    { id: 'create-transfer', label: copy.createTransferLabel, value: transferPrice, set: setTransferPrice, placeholder: '10.00' },
  ];

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="sm:max-w-md">
        <form
          className="space-y-4"
          onSubmit={submitWith(() => onSave({ tld, registrationPrice, renewalPrice, transferPrice }))}
        >
          <DialogHeader>
            <DialogTitle>{copy.createDialogTitle}</DialogTitle>
            <DialogDescription>{copy.createDialogDescription}</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-2">
              <Label htmlFor="create-tld">{copy.createTldLabel}</Label>
              <Input
                id="create-tld"
                name="tld"
                required
                {...TLD_INPUT}
                value={tld}
                onChange={(e) => setTld(e.target.value)}
                placeholder="com"
              />
            </div>
            {prices.map((price) => (
              <div key={price.id} className="space-y-2">
                <Label htmlFor={price.id}>{fill(price.label, { currency })}</Label>
                <Input
                  id={price.id}
                  required
                  {...AMOUNT_INPUT}
                  value={price.value}
                  onChange={(e) => price.set(e.target.value)}
                  placeholder={price.placeholder}
                />
              </div>
            ))}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={isMutating}>
              {copy.confirmCancel}
            </Button>
            <Button type="submit" disabled={isMutating}>
              {isMutating && <Loader2 className="h-4 w-4 animate-spin" />}
              {copy.createSave}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
