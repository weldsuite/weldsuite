import { useMemo, useState } from 'react';
import { useForm, type Resolver } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Loader2, Pencil, Plus } from 'lucide-react';
import { toast } from 'sonner';
import type {
  RegistrationIdentity,
  RegistrationIdentityDetail,
  RegistrationIdentityType,
  RegistrationProblem,
  RegistrationRequirement,
} from '@weldsuite/app-api-client/schemas/phone-number-registration';
import { Button } from '@weldsuite/ui/components/button';
import { ErrorBanner } from '@weldsuite/ui/components/error-banner';
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from '@weldsuite/ui/components/form';
import { InfoBanner } from '@weldsuite/ui/components/info-banner';
import { Input } from '@weldsuite/ui/components/input';
import { InlineSpinner } from '@weldsuite/ui/components/page-loader';
import { RadioGroup, RadioGroupItem } from '@weldsuite/ui/components/radio-group';
import { fillTemplate } from '@weldsuite/ui/lib/ui-text';
import { getTranslations } from '@/lib/i18n';
import {
  useCreateRegistrationIdentity,
  useRegistrationIdentities,
  useRegistrationIdentity,
  useUpdateRegistrationIdentity,
} from '@/hooks/queries/use-phone-number-registration-queries';
import {
  allowedIdentityTypes,
  buildIdentitySchema,
  identityCountryIsFixed,
  identityFields,
  toIdentityInput,
  unsupportedIdentityFields,
  type IdentityField,
  type IdentityFieldKey,
} from '@/lib/telephony/registration';
import { localizedCountryName } from './countries';
import { ProblemList } from './problem-list';

type IdentityValues = Record<string, string>;

const AUTOCOMPLETE: Partial<Record<IdentityFieldKey, string>> = {
  firstName: 'given-name',
  lastName: 'family-name',
  phoneNumber: 'tel',
  companyName: 'organization',
  contactEmail: 'email',
  birthDate: 'bday',
};

interface IdentityFormProps {
  requirement: RegistrationRequirement;
  type: RegistrationIdentityType;
  /** Set to edit that identity, filled in from what the carrier holds. */
  editing: RegistrationIdentityDetail | null;
  onSaved: (identity: RegistrationIdentity) => void;
  onCancel?: () => void;
}

/** The input type of a field: email and phone fields get their own keyboards. */
function inputType(field: IdentityField): 'email' | 'tel' | 'text' {
  if (field.kind === 'email' || field.kind === 'tel') return field.kind;
  return 'text';
}

function identityDefaults(
  fields: readonly IdentityField[],
  editing: RegistrationIdentityDetail | null,
  fixedCountry: string | null,
): IdentityValues {
  const values: IdentityValues = {};
  for (const field of fields) {
    const existing = editing ? editing[field.key] : undefined;
    values[field.key] = typeof existing === 'string' ? existing : '';
  }
  if ('countryCode' in values && !values.countryCode && fixedCountry) values.countryCode = fixedCountry;
  return values;
}

