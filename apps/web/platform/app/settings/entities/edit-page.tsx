import { useMemo, useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { toast } from 'sonner';
import { Link, useNavigate, useParams, useSearch } from '@tanstack/react-router';
import { AlertCircle, ArrowLeft, Building2, Calculator } from 'lucide-react';
import { useCan } from '@weldsuite/permissions/react';
import { Button } from '@weldsuite/ui/components/button';
import { SettingsSaveBar } from '@/components/settings/settings-save-bar';
import { Card, CardContent, CardHeader, CardTitle } from '@weldsuite/ui/components/card';
import { InfoBanner } from '@weldsuite/ui/components/info-banner';
import { Input } from '@weldsuite/ui/components/input';
import { Label } from '@weldsuite/ui/components/label';
import { PageTabs, type PageTab } from '@weldsuite/ui/components/page-tabs';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@weldsuite/ui/components/select';
import { AddressFields } from '@/components/address/address-fields';
import { cleanPostalAddress, toPostalAddressFormValue, type PostalAddress } from '@/components/address/postal-address';
import {
  useAccountingEntity,
  useAccountingJurisdictions,
  useUpdateAccountingEntity,
} from '@/hooks/queries/use-accounting-queries';
import type { AccountingEntity, UpdateAccountingEntityInput } from '@/lib/api/domains/weldbooks';
import { normalizeAccountingAddress } from '@/lib/weldbooks/address';
import { DEFAULT_TERMINOLOGY, NO_JURISDICTION_FEATURES, usesIban } from '@/lib/weldbooks/jurisdiction';
import { useTerminologyLabels } from '@/lib/weldbooks/use-jurisdiction';
import { entityTypesFor } from '@/lib/weldbooks/entity-types';
import { classificationsOf, isUsJurisdictionCode, type UsEntityTypeSummary } from '@/lib/weldbooks/us-entity';
import { useI18n } from '@/lib/i18n/provider';
import {
  formatOmzetbelastingnummerInput,
  isOmzetbelastingnummer,
  isValidIban,
  maskedOmzetbelastingnummer,
  normalizeCep,
} from '@/lib/weldbooks/identifiers';
import {
  DEFAULT_BR_VALUES,
  brEntityPayload,
  brValuesFromEntity,
  validBrRegime,
  type BrEntityValues,
} from '@/lib/weldbooks/br-entity';
import { WeldbooksEntitySettings } from '@/app/weldbooks/settings/entity-settings';
import { LockDatesCard } from './components/lock-dates-card';
import { NumberingCard } from './components/numbering-card';
import { LockExceptionsCard } from './components/lock-exceptions-card';
import { RemapTaxLinesDialog } from './components/remap-tax-lines-dialog';
import { BrEntityCards } from './components/br-entity-cards';
import { addBrEntityIssues, brFieldErrors, type BrEntityErrorMessages } from './components/br-entity-form';
import { SsnField } from './components/ssn-field';
import { UsEntityCards, usFieldErrors } from './components/us-entity-cards';
import {
  DEFAULT_US_VALUES,
  createUsEntitySchema,
  einPayload,
  ssnPayload,
  usPayload,
  usValuesFromEntity,
  type UsEntityValues,
} from './components/us-entity-form';
import { SettingsEntityFormSkeleton } from '@/app/settings/skeletons';

const NO_ENTITY_TYPE = '__none__';

const addressSchema = z.object({
  line1: z.string().optional(),
  line2: z.string().optional(),
  city: z.string().optional(),
  state: z.string().optional(),
  postalCode: z.string().optional(),
  country: z.string().optional(),
  county: z.string().optional(),
});

interface EntitySchemaMessages {
  nameRequired: string;
  invalidEmail: string;
  entityTypeRequired: string;
  classificationRequired: string;
  einInvalidFormat: string;
  einInvalidPrefix: string;
  ssnInvalid: string;
  ibanInvalid: string;
  ownerVatNumberInvalid: string;
  br: BrEntityErrorMessages;
}

/** `ownCompanyFields`: the form shows the address and contact fields, so what they hold is checked. */
function createEntitySchema(messages: EntitySchemaMessages, isUs: boolean, isBr: boolean, ownCompanyFields: boolean) {
  // The US values are only checked on a US entity; other jurisdictions carry unused defaults.
  const us: z.ZodType<UsEntityValues, UsEntityValues> = isUs
    ? createUsEntitySchema(messages, { requireType: false })
    : z.custom<UsEntityValues>();
  return z
    .object({
    name: z.string().trim().min(1, messages.nameRequired),
    legalName: z.string().optional(),
    entityType: z.string(),
    fiscalYearStart: z.string(),
    address: addressSchema,
    email: ownCompanyFields
      ? z.string().trim().email(messages.invalidEmail).optional().or(z.literal(''))
      : z.string().optional(),
    phone: z.string().optional(),
    website: z.string().optional(),
    bankName: z.string().optional(),
    // Length for the country and the mod-97 check digits ("NL00 BANK 1234" is no IBAN).
    iban: z
      .string()
      .optional()
      .refine((value) => !value?.trim() || isValidIban(value), messages.ibanInvalid),
    bic: z.string().optional(),
    accountNumber: z.string().optional(),
    routingNumber: z.string().optional(),
    taxId: z.string().optional(),
    registrationNumber: z.string().optional(),
    // NL: a new omzetbelastingnummer of a sole trader; empty keeps the stored one.
    ownerVatNumber: z
      .string()
      .refine((value) => !value || isOmzetbelastingnummer(value), messages.ownerVatNumberInvalid),
    clearOwnerVatNumber: z.boolean(),
    us,
    br: z.custom<BrEntityValues>(),
  })
  .superRefine((values, ctx) => {
    if (!isBr) return;
    // The CNPJ and the state registration are the entity's tax identifiers; the rest of the BR fields sit in `br`.
    addBrEntityIssues(
      ctx,
      values.br,
      { entityType: values.entityType, cnpj: values.taxId ?? '', ie: values.registrationNumber ?? '' },
      messages.br,
      { br: ['br'], cnpj: ['taxId'], ie: ['registrationNumber'] },
    );
    const cep = values.address.postalCode?.trim();
    if (ownCompanyFields && cep && !normalizeCep(cep)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['address', 'postalCode'], message: messages.br.cep });
    }
  });
}

