/**
 * "Refresh from KvK" for an existing company: reads its entry in the Dutch
 * trade register and shows what differs, so the user picks what to take over.
 * Nothing is saved before that. Render `dialog` once next to the trigger;
 * `available` is false when the install has no (paid) KvK details, without the right to
 * change companies, or for a company that has no KvK number.
 */

import { useCallback, useId, useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { isApiError } from '@weldsuite/api-client';
import { useTranslations } from '@weldsuite/i18n/client';
import { useCan } from '@weldsuite/permissions/react';
import type { Company } from '@weldsuite/app-api-client/schemas/companies';
import { Button } from '@weldsuite/ui/components/button';
import { Checkbox } from '@weldsuite/ui/components/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@weldsuite/ui/components/dialog';
import { fillFromKvk, type CompanyRegisterFill } from '@/app/weldcrm/companies/components/company-register-lookup';
import { useCompanyLookup, useKvkDetailsAvailable } from '@/hooks/queries/use-company-lookup-queries';

const TEXT_FIELDS = [
  { key: 'name', label: 'sweep.entities.fieldName' },
  { key: 'vatNumber', label: 'sweep.entities.fieldVat' },
  { key: 'industry', label: 'sweep.entities.fieldIndustry' },
  { key: 'website', label: 'sweep.entities.fieldWebsite' },
  { key: 'employeeCount', label: 'sweep.entities.fieldEmployees' },
] as const;

/** The company fields a refresh can change. */
export type KvkRefreshField = (typeof TEXT_FIELDS)[number]['key'] | 'primaryAddress';

export interface KvkChange {
  field: KvkRefreshField;
  label: string;
  /** As shown; empty when the company has no value. */
  current: string;
  next: string;
  /** What is saved. */
  value: string | Record<string, unknown>;
}

/** The company's KvK number (eight digits), or `null`. */
export function kvkNumberOf(company: Pick<Company, 'registrationNumber' | 'primaryAddress'>): string | null {
  const country = company.primaryAddress?.country;
  if (typeof country === 'string' && country && country.toUpperCase() !== 'NL') return null;
  const digits = (company.registrationNumber ?? '').replace(/[\s.]/g, '');
  return /^\d{8}$/.test(digits) ? digits : null;
}

function addressLine(address: Record<string, unknown> | null | undefined): string {
  const part = (key: string) => (typeof address?.[key] === 'string' ? (address[key] as string).trim() : '');
  return [part('line1'), part('line2'), [part('postalCode'), part('city')].filter(Boolean).join(' '), part('country')]
    .filter(Boolean)
    .join(', ');
}

/** Two websites are the same whatever their scheme, `www.` and closing slash. */
function comparable(field: KvkRefreshField, value: string): string {
  const plain = value.trim().toLowerCase();
  if (field === 'website') return plain.replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/$/, '');
  if (field === 'vatNumber' || field === 'primaryAddress') return plain.replace(/[\s.,]/g, '');
  return plain;
}

/** What KvK has that the company doesn't, field by field. A field KvK leaves out is never cleared. */
export function kvkChanges(company: Company, fill: CompanyRegisterFill): KvkChange[] {
  const changes: KvkChange[] = [];
  const add = (change: KvkChange) => {
    if (change.next && comparable(change.field, change.current) !== comparable(change.field, change.next)) {
      changes.push(change);
    }
  };
  for (const { key, label } of TEXT_FIELDS) {
    const next = fill[key] ?? '';
    add({ field: key, label, current: company[key] ?? '', next, value: next });
  }
  add({
    field: 'primaryAddress',
    label: 'sweep.entities.fieldAddress',
    current: addressLine(company.primaryAddress),
    next: addressLine(fill.primaryAddress),
    value: fill.primaryAddress ?? {},
  });
  return changes;
}

export function useKvkRefresh(
  company: Company | undefined,
  onSave: (patch: Record<string, unknown>) => Promise<void>,
): { available: boolean; refresh: () => Promise<void>; dialog: ReactNode } {
  const t = useTranslations();
  const detailsAvailable = useKvkDetailsAvailable();
  const canUpdate = useCan('companies:update');
  const { kvkDetails } = useCompanyLookup();
  const [changes, setChanges] = useState<KvkChange[] | null>(null);
  const kvkNumber = company ? kvkNumberOf(company) : null;

  const refresh = useCallback(async () => {
    if (!company || !kvkNumber) return;
    try {
      const found = kvkChanges(company, fillFromKvk(await kvkDetails(kvkNumber)));
      if (found.length === 0) toast.success(t('crm.quickAddCompany.refreshUpToDate'));
      else setChanges(found);
    } catch (error) {
      toast.error(isApiError(error) && error.message ? error.message : t('crm.quickAddCompany.lookupFailed'));
    }
  }, [company, kvkDetails, kvkNumber, t]);

  return {
    available: detailsAvailable && canUpdate && kvkNumber !== null,
    refresh,
    dialog: changes ? (
      <KvkRefreshDialog changes={changes} onClose={() => setChanges(null)} onSave={onSave} />
    ) : null,
  };
}

function KvkRefreshDialog({
  changes,
  onClose,
  onSave,
}: Readonly<{
  changes: KvkChange[];
  onClose: () => void;
  onSave: (patch: Record<string, unknown>) => Promise<void>;
}>) {
  const t = useTranslations();
  const id = useId();
  const [picked, setPicked] = useState<ReadonlySet<KvkRefreshField>>(() => new Set(changes.map((c) => c.field)));
  const [saving, setSaving] = useState(false);

  const toggle = (field: KvkRefreshField, on: boolean) =>
    setPicked((before) => {
      const next = new Set(before);
      if (on) next.add(field);
      else next.delete(field);
      return next;
    });

  const apply = async () => {
    setSaving(true);
    try {
      await onSave(Object.fromEntries(changes.filter((c) => picked.has(c.field)).map((c) => [c.field, c.value])));
      toast.success(t('crm.quickAddCompany.refreshUpdated'));
      onClose();
    } catch {
      // useUpdateCompany says why; the dialog stays open to try again.
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('crm.quickAddCompany.refreshFromKvk')}</DialogTitle>
          <DialogDescription>{t('crm.quickAddCompany.refreshDescription')}</DialogDescription>
        </DialogHeader>
        <ul className="space-y-3">
          {changes.map((change) => (
            <li key={change.field} className="flex items-start gap-3 text-sm">
              <Checkbox
                id={`${id}-${change.field}`}
                className="mt-0.5"
                checked={picked.has(change.field)}
                onCheckedChange={(on) => toggle(change.field, on === true)}
              />
              <label htmlFor={`${id}-${change.field}`} className="min-w-0 flex-1">
                <span className="block font-medium">{t(change.label)}</span>
                <span className="block break-words text-muted-foreground">
                  {change.current || t('crm.quickAddCompany.refreshEmpty')}
                </span>
                <span className="block break-words">{change.next}</span>
              </label>
            </li>
          ))}
        </ul>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={saving}>
            {t('common.actions.cancel')}
          </Button>
          <Button onClick={() => void apply()} disabled={saving || picked.size === 0}>
            {t('crm.quickAddCompany.refreshApply')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
