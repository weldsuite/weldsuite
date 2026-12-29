/**
 * The form's address on the workspace's own domain (`forms.acme.com/contact`),
 * under the public link on the Share tab. Without an active primary domain the
 * card says where to connect one.
 */

import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { z } from 'zod';
import { FORM_PATH_PATTERN, type FormDetail } from '@weldsuite/app-api-client/schemas/weldforms';
import { Button } from '@weldsuite/ui/components/button';
import { FormField } from '@weldsuite/ui/components/form-field';
import { InputGroup, InputGroupAddon, InputGroupInput, InputGroupText } from '@weldsuite/ui/components/input-group';
import { formDomainErrorCode, useFormDomains, useFormDomainsConfig, useSetFormPath } from '@/hooks/queries/use-weldforms-queries';
import { useI18n } from '@/lib/i18n/provider';
import { Link } from '@/lib/router';

/** What the server takes (`setFormPathSchema`), or empty for no address. */
const addressSchema = z.object({
  path: z.string().trim().toLowerCase().refine((path) => path === '' || FORM_PATH_PATTERN.test(path)),
});

export function AddressField({ form }: Readonly<{ form: FormDetail }>) {
  const { t } = useI18n();
  const ts = t.weldformsResults.share.link;
  const config = useFormDomainsConfig();
  const domains = useFormDomains(config.data?.available === true);
  const domain = domains.data?.find((d) => d.isPrimary && d.status === 'active');

  if (!config.data?.available || !domains.data) return null;
  if (!domain) {
    return (
      <p className="mt-3 text-sm text-muted-foreground">
        {ts.noDomain}{' '}
        <Link href="/settings/apps/weldforms" className="font-medium text-foreground underline underline-offset-2">
          {ts.connectDomain}
        </Link>
      </p>
    );
  }
  // A saved address is a new starting point for the form.
  return <AddressForm key={form.path ?? ''} form={form} hostname={domain.hostname} />;
}

function AddressForm({ form, hostname }: Readonly<{ form: FormDetail; hostname: string }>) {
  const { t, format } = useI18n();
  const ts = t.weldformsResults.share.link;
  const setPath = useSetFormPath(form.id);
  const { register, handleSubmit, setError, formState } = useForm<{ path: string }>({ defaultValues: { path: form.path ?? '' }, resolver: zodResolver(addressSchema) });
  const canChange = form.permissions.publish;
  const problem = formState.errors.path;
  let error: string | undefined;
  if (problem?.type === 'taken') error = ts.addressTaken;
  else if (problem?.type === 'reserved') error = ts.addressReserved;
  else if (problem) error = ts.addressInvalid;

  const onSubmit = handleSubmit(async ({ path }) => {
    try {
      await setPath.mutateAsync({ path: path === '' ? null : path });
      toast.success(ts.addressSaved);
    } catch (err) {
      const code = formDomainErrorCode(err);
      if (code === 'PATH_TAKEN') setError('path', { type: 'taken' }, { shouldFocus: true });
      else if (code === 'PATH_RESERVED') setError('path', { type: 'reserved' }, { shouldFocus: true });
      else if (code === 'VALIDATION_ERROR') setError('path', { type: 'invalid' }, { shouldFocus: true });
      else toast.error(ts.addressFailed);
    }
  });

  return (
    <form onSubmit={(e) => void onSubmit(e)} className="mt-4" noValidate>
      <FormField label={ts.address} htmlFor="form-address">
        <div className="flex flex-col gap-2 sm:flex-row">
          <InputGroup className="min-w-0 flex-1">
            <InputGroupAddon>
              <InputGroupText className="max-w-48 truncate sm:max-w-none">{`${hostname}/`}</InputGroupText>
            </InputGroupAddon>
            <InputGroupInput
              id="form-address"
              type="text"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              placeholder={ts.addressPlaceholder}
              maxLength={64}
              disabled={!canChange}
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? 'form-address-help form-address-error' : 'form-address-help'}
              {...register('path')}
            />
          </InputGroup>
          {canChange && (
            <Button type="submit" variant="outline" disabled={!formState.isDirty || setPath.isPending}>
              {t.common.actions.save}
            </Button>
          )}
        </div>
      </FormField>
      <p id="form-address-help" className="mt-1.5 text-sm text-muted-foreground">
        {format(ts.addressHelp, { hostname })}
      </p>
      {error && (
        <p id="form-address-error" className="mt-1.5 text-sm text-destructive">
          {error}
        </p>
      )}
    </form>
  );
}