type EntityFormValues = z.infer<ReturnType<typeof createEntitySchema>>;

function trimmed(value: string | undefined): string {
  return value?.trim() ?? '';
}

/** Only the non-blank values, so a cleared field is dropped from the object. */
function compact<T extends Record<string, string | undefined>>(record: T): Partial<Record<keyof T, string>> {
  const out: Partial<Record<keyof T, string>> = {};
  for (const [key, value] of Object.entries(record) as Array<[keyof T, string | undefined]>) {
    const v = value?.trim();
    if (v) out[key] = v;
  }
  return out;
}

/**
 * An entity's address is in its own country: without one the form would offer a free-text state
 * (US) or no GST state picker (India), so the country defaults from the jurisdiction.
 */
const ADDRESS_COUNTRY_BY_JURISDICTION: Record<string, string> = { US: 'US', NL: 'NL', BE: 'BE', DE: 'DE', FR: 'FR', IN: 'IN', BR: 'BR' };

function usAddressDefaults(address: PostalAddress, jurisdictionCode: string): PostalAddress {
  const country = ADDRESS_COUNTRY_BY_JURISDICTION[jurisdictionCode?.toUpperCase()];
  return country && !address.country?.trim() ? { ...address, country } : address;
}

function toFormValues(
  entity: AccountingEntity,
  taxIdField: 'vatNumber' | 'einOrSsn',
  usEntityTypes: readonly UsEntityTypeSummary[] | undefined,
): EntityFormValues {
  const ids = entity.taxIdentifiers ?? {};
  return {
    name: entity.name ?? '',
    legalName: entity.legalName ?? '',
    entityType: entity.entityType || NO_ENTITY_TYPE,
    fiscalYearStart: String(entity.fiscalYearStart ?? 1),
    address: usAddressDefaults(toPostalAddressFormValue(normalizeAccountingAddress(entity.address)), entity.jurisdictionCode),
    email: entity.contact?.email ?? '',
    phone: entity.contact?.phone ?? '',
    website: entity.contact?.website ?? '',
    bankName: entity.bankDetails?.bankName ?? '',
    iban: entity.bankDetails?.iban ?? '',
    bic: entity.bankDetails?.bic ?? '',
    accountNumber: entity.bankDetails?.accountNumber ?? '',
    routingNumber: entity.bankDetails?.routingNumber ?? '',
    taxId: ids[taxIdField] ?? '',
    registrationNumber: ids.registrationNumber ?? '',
    ownerVatNumber: '',
    clearOwnerVatNumber: false,
    us: isUsJurisdictionCode(entity.jurisdictionCode) ? usValuesFromEntity(entity, usEntityTypes) : DEFAULT_US_VALUES,
    br: entity.jurisdictionCode?.toUpperCase() === 'BR' ? brValuesFromEntity(entity) : DEFAULT_BR_VALUES,
  };
}

