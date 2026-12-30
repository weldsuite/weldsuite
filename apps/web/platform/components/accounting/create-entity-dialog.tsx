import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@weldsuite/ui/components/dialog';
import { Button } from '@weldsuite/ui/components/button';
import { Input } from '@weldsuite/ui/components/input';
import { Label } from '@weldsuite/ui/components/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@weldsuite/ui/components/select';
import { Loader2 } from 'lucide-react';
import { Tabs, TabsList, TabsTrigger } from '@weldsuite/ui/components/tabs';
import { LegalEntityPicker } from '@/components/legal-entity/legal-entity-picker';
import { useLegalEntities } from '@/hooks/queries/use-legal-entities-queries';
import { AddressFields } from '@/components/address/address-fields';
import { cleanPostalAddress, type PostalAddress } from '@/components/address/postal-address';
import { useTranslations } from '@weldsuite/i18n/client';
import { weldbooksApi } from '@/lib/api/weldbooks-client';
import { BooksLanguageField } from '@/components/accounting/books-language-field';
import { useCurrentAccountingEntity } from '@/hooks/use-current-accounting-entity';
import { booksLocale, defaultBooksLanguage, type BooksLanguage } from '@/lib/weldbooks/books-language';
import { useDocumentTexts } from '@/lib/weldbooks/use-document-texts';
import { useRouter } from '@/lib/router';
import { useI18n } from '@/lib/i18n/provider';
import { stripWorkspacePrefix } from '@/lib/workspace-url';

interface Jurisdiction {
  code: string;
  name: string;
  defaultLocale?: string;
  defaultCurrency?: string;
}

/** Example tax IDs and time zones; locale and currency come from the jurisdiction list. */
const JURISDICTION_HINTS: Record<string, { vatHint: string; timezone: string }> = {
  NL: { vatHint: 'NL123456789B01', timezone: 'Europe/Amsterdam' },
  BE: { vatHint: 'BE0123456749', timezone: 'Europe/Brussels' },
  DE: { vatHint: 'DE136695976', timezone: 'Europe/Berlin' },
  FR: { vatHint: 'FR44732829320', timezone: 'Europe/Paris' },
  IN: { vatHint: '27AABCU9603R1ZN', timezone: 'Asia/Kolkata' },
  BR: { vatHint: '11.222.333/0001-81', timezone: 'America/Sao_Paulo' },
};

function browserTimeZone(): string | undefined {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    return undefined;
  }
}

const CURRENCIES = ['EUR', 'USD', 'GBP', 'CHF', 'SEK', 'DKK', 'NOK', 'PLN', 'INR', 'BRL'];

/** The country of the business address that goes with a jurisdiction. */
const ADDRESS_COUNTRY: Record<string, string> = { NL: 'NL', BE: 'BE', DE: 'DE', FR: 'FR', IN: 'IN', BR: 'BR' };

/** A business address an invoice can print: street, city and country. */
function isUsableAddress(address: PostalAddress): boolean {
  return Boolean(address.line1?.trim() && address.city?.trim() && address.country?.trim());
}

/** The name of a jurisdiction in the list, in `sweep.weldbooks.createEntity`; another one has the name the API gives. */
const OPTIONS: Partial<Record<string, string>> = {
  NL: 'netherlandsOption',
  BE: 'belgiumOption',
  DE: 'germanyOption',
  FR: 'franceOption',
  IN: 'indiaOption',
  BR: 'brazilOption',
};

function jurisdictionLabel(j: Pick<Jurisdiction, 'code' | 'name'>, t: ReturnType<typeof useTranslations>): string {
  const option = OPTIONS[j.code];
  return option ? t(`sweep.weldbooks.createEntity.${option}`) : `${j.name} (${j.code})`;
}

const FALLBACK_JURISDICTIONS = [
  { code: 'NL', name: 'Netherlands' },
  { code: 'BE', name: 'Belgium' },
  { code: 'DE', name: 'Germany' },
  { code: 'FR', name: 'France' },
  { code: 'IN', name: 'India' },
  { code: 'BR', name: 'Brazil' },
];

/**
 * "Use an existing legal entity": the entity's name, address, tax numbers and bank
 * accounts already live in Settings → Legal entities, so only the entity is picked.
 * Entities that already have WeldBooks are left out. Rendered only in this mode,
 * so the legal-entities query runs only then.
 */
function ExistingEntityPicker({ value, onChange }: Readonly<{ value: string; onChange: (id: string) => void }>) {
  const { t } = useI18n();
  const tl = t.accounting.legalEntities;
  const { data: withBooks = [] } = useLegalEntities({ app: 'weldbooks' });
  return (
    <div className="space-y-2">
      <Label htmlFor="existing-legal-entity">{tl.label}</Label>
      <LegalEntityPicker
        id="existing-legal-entity"
        value={value}
        onChange={onChange}
        excludeIds={withBooks.map((e) => e.id)}
        emptyLabel={tl.noExisting}
      />
      <p className="text-xs text-muted-foreground">{tl.useExistingHint}</p>
    </div>
  );
}

