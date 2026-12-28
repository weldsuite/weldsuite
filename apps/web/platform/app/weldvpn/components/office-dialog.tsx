import { useId, useMemo } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { toast } from 'sonner';
import { createVpnOfficeSchema, type CreateVpnOfficeInput, type ManagedVpnOffice } from '@weldsuite/app-api-client/schemas/vpn';
import { Button } from '@weldsuite/ui/components/button';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@weldsuite/ui/components/dialog';
import { Input } from '@weldsuite/ui/components/input';
import { Label } from '@weldsuite/ui/components/label';
import { MultiSelect } from '@weldsuite/ui/components/multi-select';
import { useWorkspaceMemberDirectory } from '@/hooks/queries/use-settings-queries';
import { useVpnMutations } from '@/hooks/queries/use-vpn-queries';
import { useI18n } from '@/lib/i18n/provider';

// eslint-disable-next-line sonarjs/no-hardcoded-ip -- an example, shown in the empty field
const EXAMPLE_RANGE = '192.168.1.0/24';

/** Adds an office, or changes the name and people of `office`. `onCreated` gets a new one. */
export function OfficeDialog({ office, onClose, onCreated }: Readonly<{ office?: ManagedVpnOffice; onClose: () => void; onCreated?: (office: ManagedVpnOffice) => void }>) {
  const { t } = useI18n();
  const texts = t.weldvpn.form;
  const id = useId();
  const members = useWorkspaceMemberDirectory();
  const { createOffice, updateOffice } = useVpnMutations();
  const saving = createOffice.isPending || updateOffice.isPending;
  const form = useForm<CreateVpnOfficeInput>({
    resolver: zodResolver(createVpnOfficeSchema),
    // Not while someone still types.
    mode: 'onTouched',
    defaultValues: { name: office?.name ?? '', addresses: office?.addresses ?? '', people: office?.people ?? [] },
  });
  const { errors } = form.formState;
  const people = form.watch('people') ?? [];
  const options = useMemo(
    () =>
      (members.data?.data ?? [])
        .filter((member) => !member.status || member.status.toUpperCase() === 'ACTIVE')
        .map((member) => ({ value: member.userId, label: member.name || member.email || member.userId, description: member.email ?? undefined })),
    [members.data],
  );

  const failed = () => toast.error(t.weldvpn.errors.save);
  const submit = form.handleSubmit((input) => {
    if (office) {
      updateOffice.mutate({ id: office.id, input: { name: input.name, people: input.people } }, { onSuccess: onClose, onError: failed });
      return;
    }
    createOffice.mutate(input, {
      onSuccess: (created) => {
        onClose();
        onCreated?.(created);
      },
      onError: failed,
    });
  });

  return (
    <Dialog open onOpenChange={(open) => !open && !saving && onClose()}>
      <DialogContent className="sm:max-w-md" aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{office ? texts.editTitle.replace('{name}', office.name) : texts.addTitle}</DialogTitle>
        </DialogHeader>
        <form onSubmit={(event) => void submit(event)} noValidate className="space-y-5">
          <div className="space-y-1.5">
            <Label htmlFor={`${id}-name`}>{texts.name}</Label>
            <Input id={`${id}-name`} {...form.register('name')} required maxLength={100} placeholder={texts.namePlaceholder} autoComplete="off" aria-invalid={!!errors.name} aria-describedby={errors.name ? `${id}-name-error` : undefined} />
            {errors.name && (
              <p id={`${id}-name-error`} role="alert" className="text-sm text-destructive">
                {texts.nameError}
              </p>
            )}
          </div>
          {!office && (
            <div className="space-y-1.5">
              <Label htmlFor={`${id}-addresses`}>{texts.addresses}</Label>
              <Input
                id={`${id}-addresses`}
                {...form.register('addresses')}
                required
                placeholder={EXAMPLE_RANGE}
                autoComplete="off"
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                className="font-mono"
                aria-invalid={!!errors.addresses}
                aria-describedby={errors.addresses ? `${id}-addresses-error ${id}-addresses-hint` : `${id}-addresses-hint`}
              />
              {errors.addresses && (
                <p id={`${id}-addresses-error`} role="alert" className="text-sm text-destructive">
                  {texts.addressesError}
                </p>
              )}
              <p id={`${id}-addresses-hint`} className="text-xs text-muted-foreground">
                {texts.addressesHint}
              </p>
            </div>
          )}
          <div className="space-y-1.5">
            <Label htmlFor={`${id}-people`}>{texts.people}</Label>
            <MultiSelect
              id={`${id}-people`}
              modal
              options={options}
              value={people}
              onChange={(value) => form.setValue('people', value, { shouldDirty: true })}
              placeholder={texts.choosePeople}
              emptyText={texts.noPeople}
            />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={saving}>
              {texts.cancel}
            </Button>
            <Button type="submit" disabled={saving}>
              {office ? texts.save : texts.create}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
