import { useCallback, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Building2, ReceiptText } from 'lucide-react';
import { useTranslations } from '@weldsuite/i18n/client';
import { isApiError } from '@weldsuite/api-client';
import { Autocomplete, type AutocompleteOption } from '@weldsuite/ui/components/autocomplete';
import {
  looksLikeVatNumber,
  type CompanyLookupAddress,
  type CompanyRegisterDetails,
  type KvkMatch,
  type VatCheck,
} from '@weldsuite/app-api-client/schemas/company-lookup';
import { useCompanyLookup, useKvkAvailable } from '@/hooks/queries/use-company-lookup-queries';

/** What a pick fills in, named as the company fields are. */
export interface CompanyRegisterFill {
  source: 'kvk' | 'vies';
  name?: string;
  tradingName?: string;
  registrationNumber?: string;
  vatNumber?: string;
  industry?: string;
  website?: string;
  employeeCount?: string;
  foundationDate?: string;
  primaryAddress?: Record<string, string>;
  /** Shown, not stored: companies have no legal form field. */
  legalForm?: string;
}

function compactAddress(address: CompanyLookupAddress | null | undefined): Record<string, string> | undefined {
  if (!address) return undefined;
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(address)) {
    if (typeof value === 'string' && value.trim()) out[key] = value.trim();
  }
  return Object.keys(out).length ? out : undefined;
}

function orUndefined(value: string | null | undefined): string | undefined {
  return value?.trim() ? value.trim() : undefined;
}

export function fillFromKvk(details: CompanyRegisterDetails): CompanyRegisterFill {
  return {
    source: 'kvk',
    name: orUndefined(details.name),
    tradingName: orUndefined(details.tradingName),
    registrationNumber: orUndefined(details.registrationNumber),
    vatNumber: orUndefined(details.vatNumber),
    industry: orUndefined(details.industry),
    website: orUndefined(details.website),
    employeeCount: orUndefined(details.employeeCount),
    foundationDate: orUndefined(details.foundationDate),
    primaryAddress: compactAddress(details.address),
    legalForm: orUndefined(details.legalForm),
  };
}

/** What a search hit alone says: no postcode or house number. */
export function fillFromKvkMatch(match: KvkMatch): CompanyRegisterFill {
  const place = match.street || match.city;
  return {
    source: 'kvk',
    name: orUndefined(match.name),
    registrationNumber: orUndefined(match.kvkNumber),
    primaryAddress: place
      ? compactAddress({ line1: match.street, street: match.street, city: match.city, country: match.country })
      : undefined,
  };
}

export function fillFromVat(check: VatCheck): CompanyRegisterFill {
  return {
    source: 'vies',
    name: orUndefined(check.name),
    vatNumber: check.vatNumber,
    primaryAddress: compactAddress(check.address),
  };
}

interface Props {
  onFill: (fill: CompanyRegisterFill) => void;
}

/**
 * Search-as-you-type over the public registers, above the "new company"
 * fields: a company name or KvK number searches the Dutch register (when the
 * install has a KvK key), an EU VAT number is checked against VIES. Picking a
 * hit fills in the form; nothing is saved until the form is.
 */