interface CreateEntityDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Show "Welcome to WeldBooks" copy when this is the first entity. */
  firstEntity?: boolean;
}

/** The jurisdictions to choose from; the API's list comes after the dialog opens. */
function optionsOf(jurisdictions: Jurisdiction[]) {
  return jurisdictions.length > 0 ? jurisdictions : FALLBACK_JURISDICTIONS;
}

/**
 * Minimal create-entity flow. 3 inputs and a jurisdiction dropdown — everything else
 * is defaulted from the jurisdiction adapter. On success, the new entity is selected
 * automatically so the rest of the module is usable immediately.
 */
export function CreateEntityDialog({ open, onOpenChange, firstEntity }: Readonly<CreateEntityDialogProps>) {
  const t = useTranslations();
  const tus = useDocumentTexts().createEntity;
  const { t: tr, language } = useI18n();
  const tin = tr.weldbooksIn.address;
  const tbr = tr.weldbooksBr.entity;
  const router = useRouter();
  const queryClient = useQueryClient();
  const { setEntityId } = useCurrentAccountingEntity();

  const tl = tr.accounting.legalEntities;
  const [mode, setMode] = useState<'new' | 'existing'>('new');
  const [existingId, setExistingId] = useState('');
  const [name, setName] = useState('');
  const [jurisdictionCode, setJurisdictionCode] = useState('NL');
  const [baseCurrency, setBaseCurrency] = useState('EUR');
  const [booksLanguage, setBooksLanguage] = useState<BooksLanguage>(() => defaultBooksLanguage(language));
  const [vatNumber, setVatNumber] = useState('');
  const [address, setAddress] = useState<PostalAddress>({ country: ADDRESS_COUNTRY.NL });

  const { data: jurisdictions = [] } = useQuery<Jurisdiction[]>({
    queryKey: ['accounting', 'jurisdictions'],
    queryFn: async () => {
      const res = await weldbooksApi.get<{ data: Jurisdiction[] } | Jurisdiction[]>(
        '/accounting-entities/jurisdictions',
      );
      return Array.isArray(res) ? res : res.data ?? [];
    },
    enabled: open,
  });

  const selectedJurisdiction = jurisdictions.find((j) => j.code === jurisdictionCode);

  const createMutation = useMutation({
    mutationFn: async () => {
      // An existing legal entity brings its own name, country, currency, address and tax numbers.
      if (mode === 'existing') {
        return weldbooksApi.post<{ data: { id: string } } | { id: string }>('/accounting-entities', {
          legalEntityId: existingId,
          isDefault: true,
          seedDefaults: true,
        });
      }
      return weldbooksApi.post<{ data: { id: string } } | { id: string }>('/accounting-entities', {
        name,
        jurisdictionCode,
        baseCurrency,
        // Omitted locale falls back to the adapter's default on the server.
        locale: booksLocale(jurisdictionCode, booksLanguage) ?? selectedJurisdiction?.defaultLocale,
        timezone: JURISDICTION_HINTS[jurisdictionCode]?.timezone ?? browserTimeZone(),
        taxIdentifiers: vatNumber ? { vatNumber } : undefined,
        address: cleanPostalAddress(address),
        isDefault: true,
        seedDefaults: true,
      });
    },
    onSuccess: (res) => {
      const created = 'data' in res ? res.data : res;
      if (created?.id) setEntityId(created.id);
      queryClient.invalidateQueries({ queryKey: ['accounting'] });
      queryClient.invalidateQueries({ queryKey: ['legal-entities'] });
      setExistingId('');
      setMode('new');
      setName('');
      setVatNumber('');
      setAddress({ country: ADDRESS_COUNTRY[jurisdictionCode] ?? '' });
      onOpenChange(false);
    },
  });

  const vatHint = JURISDICTION_HINTS[jurisdictionCode]?.vatHint ?? '';
  const newMode = mode === 'new';
  const isIndia = jurisdictionCode === 'IN';
  // A US entity needs its legal form and tax classification, which the setup guide asks for.
  const isUs = newMode && jurisdictionCode === 'US';
  // A Brazilian entity needs its legal form, tax regime and state registration: the full form asks for them.
  const isBrazil = newMode && jurisdictionCode === 'BR';
  const needsFullSetup = isUs || isBrazil;
  const shortForm = newMode && !needsFullSetup;
  const startUsSetup = () => {
    onOpenChange(false);
    // The full form lives in settings; its back button returns to WeldBooks.
    sessionStorage.setItem('settings-return-url', stripWorkspacePrefix(globalThis.location.pathname));
    router.push('/settings/entities/add');
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md max-h-[90vh] overflow-y-auto" aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>
            {firstEntity ? t('sweep.weldbooks.createEntity.welcomeTitle') : t('sweep.weldbooks.createEntity.newEntityTitle')}
          </DialogTitle>
        </DialogHeader>

        <div className="space-y-4 py-2">
          <Tabs value={mode} onValueChange={(v) => setMode(v === 'existing' ? 'existing' : 'new')}>
            <TabsList className="grid w-full grid-cols-2">
              <TabsTrigger value="new">{tl.createNew}</TabsTrigger>
              <TabsTrigger value="existing">{tl.useExisting}</TabsTrigger>
            </TabsList>
          </Tabs>

          {!newMode && <ExistingEntityPicker value={existingId} onChange={setExistingId} />}

          {shortForm && (
          <div className="space-y-2">
            <Label htmlFor="entity-name">{t('sweep.weldbooks.createEntity.nameLabel')}</Label>
            <Input
              id="entity-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={jurisdictionCode === 'IN' ? 'WeldCorp Pvt Ltd' : 'WeldCorp BV'} // i18n-ignore: example company names
              autoFocus
            />
          </div>
          )}

          {newMode && (
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-2">
              <Label>{t('sweep.weldbooks.createEntity.jurisdictionLabel')}</Label>
              <Select
                value={jurisdictionCode}
                onValueChange={(v) => {
                  setJurisdictionCode(v);
                  const currency = jurisdictions.find((j) => j.code === v)?.defaultCurrency;
                  if (currency) setBaseCurrency(currency);
                  // The address country follows the jurisdiction until the user picks another one.
                  const previous = ADDRESS_COUNTRY[jurisdictionCode];
                  if (!address.country || address.country === previous) {
                    setAddress({ ...address, country: ADDRESS_COUNTRY[v] ?? address.country, state: '' });
                  }
                }}
              >
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {optionsOf(jurisdictions).map((j) => (
                    <SelectItem key={j.code} value={j.code}>
                      {jurisdictionLabel(j, t)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {shortForm && (
            <div className="space-y-2">
              <Label>{t('sweep.weldbooks.createEntity.currencyLabel')}</Label>
              <Select value={baseCurrency} onValueChange={setBaseCurrency}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {CURRENCIES.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            )}
          </div>
          )}

          {newMode && (
            <BooksLanguageField jurisdictionCode={jurisdictionCode} value={booksLanguage} onChange={setBooksLanguage} />
          )}

          {isUs && (
            <div className="rounded-md border border-border bg-muted/40 p-3 text-sm" data-testid="us-setup-notice">
              <p className="font-medium">{tus.usTitle}</p>
              <p className="mt-1 text-muted-foreground">{tus.usBody}</p>
            </div>
          )}

          {isBrazil && (
            <div className="rounded-md border border-border bg-muted/40 p-3 text-sm" data-testid="br-setup-notice">
              <p className="font-medium">{tbr.setupTitle}</p>
              <p className="mt-1 text-muted-foreground">{tbr.setupBody}</p>
            </div>
          )}

          {shortForm && (
          <div className="space-y-2">
            <Label htmlFor="entity-vat">
              {isIndia
                ? t('sweep.weldbooks.createEntity.gstinLabel')
                : t('sweep.weldbooks.createEntity.vatLabel')}{' '}
              <span className="text-muted-foreground">({t('sweep.weldbooks.createEntity.optional')})</span>
            </Label>
            <Input
              id="entity-vat"
              value={vatNumber}
              onChange={(e) => setVatNumber(e.target.value)}
              placeholder={
                vatHint ||
                (isIndia
                  ? t('sweep.weldbooks.createEntity.gstinPlaceholder')
                  : t('sweep.weldbooks.createEntity.vatPlaceholder'))
              }
            />
          </div>
          )}

          {shortForm && (
            <div className="space-y-3 rounded-md border border-border p-3" data-testid="entity-address">
              <div>
                <p className="text-sm font-medium">{tin.title}</p>
                <p className="text-xs text-muted-foreground">{tin.description}</p>
              </div>
              <AddressFields idPrefix="create-entity-address" value={address} onChange={setAddress} />
              {!isUsableAddress(address) && <p className="text-xs text-muted-foreground">{tin.required}</p>}
            </div>
          )}
        </div>

        {createMutation.isError ? (
          <p className="text-sm text-destructive">
            {(createMutation.error as Error)?.message ?? t('sweep.weldbooks.createEntity.createFailed')}
          </p>
        ) : null}

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={createMutation.isPending}>
            {t('sweep.weldbooks.cancel')}
          </Button>
          {needsFullSetup ? (
            <Button onClick={startUsSetup}>{isUs ? tus.usButton : tbr.setupButton}</Button>
          ) : (
            <Button onClick={() => createMutation.mutate()} disabled={
                createMutation.isPending ||
                (newMode ? !name || !isUsableAddress(address) : !existingId)
              }>
              {createMutation.isPending ? (
                <><Loader2 className="h-4 w-4 mr-1 animate-spin" />{t('sweep.weldbooks.createEntity.creating')}</>
              ) : (
                t('sweep.weldbooks.createEntity.createButton')
              )}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