type TaxIdentifiersInput = NonNullable<UpdateAccountingEntityInput['taxIdentifiers']>;

interface EntityPayloadOptions {
  isUs: boolean;
  isBr: boolean;
  ibanBanking: boolean;
  taxIdField: 'vatNumber' | 'einOrSsn';
  /** Whether the form changed them: Legal entities keeps more of an address and a contact than this form knows. */
  addressChanged: boolean;
  contactChanged: boolean;
}

/**
 * Send a tax identifier only when it changed: the server validates every
 * identifier it receives against the jurisdiction (an untouched empty
 * GSTIN would fail), and a cleared one is sent as '' to remove it.
 */
function changedTaxIdentifiers(
  values: EntityFormValues,
  entity: AccountingEntity,
  { isUs, taxIdField }: Pick<EntityPayloadOptions, 'isUs' | 'taxIdField'>,
): TaxIdentifiersInput {
  const ids = entity.taxIdentifiers ?? {};
  const taxIdentifiers: TaxIdentifiersInput = {};
  if (isUs) {
    const ein = einPayload(values.us) ?? '';
    if (ein !== (ids.einOrSsn ?? ids.vatNumber ?? '')) taxIdentifiers.einOrSsn = ein;
    if (trimmed(values.us.stateTaxId) !== (ids.registrationNumber ?? '')) {
      taxIdentifiers.registrationNumber = trimmed(values.us.stateTaxId);
    }
  } else {
    if (trimmed(values.taxId) !== (ids[taxIdField] ?? '')) taxIdentifiers[taxIdField] = trimmed(values.taxId);
    if (trimmed(values.registrationNumber) !== (ids.registrationNumber ?? '')) {
      taxIdentifiers.registrationNumber = trimmed(values.registrationNumber);
    }
  }
  return taxIdentifiers;
}

/** The bank details of the form; the fields of the other banking style keep what is stored. */
function bankDetailsPayload(values: EntityFormValues, entity: AccountingEntity, ibanBanking: boolean) {
  return ibanBanking
    ? compact({
        bankName: values.bankName,
        iban: values.iban?.replace(/\s+/g, '').toUpperCase(),
        bic: values.bic?.toUpperCase(),
        accountNumber: entity.bankDetails?.accountNumber,
        routingNumber: entity.bankDetails?.routingNumber,
      })
    : compact({
        bankName: values.bankName,
        accountNumber: values.accountNumber,
        routingNumber: values.routingNumber,
        iban: entity.bankDetails?.iban,
        bic: entity.bankDetails?.bic,
      });
}

/** The BR settings of the form, without the identifiers (those go through `taxIdentifiers`). */
function brSettingsOnly(br: BrEntityValues) {
  const { taxIdentifiers, ...brPayload } = brEntityPayload(br, {});
  return brPayload;
}

/** A new or removed omzetbelastingnummer; only filled on an NL entity, whose form has the field. */
function ownerVatNumberPayload(values: EntityFormValues): Pick<UpdateAccountingEntityInput, 'ssn'> {
  if (values.ownerVatNumber) return { ssn: values.ownerVatNumber };
  return values.clearOwnerVatNumber ? { ssn: null } : {};
}