export function CompanyRegisterLookup({ onFill }: Readonly<Props>) {
  const t = useTranslations();
  const kvkAvailable = useKvkAvailable();
  const { searchKvk, kvkDetails, checkVat } = useCompanyLookup();
  const [value, setValue] = useState('');
  const [selected, setSelected] = useState<AutocompleteOption | undefined>();
  const [isFetching, setIsFetching] = useState(false);
  // What each listed option stands for, so a pick needs no second search.
  const hits = useRef(new Map<string, { kind: 'kvk'; match: KvkMatch; details: boolean } | { kind: 'vat'; check: VatCheck }>());

  const fail = useCallback(
    (error: unknown) => {
      toast.error(isApiError(error) && error.message ? error.message : t('crm.quickAddCompany.lookupFailed'));
    },
    [t],
  );

  const kindLabel = useCallback(
    (kind: string) => {
      if (kind === 'hoofdvestiging') return t('crm.quickAddCompany.lookupKindMain');
      if (kind === 'nevenvestiging') return t('crm.quickAddCompany.lookupKindBranch');
      return t('crm.quickAddCompany.lookupKindLegalEntity');
    },
    [t],
  );

  const onSearch = useCallback(
    async (query: string): Promise<AutocompleteOption[]> => {
      const q = query.trim();
      hits.current.clear();
      try {
        if (looksLikeVatNumber(q)) {
          const check = await checkVat(q);
          const optionValue = `vat:${check.vatNumber}`;
          hits.current.set(optionValue, { kind: 'vat', check });
          let description = t('crm.quickAddCompany.lookupVatInvalid');
          if (!check.available) description = t('crm.quickAddCompany.lookupVatUnavailable');
          else if (check.valid) description = t('crm.quickAddCompany.lookupVatValid');
          return [
            {
              value: optionValue,
              label: check.name ?? check.vatNumber,
              description: check.name ? `${check.vatNumber} · ${description}` : description,
              icon: <ReceiptText className="size-4" aria-hidden />,
              disabled: check.available && !check.valid,
            },
          ];
        }
        if (!kvkAvailable) return [];
        const found = await searchKvk(q);
        return found.results.map((match) => {
          const optionValue = `kvk:${match.kvkNumber}:${match.branchNumber ?? ''}`;
          hits.current.set(optionValue, { kind: 'kvk', match, details: found.details });
          const place = [match.street, match.city].filter(Boolean).join(', ');
          return {
            value: optionValue,
            label: match.name,
            description: [t('crm.quickAddCompany.lookupKvkNumber', { number: match.kvkNumber }), kindLabel(match.kind), place]
              .filter(Boolean)
              .join(' · '),
            icon: <Building2 className="size-4" aria-hidden />,
          };
        });
      } catch (error) {
        fail(error);
        return [];
      }
    },
    [checkVat, fail, kindLabel, kvkAvailable, searchKvk, t],
  );

  const onPick = useCallback(
    async (picked: string) => {
      const hit = hits.current.get(picked);
      if (!hit) {
        setValue('');
        setSelected(undefined);
        return;
      }
      const label = hit.kind === 'kvk' ? hit.match.name : (hit.check.name ?? hit.check.vatNumber);
      setValue(picked);
      setSelected({ value: picked, label });
      if (hit.kind === 'vat') {
        onFill(fillFromVat(hit.check));
        return;
      }
      // The paid details are off: the hit is all there is.
      if (!hit.details) {
        onFill(fillFromKvkMatch(hit.match));
        return;
      }
      setIsFetching(true);
      try {
        // A branch office has its own profile; a main branch or legal entity is
        // read from the company's Basisprofiel, which has the legal form too.
        const branch = hit.match.kind === 'nevenvestiging' ? hit.match.branchNumber : null;
        onFill(fillFromKvk(await kvkDetails(hit.match.kvkNumber, branch)));
      } catch (error) {
        fail(error);
      } finally {
        setIsFetching(false);
      }
    },
    [fail, kvkDetails, onFill],
  );

  return (
    <div className="space-y-1.5">
      <Autocomplete
        value={value}
        onValueChange={(next) => void onPick(next)}
        selectedOption={selected}
        onSearch={onSearch}
        loading={isFetching}
        placeholder={
          kvkAvailable ? t('crm.quickAddCompany.lookupPlaceholderKvk') : t('crm.quickAddCompany.lookupPlaceholderVat')
        }
        searchPlaceholder={
          kvkAvailable
            ? t('crm.quickAddCompany.lookupSearchPlaceholderKvk')
            : t('crm.quickAddCompany.lookupSearchPlaceholderVat')
        }
        emptyText={t('crm.quickAddCompany.lookupNoResults')}
        searchingText={t('crm.quickAddCompany.lookupSearching')}
        loadingText={t('crm.quickAddCompany.lookupFetching')}
        aria-label={t('crm.quickAddCompany.lookupLabel')}
        className="w-full"
      />
    </div>
  );
}
