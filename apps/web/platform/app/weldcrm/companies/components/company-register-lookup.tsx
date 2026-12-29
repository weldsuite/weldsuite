import { useCallback, useRef, useState } from 'react';
import { toast } from 'sonner';
import { useTranslations } from '@weldsuite/i18n/client';
import { isApiError } from '@weldsuite/api-client';
import type { AutocompleteOption } from '@weldsuite/ui/components/autocomplete';
import { SuggestInput, type SuggestInputProps } from '@weldsuite/ui/components/suggest-input';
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

type Hit = { kind: 'kvk'; match: KvkMatch; details: boolean } | { kind: 'vat'; check: VatCheck };

interface Props extends Omit<SuggestInputProps, 'onSearch' | 'onPick' | 'suggestionsLabel' | 'loading'> {
  /**
   * A register's answer to a pick. A KvK pick may give two: what the search
   * already said, and then the company's details.
   */
  onFill: (fill: CompanyRegisterFill) => void;
}

/**
 * The name field of a new company, with suggestions from the public registers:
 * a company name or KvK number searches the Dutch register (when the install
 * has a KvK key), an EU VAT number is checked against VIES. Picking a
 * suggestion fills in the form; nothing is saved until the form is, and any
 * other name can simply be typed.
 */
export function CompanyNameInput({ onFill, onChange, ...props }: Readonly<Props>) {
  const t = useTranslations();
  const kvkAvailable = useKvkAvailable();
  const { searchKvk, kvkDetails, checkVat } = useCompanyLookup();
  const [isFetching, setIsFetching] = useState(false);
  // What each suggestion stands for, so a pick needs no second search.
  const hits = useRef(new Map<string, Hit>());
  // Counts the picks and edits, so details that arrive after one are dropped.
  const latest = useRef(0);
  const warned = useRef(false);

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
    async (q: string): Promise<AutocompleteOption[]> => {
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
          };
        });
      } catch (error) {
        // Say once why there are no suggestions, not at every letter of a name.
        if (!warned.current) fail(error);
        warned.current = true;
        return [];
      }
    },
    [checkVat, fail, kindLabel, kvkAvailable, searchKvk, t],
  );

  const onPick = async ({ value }: AutocompleteOption) => {
    const hit = hits.current.get(value);
    if (!hit) return;
    latest.current += 1;
    const current = latest.current;
    setIsFetching(false);
    if (hit.kind === 'vat') {
      onFill(fillFromVat(hit.check));
      return;
    }
    // The name goes in at once. When the paid details are off, the hit is all
    // there is.
    onFill(fillFromKvkMatch(hit.match));
    if (!hit.details) return;
    setIsFetching(true);
    try {
      // A branch office has its own profile; a main branch or legal entity is
      // read from the company's Basisprofiel, which has the legal form too.
      const branch = hit.match.kind === 'nevenvestiging' ? hit.match.branchNumber : null;
      const details = await kvkDetails(hit.match.kvkNumber, branch);
      if (latest.current === current) onFill(fillFromKvk(details));
    } catch (error) {
      if (latest.current === current) fail(error);
    } finally {
      if (latest.current === current) setIsFetching(false);
    }
  };

  return (
    <SuggestInput
      autoCorrect="off"
      spellCheck={false}
      {...props}
      placeholder={
        kvkAvailable ? t('crm.quickAddCompany.lookupPlaceholderKvk') : t('crm.quickAddCompany.lookupPlaceholderVat')
      }
      suggestionsLabel={t('crm.quickAddCompany.lookupLabel')}
      loading={isFetching}
      onSearch={onSearch}
      onPick={(option) => void onPick(option)}
      onChange={(event) => {
        latest.current += 1;
        setIsFetching(false);
        onChange?.(event);
      }}
    />
  );
}
