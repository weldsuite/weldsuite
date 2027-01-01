import { useEffect, useId, useMemo, useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Button } from '@weldsuite/ui/components/button';
import { InlineError } from '@weldsuite/ui/components/error-banner';
import { Input } from '@weldsuite/ui/components/input';
import { Label } from '@weldsuite/ui/components/label';
import { Popover, PopoverContent, PopoverTrigger } from '@weldsuite/ui/components/popover';
import { Switch } from '@weldsuite/ui/components/switch';
import { useCan } from '@weldsuite/permissions/react';
import { RecordPickerMenu, type RecordPickerOption } from '@/components/objects/_shared/record-picker-menu';
import { useCompanies, useCompany } from '@/components/objects/company/use-company-data';
import { projectsApi } from '@/app/weldflow/lib/api-client';
import { budgetFieldValue } from '@/app/weldflow/lib/budget';
import { billingUpdate, rateIsInvalid, type BillingForm } from '@/app/weldflow/lib/billing';
import { projectKeys, useProject } from '@/hooks/queries/use-projects-queries';
import { isTimeBillingAvailable, timeBillingKeys, useProjectInvoicing } from '@/hooks/queries/use-weldbooks-time-billing-queries';
import { useDebounce } from '@/hooks/use-debounce';
import { useI18n } from '@/lib/i18n/provider';

/** The company search, mounted only while the menu is open, so its query runs only then. */
function CompanyMenu({ currentId, onPick }: Readonly<{ currentId: string | null; onPick: (option: RecordPickerOption) => void }>) {
  const { t } = useI18n();
  const [search, setSearch] = useState('');
  const debounced = useDebounce(search, 200);
  // Whom to invoice: WeldBooks' own customers too, which WeldCRM may not show.
  const companies = useCompanies({ limit: 25, outsideCrm: true, ...(debounced ? { search: debounced } : {}) });
  const options = useMemo<RecordPickerOption[]>(
    () =>
      (companies.data?.data ?? []).map((company) => ({
        id: company.id,
        name: company.displayName,
        detail: company.website,
        avatarUrl: company.avatarUrl,
      })),
    [companies.data],
  );
  return (
    <RecordPickerMenu
      options={options}
      kind="company"
      isLoading={companies.isLoading}
      loadingLabel={t.common.ui.table.loading}
      emptyLabel={t.common.ui.table.noResults}
      isChecked={(option) => option.id === currentId}
      onSelect={onPick}
      search={{ value: search, onChange: setSearch, placeholder: t.flowFinance.billing.searchCustomer }}
    />
  );
}

/**
 * Who the project is billed to, whether it is billed at all, and its hourly
 * rate: what WeldBooks needs to invoice the project's hours. Shown where
 * WeldBooks invoices time. Saved with its own button, like the budget.
 */
export function BillingSection({ projectId }: Readonly<{ projectId: string }>) {
  const { t } = useI18n();
  const copy = t.flowFinance.billing;
  const id = useId();
  const queryClient = useQueryClient();
  const available = isTimeBillingAvailable();
  const canReadCompanies = useCan('companies:read');
  const canReadInvoices = useCan('invoices:read');
  const project = useProject(projectId);
  const stored = project.data?.data;
  const customerId = stored?.counterpartyId || stored?.customerId || null;
  const isBillable = stored?.isBillable ?? true;
  const hourlyRate = stored?.hourlyRate;

  const [form, setForm] = useState<BillingForm>({ customerId: null, isBillable: true, hourlyRate: '' });
  const [pickedName, setPickedName] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [rateDone, setRateDone] = useState(false);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    setForm({ customerId, isBillable, hourlyRate: budgetFieldValue(hourlyRate) });
    setPickedName(null);
  }, [customerId, isBillable, hourlyRate]);

  // The stored customer is a WeldCRM company, or a WeldBooks contact on older projects.
  const company = useCompany(customerId ?? '', available && canReadCompanies);
  const invoicing = useProjectInvoicing(projectId, { enabled: available && canReadInvoices && Boolean(customerId) });

  if (!available) return null;
  if (project.isError) return <InlineError>{copy.loadFailed}</InlineError>;
  if (!stored) return null;

  const storedName = company.data?.data?.displayName ?? invoicing.data?.customer?.name ?? copy.linkedCustomer;
  const customerName = form.customerId ? (pickedName ?? storedName) : copy.noCustomer;
  const invalid = rateDone && rateIsInvalid(form.hourlyRate);

  const save = async (event: FormEvent) => {
    event.preventDefault();
    setRateDone(true);
    if (rateIsInvalid(form.hourlyRate)) return;
    setSaving(true);
    const result = await projectsApi.update(projectId, billingUpdate(form, customerId));
    setSaving(false);
    if (!result.success) {
      toast.error(result.error || copy.saveFailed);
      return;
    }
    toast.success(copy.saved);
    void queryClient.invalidateQueries({ queryKey: projectKeys.all });
    void queryClient.invalidateQueries({ queryKey: timeBillingKeys.all });
  };

  return (
    <form noValidate onSubmit={save} aria-labelledby={`${id}-heading`} className="space-y-3">
      <div>
        <h3 id={`${id}-heading`} className="text-sm font-medium">{copy.title}</h3>
        <p className="text-xs text-muted-foreground">{copy.description}</p>
      </div>
      <div className="flex items-center gap-2">
        <Switch
          id={`${id}-billable`}
          checked={form.isBillable}
          onCheckedChange={(checked) => setForm((current) => ({ ...current, isBillable: checked }))}
        />
        <Label htmlFor={`${id}-billable`} className="text-[13px]">{copy.billable}</Label>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor={`${id}-customer`} className="text-[13px]">{copy.customer}</Label>
          <div className="flex items-center gap-2">
            <Popover open={open} onOpenChange={setOpen}>
              <PopoverTrigger asChild>
                <Button
                  id={`${id}-customer`}
                  type="button"
                  variant="outline"
                  className="min-w-0 flex-1 justify-start font-normal"
                  disabled={!canReadCompanies}
                >
                  <span className="truncate">{customerName}</span>
                </Button>
              </PopoverTrigger>
              <PopoverContent align="start" className="w-80 max-w-[calc(100vw-2rem)] p-0">
                <CompanyMenu
                  currentId={form.customerId}
                  onPick={(option) => {
                    setOpen(false);
                    setPickedName(option.name);
                    setForm((current) => ({ ...current, customerId: option.id }));
                  }}
                />
              </PopoverContent>
            </Popover>
            {form.customerId ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setForm((current) => ({ ...current, customerId: null }))}
              >
                {copy.removeCustomer}
              </Button>
            ) : null}
          </div>
        </div>
        <div className="space-y-2">
          <Label htmlFor={`${id}-rate`} className="text-[13px]">
            {copy.rate.replace('{currency}', stored.budgetCurrency || 'EUR')}
          </Label>
          <Input
            id={`${id}-rate`}
            inputMode="decimal"
            autoComplete="off"
            value={form.hourlyRate}
            onChange={(event) => setForm((current) => ({ ...current, hourlyRate: event.target.value }))}
            onBlur={() => setRateDone(true)}
            aria-invalid={invalid}
            aria-describedby={invalid ? `${id}-rate-error` : undefined}
          />
          {invalid ? <p id={`${id}-rate-error`} className="text-xs text-destructive">{t.flowFinance.budget.invalid}</p> : null}
        </div>
      </div>
      <Button type="submit" variant="outline" disabled={saving}>
        {saving ? copy.saving : copy.save}
      </Button>
    </form>
  );
}