/** The update body of the entity form. */
function entityUpdatePayload(
  values: EntityFormValues,
  entity: AccountingEntity,
  { isUs, isBr, ibanBanking, taxIdField, addressChanged, contactChanged }: EntityPayloadOptions,
): UpdateAccountingEntityInput {
  const taxIdentifiers = changedTaxIdentifiers(values, entity, { isUs, taxIdField });

  const payload: UpdateAccountingEntityInput = {
    name: values.name.trim(),
    legalName: trimmed(values.legalName),
    ...(addressChanged ? { address: cleanPostalAddress(values.address) ?? {} } : {}),
    ...(contactChanged
      ? { contact: compact({ email: values.email, phone: values.phone, website: values.website }) }
      : {}),
    bankDetails: bankDetailsPayload(values, entity, ibanBanking),
  };
  if (isUs) {
    Object.assign(payload, usPayload(values.us));
    const ssn = ssnPayload(values.us);
    if (ssn !== undefined) payload.ssn = ssn;
  } else {
    payload.fiscalYearStart = Number(values.fiscalYearStart);
    if (values.entityType !== NO_ENTITY_TYPE) payload.entityType = values.entityType;
    Object.assign(payload, ownerVatNumberPayload(values));
  }
  if (isBr) {
    // Regime, municipality, ISS, Pix ... : the CNPJ and the state registration went with the identifiers above.
    Object.assign(payload, brSettingsOnly(values.br));
    const cep = values.address.postalCode ? normalizeCep(values.address.postalCode) : undefined;
    if (cep && payload.address) payload.address = { ...payload.address, postalCode: cep };
  }
  if (Object.keys(taxIdentifiers).length > 0) payload.taxIdentifiers = taxIdentifiers;
  return payload;
}

type EntityTab = 'details' | 'weldbooks';

export default function EditEntityPage() {
  const { id } = useParams({ strict: false }) as { id: string };
  const search: { tab?: string } = useSearch({ strict: false });
  const navigate = useNavigate();
  const { t, language } = useI18n();
  const te = t.accounting.entityEdit;
  const activeTab: EntityTab = search.tab === 'weldbooks' ? 'weldbooks' : 'details';
  const entityQuery = useAccountingEntity(id);
  const { data: jurisdictions } = useAccountingJurisdictions();
  const canUpdate = useCan('entities:update');
  const canRevealTaxIds = useCan('tax_ids:reveal');
  const canSeeLegalEntities = useCan('legal_entities:read');

  const entity = entityQuery.data;
  const jurisdictionCode = entity?.jurisdictionCode?.toUpperCase() ?? null;
  const jurisdiction = jurisdictions?.find((j) => j.code.toUpperCase() === jurisdictionCode) ?? null;
  const terminology = jurisdiction?.terminology ?? DEFAULT_TERMINOLOGY;
  const labels = useTerminologyLabels(terminology);

  if (entityQuery.isLoading) return <SettingsEntityFormSkeleton />;

  if (entityQuery.isError) {
    return (
      <div className="flex flex-col items-center justify-center gap-3 p-8 text-center">
        <AlertCircle className="h-8 w-8 text-destructive" aria-hidden />
        <p className="text-sm text-muted-foreground">{te.loadError}</p>
        <Button variant="outline" size="sm" onClick={() => void entityQuery.refetch()}>
          {t.accounting.layout.retry}
        </Button>
      </div>
    );
  }

  if (!entity) {
    return (
      <div className="space-y-2">
        <p className="text-muted-foreground">{te.notFound}</p>
        <Link to="/settings/entities">
          <Button variant="link" className="px-0">{te.back}</Button>
        </Link>
      </div>
    );
  }

  const tabs: PageTab[] = [
    { id: 'details', label: te.tabs.details, icon: Building2 },
    { id: 'weldbooks', label: te.tabs.weldbooks, icon: Calculator },
  ];

  // The details tab is the default, so only the WeldBooks tab is named in the URL.
  function setTab(tab: string) {
    navigate({
      to: '/settings/entities/$id/edit',
      params: { id },
      search: tab === 'weldbooks' ? { tab } : {},
    });
  }

  return (
    <div className="space-y-6">
      <div className="flex items-start gap-3">
        <Link to="/settings/entities">
          <Button variant="ghost" size="icon" aria-label={te.back}>
            <ArrowLeft className="h-4 w-4" />
          </Button>
        </Link>
        <div>
          <h1 className="text-2xl font-semibold">{te.title.replace('{name}', entity.name)}</h1>
          <p className="text-sm text-muted-foreground">
            {activeTab === 'weldbooks' ? te.weldbooksDescription : te.description}
          </p>
        </div>
      </div>

      <PageTabs tabs={tabs} activeTab={activeTab} onTabChange={setTab} />

      {activeTab === 'weldbooks' && (
        <WeldbooksEntitySettings entity={entity} features={jurisdiction?.features ?? NO_JURISDICTION_FEATURES} />
      )}

      {/* Hidden rather than unmounted, so unsaved changes survive a look at the WeldBooks tab. */}
      <div hidden={activeTab !== 'details'} className="space-y-6">
        {!canUpdate && (
          <p className="rounded-md border bg-muted/40 px-3 py-2 text-sm text-muted-foreground">{te.readOnly}</p>
        )}

        <EntityDetailsForm
          key={entity.id}
          entity={entity}
          active={activeTab === 'details'}
          canUpdate={canUpdate}
          canRevealTaxIds={canRevealTaxIds}
          canSeeLegalEntities={canSeeLegalEntities}
          language={language || 'en'}
          taxIdField={terminology.taxId === 'ein' ? 'einOrSsn' : 'vatNumber'}
          taxIdLabel={labels.taxId}
          taxIdIsEin={terminology.taxId === 'ein'}
          registrationLabel={labels.registrationId}
          jurisdictionName={jurisdiction ? `${jurisdiction.name} (${jurisdiction.code})` : entity.jurisdictionCode}
          usEntityTypes={jurisdiction?.entityTypes}
        />

        <NumberingCard entityId={entity.id} canUpdate={canUpdate} />
        <LockDatesCard entity={entity} canUpdate={canUpdate} />
        <LockExceptionsCard entityId={entity.id} canUpdate={canUpdate} />
      </div>
    </div>
  );
}