function IdentityForm({ requirement, type, editing, onSaved, onCancel }: Readonly<IdentityFormProps>) {
  const t = getTranslations('settings').phoneNumbers.newNumber.identity;
  const createIdentity = useCreateRegistrationIdentity();
  const updateIdentity = useUpdateRegistrationIdentity();
  const fixedCountry = identityCountryIsFixed(requirement, type) ? requirement.countryCode : null;
  const fields = useMemo(() => identityFields(requirement, type), [requirement, type]);
  const schema = useMemo(
    () =>
      buildIdentitySchema(fields, {
        required: t.errors.required,
        phone: t.errors.phone,
        email: t.errors.email,
        date: t.errors.date,
        country: t.errors.country,
      }),
    [fields, t],
  );

  const form = useForm<IdentityValues>({
    // The schema is built from the requirement at run time, so its output type is a string-keyed record of unknowns;
    // every field in it is a string by construction.
    resolver: zodResolver(schema) as unknown as Resolver<IdentityValues>,
    defaultValues: identityDefaults(fields, editing, fixedCountry),
    mode: 'onBlur',
  });

  const saving = createIdentity.isPending || updateIdentity.isPending;
  const unsupported = unsupportedIdentityFields(requirement, type);

  const onSubmit = form.handleSubmit(async (values) => {
    const input = toIdentityInput(type, values, fixedCountry);
    try {
      let saved: RegistrationIdentity;
      if (editing) {
        // An identity keeps its type: undefined leaves it out of the request.
        saved = await updateIdentity.mutateAsync({ id: editing.id, input: { ...input, identityType: undefined } });
      } else {
        saved = await createIdentity.mutateAsync(input);
      }
      toast.success(t.saved);
      onSaved(saved);
    } catch {
      toast.error(t.saveFailed);
    }
  });

  return (
    <Form {...form}>
      <form onSubmit={onSubmit} noValidate className="space-y-4" aria-label={editing ? t.editTitle : t.createTitle}>
        {fixedCountry ? (
          <p className="text-sm text-muted-foreground">
            {fillTemplate(t.mustBeInCountry, { country: localizedCountryName(fixedCountry) })}
          </p>
        ) : null}
        <div className="grid grid-cols-1 gap-4 @lg:grid-cols-2">
          {fields.map((field) => (
            <FormField
              key={field.key}
              control={form.control}
              name={field.key}
              render={({ field: control }) => (
                <FormItem>
                  <FormLabel>{t.fields[field.key]}</FormLabel>
                  <FormControl>
                    <Input
                      {...control}
                      type={inputType(field)}
                      inputMode={field.kind === 'tel' ? 'tel' : undefined}
                      autoComplete={AUTOCOMPLETE[field.key] ?? 'off'}
                      maxLength={field.kind === 'country' ? 2 : undefined}
                      readOnly={field.key === 'countryCode' && fixedCountry !== null}
                      disabled={saving}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
          ))}
        </div>
        {unsupported.length > 0 ? (
          <InfoBanner variant="neutral">{fillTemplate(t.unsupportedFields, { fields: unsupported.join(', ') })}</InfoBanner>
        ) : null}
        <div className="flex gap-2">
          <Button type="submit" disabled={saving}>
            {saving ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" aria-hidden="true" /> : null}
            {saving ? t.saving : t.save}
          </Button>
          {onCancel ? (
            <Button type="button" variant="outline" onClick={onCancel} disabled={saving}>
              {getTranslations('settings').phoneNumbers.newNumber.nav.back}
            </Button>
          ) : null}
        </div>
      </form>
    </Form>
  );
}

function EditIdentity({
  requirement,
  identityId,
  onSaved,
  onCancel,
}: Readonly<{
  requirement: RegistrationRequirement;
  identityId: string;
  onSaved: (identity: RegistrationIdentity) => void;
  onCancel: () => void;
}>) {
  const t = getTranslations('settings').phoneNumbers.newNumber.identity;
  const { data, isLoading, isError } = useRegistrationIdentity(identityId);
  if (isLoading) return <InlineSpinner />;
  if (isError || !data) return <ErrorBanner error={t.loadFailed} />;
  return (
    <IdentityForm
      requirement={requirement}
      type={data.identityType}
      editing={data}
      onSaved={onSaved}
      onCancel={onCancel}
    />
  );
}

function displayName(identity: RegistrationIdentity): string {
  const person = [identity.firstName, identity.lastName].filter(Boolean).join(' ');
  return identity.companyName ? `${identity.companyName} (${person})` : person;
}

/** The identities that can register this number: an allowed type, and in the required country when it is fixed. */
function usableIdentities(
  identities: readonly RegistrationIdentity[],
  requirement: RegistrationRequirement,
  allowedTypes: readonly RegistrationIdentityType[],
): RegistrationIdentity[] {
  const country = requirement.countryCode.toUpperCase();
  return identities.filter(
    (identity) =>
      allowedTypes.includes(identity.identityType) &&
      (!identityCountryIsFixed(requirement, identity.identityType) ||
        !identity.countryCode ||
        identity.countryCode.toUpperCase() === country),
  );
}

function typeText(type: RegistrationIdentityType): string {
  const t = getTranslations('settings').phoneNumbers.newNumber.identity;
  return type === 'business' ? t.business : t.personal;
}

/** The workspace's identities to choose from, with Edit for the chosen one and New identity. */
function IdentityPicker({
  usable,
  identityId,
  showCreate,
  onSelect,
  onEdit,
  onCreate,
}: Readonly<{
  usable: readonly RegistrationIdentity[];
  identityId: string | null;
  showCreate: boolean;
  onSelect: (identity: RegistrationIdentity) => void;
  onEdit: () => void;
  onCreate: () => void;
}>) {
  const t = getTranslations('settings').phoneNumbers.newNumber.identity;
  return (
    <fieldset className="space-y-2">
      <legend className="mb-2 text-sm font-medium">{t.existing}</legend>
      <RadioGroup
        value={identityId ?? ''}
        onValueChange={(id) => {
          const picked = usable.find((i) => i.id === id);
          if (picked) onSelect(picked);
        }}
      >
        {usable.map((identity) => (
          <label
            key={identity.id}
            className="flex cursor-pointer items-center gap-3 rounded-md border border-border px-3 py-2.5 has-[:checked]:border-primary"
          >
            <RadioGroupItem value={identity.id} />
            <span className="flex-1 text-sm">
              <span className="font-medium">{displayName(identity)}</span>
              <span className="ml-2 text-muted-foreground">
                {typeText(identity.identityType)}
                {identity.countryCode ? ` · ${identity.countryCode}` : ''}
              </span>
            </span>
          </label>
        ))}
      </RadioGroup>
      <div className="flex gap-2 pt-1">
        {identityId ? (
          <Button type="button" variant="outline" size="sm" onClick={onEdit}>
            <Pencil className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
            {t.edit}
          </Button>
        ) : null}
        {showCreate ? (
          <Button type="button" variant="outline" size="sm" onClick={onCreate}>
            <Plus className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
            {t.createTitle}
          </Button>
        ) : null}
      </div>
    </fieldset>
  );
}

/** A new identity: its type when several are allowed, then exactly the fields that type needs. */
function CreateIdentity({
  requirement,
  allowedTypes,
  type,
  onTypeChange,
  onSaved,
  onCancel,
}: Readonly<{
  requirement: RegistrationRequirement;
  allowedTypes: readonly RegistrationIdentityType[];
  type: RegistrationIdentityType;
  onTypeChange: (type: RegistrationIdentityType) => void;
  onSaved: (identity: RegistrationIdentity) => void;
  onCancel?: () => void;
}>) {
  const t = getTranslations('settings').phoneNumbers.newNumber.identity;
  return (
    <section className="space-y-4 rounded-md border border-border p-4" aria-label={t.createTitle}>
      <h3 className="text-sm font-medium">{t.createTitle}</h3>
      {allowedTypes.length > 1 ? (
        <fieldset>
          <legend className="mb-2 text-sm font-medium">{t.typeLabel}</legend>
          <RadioGroup
            value={type}
            onValueChange={(v) => onTypeChange(v as RegistrationIdentityType)}
            className="flex gap-6"
          >
            {allowedTypes.map((option) => (
              <label key={option} className="flex cursor-pointer items-center gap-2 text-sm">
                <RadioGroupItem value={option} />
                {typeText(option)}
              </label>
            ))}
          </RadioGroup>
        </fieldset>
      ) : null}
      {/* Keyed by type: another type asks for other fields, so the form starts over. */}
      <IdentityForm
        key={type}
        requirement={requirement}
        type={type}
        editing={null}
        onSaved={onSaved}
        onCancel={onCancel}
      />
    </section>
  );
}

export interface IdentityStepProps {
  requirement: RegistrationRequirement;
  identityId: string | null;
  /** The type for a new identity: the selected identity's own type wins once one is selected. */
  identityType: RegistrationIdentityType | null;
  onIdentityTypeChange: (type: RegistrationIdentityType) => void;
  onSelect: (identity: RegistrationIdentity) => void;
  problems?: readonly RegistrationProblem[];
}

/** Step: who the number is registered to. One of the workspace's identities, or a new one with exactly the mandatory fields. */
export function IdentityStep({
  requirement,
  identityId,
  identityType,
  onIdentityTypeChange,
  onSelect,
  problems,
}: Readonly<IdentityStepProps>) {
  const t = getTranslations('settings').phoneNumbers.newNumber.identity;
  const allowedTypes = allowedIdentityTypes(requirement);
  const { data: identities = [], isLoading, isError } = useRegistrationIdentities();
  const [mode, setMode] = useState<'pick' | 'create' | 'edit'>('pick');

  const usable = usableIdentities(identities, requirement, allowedTypes);
  const createType: RegistrationIdentityType =
    identityType && allowedTypes.includes(identityType) ? identityType : (allowedTypes[0] ?? 'personal');
  const creating = mode === 'create' || (mode === 'pick' && !isLoading && usable.length === 0);

  if (isLoading) return <InlineSpinner />;

  const saved = (identity: RegistrationIdentity) => {
    onSelect(identity);
    setMode('pick');
  };
  const backToPick = () => setMode('pick');

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-lg font-semibold">{t.title}</h2>
        <p className="text-sm text-muted-foreground">{t.description}</p>
      </div>
      <ProblemList problems={problems} />
      {isError ? <ErrorBanner error={t.loadFailed} /> : null}

      {mode === 'edit' && identityId ? (
        <EditIdentity requirement={requirement} identityId={identityId} onSaved={saved} onCancel={backToPick} />
      ) : (
        <>
          {usable.length > 0 ? (
            <IdentityPicker
              usable={usable}
              identityId={identityId}
              showCreate={!creating}
              onSelect={onSelect}
              onEdit={() => setMode('edit')}
              onCreate={() => setMode('create')}
            />
          ) : null}
          {creating ? (
            <CreateIdentity
              requirement={requirement}
              allowedTypes={allowedTypes}
              type={createType}
              onTypeChange={onIdentityTypeChange}
              onSaved={saved}
              onCancel={usable.length > 0 ? backToPick : undefined}
            />
          ) : null}
        </>
      )}
    </div>
  );
}
