import { useEffect, useState } from 'react';
import { Controller, useForm, type UseFormReturn } from 'react-hook-form';
import { KeyRound, Loader2, ShieldCheck } from 'lucide-react';
import { toast } from 'sonner';
import { Alert, AlertDescription, AlertTitle } from '@weldsuite/ui/components/alert';
import { Badge } from '@weldsuite/ui/components/badge';
import { Button } from '@weldsuite/ui/components/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@weldsuite/ui/components/card';
import { ConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';
import { Input } from '@weldsuite/ui/components/input';
import { Label } from '@weldsuite/ui/components/label';
import { RadioGroup, RadioGroupItem } from '@weldsuite/ui/components/radio-group';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@weldsuite/ui/components/select';
import { useUpdateSalesTaxSettings } from '@/hooks/queries/use-weldbooks-sales-tax-setup-queries';
import { SALES_TAX_ENGINES, type SalesTaxEngineId, type SalesTaxSettings } from '@/lib/api/domains/weldbooks-sales-tax-setup';
import { Field } from '@/app/weldbooks/sales-tax/setup/field';
import { useSetupTexts, type SetupTexts } from '@/app/weldbooks/sales-tax/setup/setup-texts';
import {
  buildEnginePayload,
  hasStoredCredentialsFor,
  isDirty,
  removeCredentialsPayload,
  settingsToForm,
  withoutSecrets,
  type EngineFormValues,
  type EngineProblem,
} from './settings-model';

export interface EngineFormProps {
  settings: SalesTaxSettings;
  canUpdate: boolean;
}

type EngineTexts = SetupTexts['engine'];
type EngineFormApi = UseFormReturn<EngineFormValues>;

/** An error's own message, else the fallback. */
function errorMessage(err: unknown, fallback: string): string {
  return err instanceof Error && err.message ? err.message : fallback;
}

interface EngineChoiceProps {
  te: EngineTexts;
  engine: SalesTaxEngineId;
  current: SalesTaxEngineId;
  canUpdate: boolean;
  onChoose: (next: SalesTaxEngineId) => void;
}

/** One card per engine; the saved one carries a "current" badge. */
function EngineChoice({ te, engine, current, canUpdate, onChoose }: Readonly<EngineChoiceProps>) {
  return (
    <RadioGroup
      value={engine}
      onValueChange={(value) => onChoose(value as SalesTaxEngineId)}
      disabled={!canUpdate}
      className="grid gap-3 md:grid-cols-3"
      aria-label={te.title}
    >
      {SALES_TAX_ENGINES.map((id) => (
        <Label
          key={id}
          htmlFor={`engine-${id}`}
          className="flex cursor-pointer items-start gap-3 rounded-md border p-3 font-normal has-[[data-state=checked]]:border-primary has-[[data-state=checked]]:bg-primary/5"
        >
          <RadioGroupItem value={id} id={`engine-${id}`} className="mt-0.5" />
          <span className="space-y-1">
            <span className="flex flex-wrap items-center gap-2 font-medium">
              {te.options[id].name}
              {current === id ? <Badge variant="success">{te.current}</Badge> : null}
            </span>
            <span className="block text-xs text-muted-foreground">{te.options[id].description}</span>
          </span>
        </Label>
      ))}
    </RadioGroup>
  );
}

interface AvalaraFieldsProps {
  te: EngineTexts;
  form: EngineFormApi;
  canUpdate: boolean;
  companyCodeError: string | undefined;
}

/** Avalara's company code and environment. */
function AvalaraFields({ te, form, canUpdate, companyCodeError }: Readonly<AvalaraFieldsProps>) {
  return (
    <div className="space-y-4">
      <h3 className="text-sm font-medium">{te.avalara.title}</h3>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          label={te.avalara.companyCode}
          htmlFor="engine-company-code"
          help={te.avalara.companyCodeHelp}
          error={companyCodeError}
        >
          <Input
            id="engine-company-code"
            autoComplete="off"
            disabled={!canUpdate}
            {...form.register('companyCode')}
            aria-invalid={companyCodeError ? true : undefined}
          />
        </Field>
        <Field label={te.avalara.environment} htmlFor="engine-environment">
          <Controller
            control={form.control}
            name="environment"
            render={({ field }) => (
              <Select value={field.value} onValueChange={field.onChange} disabled={!canUpdate}>
                <SelectTrigger id="engine-environment" aria-label={te.avalara.environment}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="sandbox">{te.avalara.sandbox}</SelectItem>
                  <SelectItem value="production">{te.avalara.production}</SelectItem>
                </SelectContent>
              </Select>
            )}
          />
        </Field>
      </div>
    </div>
  );
}

interface StoredCredentialsProps {
  te: EngineTexts;
  canUpdate: boolean;
  onReplace: () => void;
  onRemove: () => void;
}

/** Stored credentials show as stored, never as their value, with replace and remove. */
function StoredCredentials({ te, canUpdate, onReplace, onRemove }: Readonly<StoredCredentialsProps>) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border bg-muted/40 p-3" data-testid="credentials-stored">
      <div className="flex items-start gap-3">
        <ShieldCheck className="mt-0.5 h-5 w-5 text-emerald-600 dark:text-emerald-400" aria-hidden />
        <div className="space-y-0.5">
          <p className="text-sm font-medium">{te.credentials.stored}</p>
          <p className="text-xs text-muted-foreground">{te.credentials.storedHelp}</p>
        </div>
      </div>
      {canUpdate ? (
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" size="sm" onClick={onReplace}>
            <KeyRound className="mr-1 h-3.5 w-3.5" aria-hidden />
            {te.credentials.replace}
          </Button>
          <Button type="button" variant="outline" size="sm" onClick={onRemove}>
            {te.credentials.remove}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

interface SecretFieldsProps {
  te: EngineTexts;
  form: EngineFormApi;
  canUpdate: boolean;
  stored: boolean;
  accountIdError: string | undefined;
  licenseKeyError: string | undefined;
  onKeep: () => void;
}

/** The account id and license key, typed in; with stored ones, "keep" goes back to them. */
function SecretFields({ te, form, canUpdate, stored, accountIdError, licenseKeyError, onKeep }: Readonly<SecretFieldsProps>) {
  return (
    <div className="space-y-4">
      {stored ? null : <p className="text-sm text-muted-foreground">{te.credentials.notStored}</p>}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={te.avalara.accountId} htmlFor="engine-account-id" error={accountIdError}>
          <Input
            id="engine-account-id"
            autoComplete="off"
            spellCheck={false}
            disabled={!canUpdate}
            {...form.register('accountId')}
            aria-invalid={accountIdError ? true : undefined}
          />
        </Field>
        <Field label={te.avalara.licenseKey} htmlFor="engine-license-key" error={licenseKeyError}>
          <Input
            id="engine-license-key"
            type="password"
            autoComplete="new-password"
            spellCheck={false}
            disabled={!canUpdate}
            {...form.register('licenseKey')}
            aria-invalid={licenseKeyError ? true : undefined}
          />
        </Field>
      </div>
      <p className="text-xs text-muted-foreground">{te.credentials.encrypted}</p>
      {stored ? (
        <Button type="button" variant="ghost" size="sm" onClick={onKeep}>
          {te.credentials.keep}
        </Button>
      ) : null}
    </div>
  );
}

interface SaveButtonProps {
  te: EngineTexts;
  pending: boolean;
  disabled: boolean;
  onSave: () => void;
}

function SaveButton({ te, pending, disabled, onSave }: Readonly<SaveButtonProps>) {
  return (
    <div className="flex justify-end">
      <Button type="button" onClick={onSave} disabled={disabled}>
        {pending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden /> : null}
        {pending ? te.saving : te.save}
      </Button>
    </div>
  );
}

/**
 * Which engine works out the tax, and the customer's own credentials for it.
 *
 * The credentials are write-only: the server only says whether some are stored,
 * so the secret fields start empty and are emptied again after every save. A
 * stored set shows as "stored" with replace and remove, never as its value.
 */
export function EngineForm({ settings, canUpdate }: Readonly<EngineFormProps>) {
  const { t } = useSetupTexts();
  const te = t.engine;
  const save = useUpdateSalesTaxSettings();
  const form = useForm<EngineFormValues>({ defaultValues: settingsToForm(settings) });
  const values = form.watch();
  const [replacing, setReplacing] = useState(false);
  const [problems, setProblems] = useState<EngineProblem[]>([]);
  const [removeOpen, setRemoveOpen] = useState(false);

  const engine = values.engine;
  const stored = hasStoredCredentialsFor(settings, engine);
  const dirty = isDirty(values, settings);

  // The saved settings changed (saved here or elsewhere): start from them again, with empty secret fields.
  useEffect(() => {
    form.reset(settingsToForm(settings));
    setReplacing(false);
    setProblems([]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings.engine, settings.hasCredentials, settings.config.companyCode, settings.config.environment]);

  const problemText: Record<EngineProblem, string> = {
    accountId: t.validation.accountId,
    licenseKey: t.validation.licenseKey,
    bothCredentials: t.validation.bothCredentials,
    companyCode: t.validation.companyCode,
  };
  /** The text of the first of these problems the last save attempt found. */
  const errorFor = (...wanted: EngineProblem[]): string | undefined => {
    const found = wanted.find((problem) => problems.includes(problem));
    return found && problemText[found];
  };

  const choose = (next: SalesTaxEngineId) => {
    form.reset({ ...withoutSecrets(values), engine: next });
    setReplacing(false);
    setProblems([]);
    save.reset();
  };

  const keepStored = () => {
    form.reset(withoutSecrets(values));
    setReplacing(false);
    setProblems([]);
  };

  const submit = async () => {
    const { input, problems: found } = buildEnginePayload(values, stored);
    setProblems(found);
    if (!input) return;
    try {
      const saved = await save.mutateAsync(input);
      toast.success(te.saved);
      // Whatever was typed is gone from the form as soon as it is saved.
      form.reset(settingsToForm(saved));
      setReplacing(false);
    } catch {
      // The error shows under the form (save.error).
    }
  };

  const remove = async () => {
    try {
      const saved = await save.mutateAsync(removeCredentialsPayload());
      toast.success(te.credentials.removed);
      form.reset(settingsToForm(saved));
      setReplacing(false);
    } catch (err) {
      toast.error(errorMessage(err, te.saveError));
    } finally {
      setRemoveOpen(false);
    }
  };

  // Stored credentials show as stored; typing new ones needs "Replace" first.
  const credentials = stored && !replacing ? (
    <StoredCredentials
      te={te}
      canUpdate={canUpdate}
      onReplace={() => setReplacing(true)}
      onRemove={() => setRemoveOpen(true)}
    />
  ) : (
    <SecretFields
      te={te}
      form={form}
      canUpdate={canUpdate}
      stored={stored}
      accountIdError={errorFor('accountId', 'bothCredentials')}
      licenseKeyError={errorFor('licenseKey')}
      onKeep={keepStored}
    />
  );

  return (
    <Card>
      <CardHeader>
        <CardTitle>{te.title}</CardTitle>
        <CardDescription>{te.subtitle}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        <EngineChoice te={te} engine={engine} current={settings.engine} canUpdate={canUpdate} onChoose={choose} />

        {engine === 'manual' ? (
          <Alert role="note" data-testid="manual-warning">
            <AlertTitle>{te.manualWarning.title}</AlertTitle>
            <AlertDescription>{te.manualWarning.description}</AlertDescription>
          </Alert>
        ) : (
          <>
            <AvalaraFields te={te} form={form} canUpdate={canUpdate} companyCodeError={errorFor('companyCode')} />
            <div className="space-y-3">{credentials}</div>
          </>
        )}

        {save.isError ? (
          <Alert variant="destructive">
            <AlertDescription>{errorMessage(save.error, te.saveError)}</AlertDescription>
          </Alert>
        ) : null}

        {canUpdate ? (
          <SaveButton te={te} pending={save.isPending} disabled={save.isPending || !dirty} onSave={() => void submit()} />
        ) : null}
      </CardContent>

      <ConfirmDialog
        open={removeOpen}
        onOpenChange={setRemoveOpen}
        title={te.credentials.removeDialog.title}
        description={te.credentials.removeDialog.description}
        confirmLabel={te.credentials.removeDialog.confirm}
        cancelLabel={t.common.cancel}
        variant="destructive"
        loading={save.isPending}
        onConfirm={remove}
      />
    </Card>
  );
}