interface EntityDetailsFormProps {
  entity: AccountingEntity;
  /** The details tab is open: the form stays mounted on the other tab, its save bar does not. */
  active: boolean;
  canUpdate: boolean;
  canRevealTaxIds: boolean;
  /** The address and contact details are edited in Legal entities; only who can't open that edits them here. */
  canSeeLegalEntities: boolean;
  language: string;
  taxIdField: 'vatNumber' | 'einOrSsn';
  taxIdLabel: string;
  taxIdIsEin: boolean;
  registrationLabel: string;
  jurisdictionName: string;
  usEntityTypes: UsEntityTypeSummary[] | undefined;
}

function EntityDetailsForm({
  entity,
  active,
  canUpdate,
  canRevealTaxIds,
  canSeeLegalEntities,
  language,
  taxIdField,
  taxIdLabel,
  taxIdIsEin,
  registrationLabel,
  jurisdictionName,
  usEntityTypes,
}: Readonly<EntityDetailsFormProps>) {
  const { t } = useI18n();
  const te = t.accounting.entityEdit;
  const tu = t.weldbooksUs.setup.entity;
  const entityTypeLabels = t.accounting.entityTypes;
  const updateEntity = useUpdateAccountingEntity();
  const isUs = isUsJurisdictionCode(entity.jurisdictionCode);
  const isBr = entity.jurisdictionCode?.toUpperCase() === 'BR';
  const isNl = entity.jurisdictionCode?.toUpperCase() === 'NL';
  const tn = t.weldbooksNl.soleTrader;
  const [remap, setRemap] = useState<{ formLabel: string | null } | null>(null);
  // The books rest on the fiscal year once there are postings or generated periods.
  const lockedBy = entity.hasPostings ? te.fiscalYearLockedPostings : te.fiscalYearLockedPeriods;
  const fiscalYearLockedReason = entity.fiscalYearLocked ? lockedBy : null;

  const schema = useMemo(
    () =>
      createEntitySchema(
        {
          nameRequired: te.nameRequired,
          invalidEmail: te.invalidEmail,
          entityTypeRequired: tu.entityTypeRequired,
          classificationRequired: tu.classificationRequired,
          einInvalidFormat: tu.einInvalidFormat,
          einInvalidPrefix: tu.einInvalidPrefix,
          ssnInvalid: tu.ssnInvalid,
          ibanInvalid: t.accounting.contacts.ibanInvalid,
          ownerVatNumberInvalid: tn.numberInvalid,
          br: t.weldbooksBr.entity.errors as BrEntityErrorMessages,
        },
        isUs,
        isBr,
        !canSeeLegalEntities,
      ),
    [canSeeLegalEntities, isBr, t.weldbooksBr.entity.errors, t.accounting.contacts.ibanInvalid, te.nameRequired, te.invalidEmail, tu.entityTypeRequired, tu.classificationRequired, tu.einInvalidFormat, tu.einInvalidPrefix, tu.ssnInvalid, tn.numberInvalid, isUs],
  );
  const initial = useMemo(() => toFormValues(entity, taxIdField, usEntityTypes), [entity, taxIdField, usEntityTypes]);

  const form = useForm<EntityFormValues>({
    resolver: zodResolver(schema),
    values: initial,
    resetOptions: { keepDirtyValues: true },
  });

  const ibanBanking = usesIban(entity.jurisdictionCode);
  const entityTypes = entityTypesFor(entity.jurisdictionCode, entity.entityType);
  const months = useMemo(() => {
    const fmt = new Intl.DateTimeFormat(language, { month: 'long', timeZone: 'UTC' });
    return Array.from({ length: 12 }, (_, i) => ({
      value: String(i + 1),
      label: fmt.format(new Date(Date.UTC(2026, i, 1))),
    }));
  }, [language]);
  const disabled = !canUpdate || updateEntity.isPending;

  // Read while rendering: react-hook-form only tracks what a render reads.
  const { dirtyFields, errors } = form.formState;

  const submit = async (values: EntityFormValues) => {
    const payload = entityUpdatePayload(values, entity, {
      isUs,
      isBr,
      ibanBanking,
      taxIdField,
      addressChanged: Boolean(dirtyFields.address),
      contactChanged: Boolean(dirtyFields.email || dirtyFields.phone || dirtyFields.website),
    });

    try {
      const res = await updateEntity.mutateAsync({ id: entity.id, data: payload });
      // Start from what the server stored: the SSN field is write-only and must not keep what was typed.
      form.reset(toFormValues(res.data, taxIdField, usEntityTypes), { keepDirtyValues: false });
      if (res.data.taxLineRemapNeeded) {
        const formLabel =
          classificationsOf(usEntityTypes, res.data.entityType).find((c) => c.value === res.data.taxClassification)
            ?.formLabel ?? null;
        toast.success(tu.savedRemap);
        setRemap({ formLabel });
      } else {
        toast.success(te.saved);
      }
    } catch (err) {
      // e.g. an invalid VAT number / GSTIN / EIN for this jurisdiction.
      toast.error(te.saveFailed, { description: err instanceof Error ? err.message : undefined });
    }
  };

  const state = form.watch('address.state');
  const entityType = form.watch('entityType');
  // Only a sole trader files VAT under another number than their VAT ID.
  const hasOwnerVatNumber = isNl && (entityType === 'sole' || entityType === NO_ENTITY_TYPE || Boolean(entity.hasSsn));

  return (
    <>
      <form id="entity-details" onSubmit={form.handleSubmit(submit)} className="space-y-6">
        <Card>
          <CardHeader>
            <CardTitle>{te.general}</CardTitle>
          </CardHeader>
          <CardContent className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label htmlFor="entity-name">{te.name} *</Label>
              <Input id="entity-name" disabled={disabled} aria-describedby="entity-name-help" {...form.register('name')} />
              <p id="entity-name-help" className="text-xs text-muted-foreground">{te.nameHelp}</p>
              {errors.name && <p className="text-sm text-destructive">{errors.name.message}</p>}
            </div>
            <div className="space-y-2">
              <Label htmlFor="entity-legalName">{te.legalName}</Label>
              <Input
                id="entity-legalName"
                disabled={disabled}
                aria-describedby="entity-legalName-help"
                {...form.register('legalName')}
              />
              <p id="entity-legalName-help" className="text-xs text-muted-foreground">{te.legalNameHelp}</p>
            </div>
            {!isUs && (
              <>
                <div className="space-y-2">
                  <Label htmlFor="entity-type">{te.entityType}</Label>
                  <Controller
                    control={form.control}
                    name="entityType"
                    render={({ field }) => (
                      <Select
                        value={field.value}
                        onValueChange={(next) => {
                          field.onChange(next);
                          // The legal form decides which tax regimes exist: keep the regime when it still fits.
                          if (isBr) {
                            const current = form.getValues('br');
                            form.setValue('br', { ...current, regime: validBrRegime(next, current.regime) }, { shouldDirty: true });
                          }
                        }}
                        disabled={disabled}
                      >
                        <SelectTrigger id="entity-type">
                          <SelectValue placeholder={te.selectEntityType} />
                        </SelectTrigger>
                        <SelectContent>
                          {field.value === NO_ENTITY_TYPE && (
                            <SelectItem value={NO_ENTITY_TYPE}>{te.selectEntityType}</SelectItem>
                          )}
                          {entityTypes.map((type) => (
                            <SelectItem key={type} value={type}>
                              {entityTypeLabels[type]}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    )}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="entity-fiscalYearStart">{te.fiscalYearStart}</Label>
                  <Controller
                    control={form.control}
                    name="fiscalYearStart"
                    render={({ field }) => (
                      <Select value={field.value} onValueChange={field.onChange} disabled={disabled || Boolean(fiscalYearLockedReason)}>
                        <SelectTrigger id="entity-fiscalYearStart">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {months.map((month) => (
                            <SelectItem key={month.value} value={month.value}>
                              {month.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    )}
                  />
                  {fiscalYearLockedReason && (
                    <p className="text-xs text-muted-foreground" data-testid="fiscal-year-locked">{fiscalYearLockedReason}</p>
                  )}
                </div>
              </>
            )}
            <div className="space-y-1">
              <p className="text-sm font-medium">{te.jurisdiction}</p>
              <p className="text-sm text-muted-foreground">{jurisdictionName}</p>
            </div>
            <div className="space-y-1">
              <p className="text-sm font-medium">{te.baseCurrency}</p>
              <p className="text-sm text-muted-foreground">{entity.baseCurrency}</p>
              {entity.baseSettingsLocked && <p className="text-xs text-muted-foreground">{te.baseSettingsLocked}</p>}
            </div>
          </CardContent>
        </Card>

        {isBr && (
          <Controller
            control={form.control}
            name="br"
            render={({ field }) => (
              <BrEntityCards
                idPrefix="entity-br"
                value={field.value}
                onChange={field.onChange}
                errors={brFieldErrors(errors.br)}
                entityType={form.watch('entityType')}
                disabled={disabled}
                onUfChange={(uf) => {
                  const address = form.getValues('address');
                  if (!address.state) form.setValue('address', { ...address, state: uf }, { shouldDirty: true });
                }}
              />
            )}
          />
        )}

        {isUs && (
          <Controller
            control={form.control}
            name="us"
            render={({ field }) => (
              <UsEntityCards
                idPrefix="entity-us"
                value={field.value}
                onChange={field.onChange}
                errors={usFieldErrors(errors.us)}
                entityTypes={usEntityTypes ?? []}
                disabled={disabled}
                entity={entity}
                state={state}
                canRevealTaxIds={canRevealTaxIds}
                fiscalYearLockedReason={fiscalYearLockedReason}
              />
            )}
          />
        )}

        {canSeeLegalEntities ? (
          <InfoBanner
            variant="neutral"
            title={te.companyDetailsTitle}
            action={
              <Button variant="outline" size="sm" asChild>
                <Link to="/settings/legal-entities/$id" params={{ id: entity.id }}>
                  {te.openLegalEntity}
                </Link>
              </Button>
            }
          >
            {te.companyDetailsDescription}
          </InfoBanner>
        ) : (
          <>
            <Card>
              <CardHeader>
                <CardTitle>{te.address}</CardTitle>
              </CardHeader>
              <CardContent>
                <Controller
                  control={form.control}
                  name="address"
                  render={({ field }) => (
                    <AddressFields idPrefix="entity-address" value={field.value} onChange={field.onChange} disabled={disabled} />
                  )}
                />
                {errors.address?.postalCode?.message && (
                  <p className="mt-2 text-sm text-destructive">{errors.address.postalCode.message}</p>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>{te.contact}</CardTitle>
              </CardHeader>
              <CardContent className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label htmlFor="entity-email">{te.email}</Label>
                  <Input id="entity-email" type="email" disabled={disabled} {...form.register('email')} />
                  {errors.email && <p className="text-sm text-destructive">{errors.email.message}</p>}
                </div>
                <div className="space-y-2">
                  <Label htmlFor="entity-phone">{te.phone}</Label>
                  <Input id="entity-phone" type="tel" disabled={disabled} {...form.register('phone')} />
                </div>
                <div className="space-y-2 sm:col-span-2">
                  <Label htmlFor="entity-website">{te.website}</Label>
                  <Input id="entity-website" type="url" disabled={disabled} {...form.register('website')} />
                </div>
              </CardContent>
            </Card>
          </>
        )}

        {!isUs && (
          <Card>
            <CardHeader>
              <CardTitle>{te.taxIdentifiers}</CardTitle>
            </CardHeader>
            <CardContent className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="entity-taxId">{taxIdLabel}</Label>
                <Input
                  id="entity-taxId"
                  disabled={disabled}
                  aria-describedby={taxIdIsEin ? 'entity-taxId-help' : undefined}
                  {...form.register('taxId')}
                />
                {errors.taxId && <p className="text-sm text-destructive">{errors.taxId.message}</p>}
                {taxIdIsEin && (
                  <p id="entity-taxId-help" className="text-xs text-muted-foreground">{te.einHelp}</p>
                )}
              </div>
              <div className="space-y-2">
                <Label htmlFor="entity-registrationNumber">{registrationLabel}</Label>
                <Input id="entity-registrationNumber" disabled={disabled} {...form.register('registrationNumber')} />
                {errors.registrationNumber && <p className="text-sm text-destructive">{errors.registrationNumber.message}</p>}
              </div>
              {hasOwnerVatNumber && (
                <div className="sm:col-span-2">
                  <SsnField
                    id="entity-ownerVatNumber"
                    entityId={entity.id}
                    hasSsn={entity.hasSsn ?? false}
                    last4={entity.ssnLast4 ?? null}
                    value={form.watch('ownerVatNumber')}
                    clearSsn={form.watch('clearOwnerVatNumber')}
                    error={errors.ownerVatNumber?.message}
                    disabled={disabled}
                    canReveal={canRevealTaxIds}
                    onChange={(patch) => {
                      const options = { shouldDirty: true, shouldValidate: form.formState.isSubmitted };
                      if (patch.ssn !== undefined) form.setValue('ownerVatNumber', patch.ssn, options);
                      if (patch.clearSsn !== undefined) form.setValue('clearOwnerVatNumber', patch.clearSsn, options);
                    }}
                    kind={{
                      label: tn.number,
                      placeholder: '123456782B01',
                      help: tn.numberHelp,
                      willBeRemoved: tn.numberWillBeRemoved,
                      revealFailed: tn.numberRevealFailed,
                      format: formatOmzetbelastingnummerInput,
                      mask: maskedOmzetbelastingnummer,
                      letters: true,
                    }}
                  />
                </div>
              )}
            </CardContent>
          </Card>
        )}

        <Card>
          <CardHeader>
            <CardTitle>{te.bankDetails}</CardTitle>
          </CardHeader>
          <CardContent className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-2 sm:col-span-2">
              <Label htmlFor="entity-bankName">{te.bankName}</Label>
              <Input id="entity-bankName" disabled={disabled} {...form.register('bankName')} />
            </div>
            {ibanBanking ? (
              <>
                <div className="space-y-2">
                  <Label htmlFor="entity-iban">{te.iban}</Label>
                  <Input
                    id="entity-iban"
                    disabled={disabled}
                    aria-invalid={Boolean(form.formState.errors.iban)}
                    {...form.register('iban')}
                  />
                  {form.formState.errors.iban && (
                    <p className="text-sm text-destructive">{form.formState.errors.iban.message}</p>
                  )}
                </div>
                <div className="space-y-2">
                  <Label htmlFor="entity-bic">{te.bic}</Label>
                  <Input id="entity-bic" disabled={disabled} {...form.register('bic')} />
                </div>
              </>
            ) : (
              <>
                <div className="space-y-2">
                  <Label htmlFor="entity-accountNumber">{isBr ? t.weldbooksBr.entity.conta : te.accountNumber}</Label>
                  <Input
                    id="entity-accountNumber"
                    inputMode="numeric"
                    autoComplete="off"
                    disabled={disabled}
                    {...form.register('accountNumber')}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="entity-routingNumber">{isBr ? t.weldbooksBr.entity.agencia : te.routingNumber}</Label>
                  <Input
                    id="entity-routingNumber"
                    inputMode="numeric"
                    autoComplete="off"
                    disabled={disabled}
                    aria-describedby={isUs ? 'entity-routingNumber-help' : undefined}
                    {...form.register('routingNumber')}
                  />
                  {isUs && (
                    <p id="entity-routingNumber-help" className="text-xs text-muted-foreground">
                      {te.routingNumberHelp}
                    </p>
                  )}
                </div>
              </>
            )}
          </CardContent>
        </Card>

        {canUpdate && active && (
          <SettingsSaveBar
            formId="entity-details"
            dirty={form.formState.isDirty}
            saving={updateEntity.isPending}
            onCancel={() => form.reset(initial, { keepDirtyValues: false })}
            saveLabel={te.save}
          />
        )}
      </form>

      <RemapTaxLinesDialog
        entityId={entity.id}
        formLabel={remap?.formLabel}
        open={remap !== null}
        onOpenChange={(open) => {
          if (!open) setRemap(null);
        }}
      />
    </>
  );
}
